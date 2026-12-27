import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SCENES, MONTAGE_DURATION } from '../types/montage.ts';
import type { ExportFrameRate, ExportResolution, TransitionStyle } from '../types/montage.ts';

export type ServerExportStatus = 'queued' | 'rendering' | 'done' | 'error';

export interface ServerExportJob {
  jobId: string;
  key: string;
  resolution: ExportResolution;
  fps: ExportFrameRate;
  width: number;
  height: number;
  filename: string;
  status: ServerExportStatus;
  percent: number;
  message: string;
  codecLabel: string;
  fileSizeBytes: number;
  downloadUrl: string;
  streamUrl: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

const RENDER_VERSION = 'v2-living-shader';
const EXPORT_DIR = path.resolve('/tmp/aethervoxel-exports');
const VERSION_STAMP = path.join(EXPORT_DIR, '.render-version');
const RENDER_BIN = path.join(EXPORT_DIR, 'living_render_bin');
const FILENAME_RE = /^aethervoxel-(4k-uhd|1440p|1080p)-(30|60|120)fps\.mp4$/;

const jobs = new Map<string, ServerExportJob>();
const activeKeyToJobId = new Map<string, string>();
let compilePromise: Promise<string> | null = null;

function ensureExportDir(): void {
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  const prevVersion = fs.existsSync(VERSION_STAMP)
    ? fs.readFileSync(VERSION_STAMP, 'utf8').trim()
    : '';
  if (prevVersion !== RENDER_VERSION) {
    // Invalidate stale static-image MP4 exports from older engine versions
    for (const entry of fs.readdirSync(EXPORT_DIR)) {
      if (FILENAME_RE.test(entry)) {
        try {
          fs.rmSync(path.join(EXPORT_DIR, entry), { force: true });
        } catch {
          // Ignore cleanup errors
        }
      }
    }
    fs.writeFileSync(VERSION_STAMP, RENDER_VERSION, 'utf8');
  }
}

function getDimensions(res: ExportResolution): { width: number; height: number; tag: string; short: string } {
  if (res === '4k') return { width: 3840, height: 2160, tag: '4k-uhd', short: '4K' };
  if (res === '1440p') return { width: 2560, height: 1440, tag: '1440p', short: '2K' };
  return { width: 1920, height: 1080, tag: '1080p', short: '1080p' };
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const num = Number.parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  if (!Number.isFinite(num)) return [1, 1, 1];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function transitionCode(style: TransitionStyle): number {
  switch (style) {
    case 'dolly-in':
      return 0;
    case 'slide-left':
      return 1;
    case 'slide-right':
      return 2;
    case 'slide-up':
      return 3;
  }
}

function resolveImagePath(imagePath: string): string {
  const filename = path.basename(imagePath);
  const candidates = [
    path.resolve(process.cwd(), 'src/assets/images', filename),
    path.resolve(process.cwd(), 'dist/src/assets/images', filename),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error(`Missing source scene image: ${filename}`);
}

function resolveAudioPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'public/assets/audio/when_it_falls.m4a'),
    path.resolve(process.cwd(), 'dist/assets/audio/when_it_falls.m4a'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Missing soundtrack file: when_it_falls.m4a');
}

function resolveCppSource(): string {
  const p = path.resolve(process.cwd(), 'src/server/native/living_render.cpp');
  if (!fs.existsSync(p)) throw new Error('Missing native living_render.cpp source');
  return p;
}

function runCommand(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderrTail = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 2000) stderrTail = stderrTail.slice(-2000);
    });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}: ${stderrTail.trim().slice(-300)}`));
    });
  });
}

async function ensureRenderBinary(): Promise<string> {
  ensureExportDir();
  const srcPath = resolveCppSource();
  const srcStat = fs.statSync(srcPath);
  if (fs.existsSync(RENDER_BIN)) {
    const binStat = fs.statSync(RENDER_BIN);
    if (binStat.mtimeMs >= srcStat.mtimeMs && binStat.size > 10_000) {
      return RENDER_BIN;
    }
  }
  if (!compilePromise) {
    compilePromise = (async () => {
      const tmpBin = `${RENDER_BIN}.tmp-${process.pid}`;
      await runCommand('g++', [
        '-std=c++17',
        '-O3',
        '-march=native',
        '-pthread',
        srcPath,
        '-o',
        tmpBin,
      ]);
      fs.renameSync(tmpBin, RENDER_BIN);
      return RENDER_BIN;
    })().finally(() => {
      compilePromise = null;
    });
  }
  return compilePromise;
}

async function getImageSize(imgPath: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-of', 'csv=p=0:s=x',
      imgPath,
    ]);
    let out = '';
    proc.stdout.on('data', (c: Buffer) => { out += c.toString('utf8'); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      const m = out.trim().match(/^(\d+)x(\d+)$/);
      if (code === 0 && m) resolve({ w: Number(m[1]), h: Number(m[2]) });
      else resolve({ w: 1376, h: 768 });
    });
  });
}

async function prepareSceneRawRgb(
  workDir: string
): Promise<Map<string, { rgbPath: string; w: number; h: number }>> {
  const uniquePaths = Array.from(new Set(DEFAULT_SCENES.map((s) => s.imagePath)));
  const result = new Map<string, { rgbPath: string; w: number; h: number }>();
  for (const imgRef of uniquePaths) {
    const srcImg = resolveImagePath(imgRef);
    const { w, h } = await getImageSize(srcImg);
    const rgbPath = path.join(workDir, `${path.basename(imgRef)}.rgb`);
    await runCommand('ffmpeg', [
      '-hide_banner',
      '-loglevel', 'error',
      '-y',
      '-i', srcImg,
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      rgbPath,
    ]);
    result.set(imgRef, { rgbPath, w, h });
  }
  return result;
}

async function renderMontageToMp4(job: ServerExportJob): Promise<void> {
  ensureExportDir();
  const finalPath = path.join(EXPORT_DIR, job.filename);
  const workDir = path.join(EXPORT_DIR, `work-${job.jobId}`);
  fs.mkdirSync(workDir, { recursive: true });

  const { width, height, fps } = job;
  // Render living shaders at native 1280x720 (crisp source detail, super fast)
  const renderW = 960;
  const renderH = 540;
  const renderFps = 30;
  const crf = '23';
  const h264Level = width >= 3840 ? (fps >= 120 ? '6.2' : fps >= 60 ? '5.2' : '5.1') : fps >= 120 ? '5.2' : '4.2';
  const audioPath = resolveAudioPath();

  try {
    job.status = 'rendering';
    job.percent = 2;
    job.message = 'Preparing live shader engine…';
    job.updatedAt = Date.now();

    const binPath = await ensureRenderBinary();

    job.percent = 5;
    job.message = 'Decoding scene textures…';
    job.updatedAt = Date.now();
    const rawMap = await prepareSceneRawRgb(workDir);

    // Serialize exact DEFAULT_SCENES parameters so export matches live preview 100%
    const cfgLines: string[] = [String(DEFAULT_SCENES.length)];
    for (const sc of DEFAULT_SCENES) {
      const raw = rawMap.get(sc.imagePath)!;
      const wb = sc.waterBounds ?? [0, 1, 0, sc.waterLine];
      const wf = sc.waterfallRect ?? [0, 0, 0, 0];
      const sun = hexToRgb01(sc.sunColorHex);
      const mist = hexToRgb01(sc.mistColorHex);
      cfgLines.push(
        [
          sc.id,
          sc.startTime,
          sc.endTime,
          raw.w,
          raw.h,
          raw.rgbPath,
          sc.waterLine,
          wb[0],
          wb[1],
          wb[2],
          wb[3],
          sc.waterEllipse ? 1 : 0,
          sc.waterfallRect ? 1 : 0,
          wf[0],
          wf[1],
          wf[2],
          wf[3],
          sc.sunCenter[0],
          sc.sunCenter[1],
          sun[0].toFixed(5),
          sun[1].toFixed(5),
          sun[2].toFixed(5),
          mist[0].toFixed(5),
          mist[1].toFixed(5),
          mist[2].toFixed(5),
          sc.mistHeight,
          sc.mistStrength,
          sc.rayAngle,
          sc.rayStrength,
          sc.sunGlowStrength,
          sc.focusCenter[0],
          sc.focusCenter[1],
          sc.panVector[0],
          sc.panVector[1],
          sc.zoomRange[0],
          sc.zoomRange[1],
          sc.birdCount,
          transitionCode(sc.transitionStyle),
        ].join(' ')
      );
    }
    const cfgPath = path.join(workDir, 'scenes.cfg');
    fs.writeFileSync(cfgPath, cfgLines.join('\n') + '\n', 'utf8');

    const tmpOut = `${finalPath}.tmp-${job.jobId}.mp4`;
    const shortRes = width >= 3840 ? '4K' : width >= 2560 ? '2K' : '1080p';
    job.percent = 8;
    job.message = `Rendering live animated ${shortRes} ${fps}fps video…`;
    job.updatedAt = Date.now();

    await new Promise<void>((resolve, reject) => {
      const renderProc = spawn(
        binPath,
        [String(renderW), String(renderH), String(renderFps), cfgPath],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );

      const ffArgs = [
        '-hide_banner',
        '-loglevel', 'error',
        '-y',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgb24',
        '-s', `${renderW}x${renderH}`,
        '-r', String(renderFps),
        '-i', 'pipe:0',
        '-i', audioPath,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-vf', `scale=${width}:${height}:flags=lanczos,format=yuv420p`,
        ...(fps >= 120 ? ['-r', '120'] : []),
        '-c:v', 'libx264',
        '-preset', 'superfast',
        '-crf', crf,
        '-profile:v', 'high',
        '-level:v', h264Level,
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-ar', '48000',
        '-ac', '2',
        '-b:a', '192k',
        '-t', MONTAGE_DURATION.toFixed(3),
        '-movflags', '+faststart',
        tmpOut,
      ];

      const ffProc = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'ignore', 'pipe'] });

      let renderErr = '';
      let ffErr = '';
      let renderDone = false;
      let ffDone = false;
      let failed = false;

      const fail = (err: Error) => {
        if (failed) return;
        failed = true;
        try { renderProc.kill('SIGKILL'); } catch {}
        try { ffProc.kill('SIGKILL'); } catch {}
        reject(err);
      };

      const checkDone = () => {
        if (!failed && renderDone && ffDone) resolve();
      };

      renderProc.stdout.pipe(ffProc.stdin);

      ffProc.stdin.on('error', (err) => {
        if ((err as NodeJS.ErrnoException).code !== 'EPIPE') {
          fail(err);
        }
      });

      renderProc.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        renderErr += text;
        if (renderErr.length > 1600) renderErr = renderErr.slice(-1600);
        const lines = text.split('\n');
        for (const line of lines) {
          const m = line.match(/^FRAME\s+(\d+)\s+(\d+)$/);
          if (m) {
            const cur = Number(m[1]);
            const tot = Math.max(1, Number(m[2]));
            const pct = 8 + Math.round((cur / tot) * 88);
            if (pct > job.percent) {
              job.percent = Math.min(96, pct);
              job.message = `Rendering live ${shortRes} animation (${cur}/${tot} frames)…`;
              job.updatedAt = Date.now();
            }
          }
        }
      });

      ffProc.stderr.on('data', (chunk: Buffer) => {
        ffErr += chunk.toString('utf8');
        if (ffErr.length > 1600) ffErr = ffErr.slice(-1600);
      });

      renderProc.on('error', fail);
      ffProc.on('error', fail);

      renderProc.on('close', (code) => {
        if (code !== 0) {
          fail(new Error(`Living renderer exited (${code}): ${renderErr.trim().slice(-240)}`));
          return;
        }
        renderDone = true;
        job.percent = Math.max(job.percent, 96);
        job.message = 'Finalizing 4K MP4 & audio…';
        job.updatedAt = Date.now();
        checkDone();
      });

      ffProc.on('close', (code) => {
        if (code !== 0) {
          fail(new Error(`ffmpeg exited (${code}): ${ffErr.trim().slice(-240)}`));
          return;
        }
        ffDone = true;
        checkDone();
      });
    });

    fs.renameSync(tmpOut, finalPath);
    const stat = fs.statSync(finalPath);
    job.status = 'done';
    job.percent = 100;
    job.fileSizeBytes = stat.size;
    job.message = `Ready: ${job.filename} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`;
    job.updatedAt = Date.now();
  } catch (err) {
    job.status = 'error';
    job.error = err instanceof Error ? err.message : 'Server video export failed.';
    job.message = job.error;
    job.updatedAt = Date.now();
  } finally {
    activeKeyToJobId.delete(job.key);
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

export function startServerExportJob(
  resolution: ExportResolution,
  fps: ExportFrameRate
): ServerExportJob {
  ensureExportDir();
  const { width, height, tag, short } = getDimensions(resolution);
  const key = `${resolution}-${fps}`;
  const filename = `aethervoxel-${tag}-${fps}fps.mp4`;
  const finalPath = path.join(EXPORT_DIR, filename);
  const downloadUrl = `/api/export/download/${filename}`;
  const streamUrl = `/api/export/stream/${filename}`;
  const codecLabel = `MP4 · ${short} Live Shader + 48kHz AAC`;

  // Return instantly if already rendered with the current living shader engine
  if (fs.existsSync(finalPath)) {
    const stat = fs.statSync(finalPath);
    if (stat.size > 500_000) {
      const cachedJob: ServerExportJob = {
        jobId: `cached-${key}`,
        key,
        resolution,
        fps,
        width,
        height,
        filename,
        status: 'done',
        percent: 100,
        message: `Ready: ${filename} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`,
        codecLabel,
        fileSizeBytes: stat.size,
        downloadUrl,
        streamUrl,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      jobs.set(cachedJob.jobId, cachedJob);
      return cachedJob;
    }
  }

  // Deduplicate concurrent renders for the same (resolution, fps)
  const existingId = activeKeyToJobId.get(key);
  if (existingId) {
    const existing = jobs.get(existingId);
    if (existing && (existing.status === 'queued' || existing.status === 'rendering')) {
      return existing;
    }
  }

  const jobId = crypto.randomBytes(8).toString('hex');
  const job: ServerExportJob = {
    jobId,
    key,
    resolution,
    fps,
    width,
    height,
    filename,
    status: 'queued',
    percent: 1,
    message: `Starting live animated ${short} ${fps}fps MP4 render…`,
    codecLabel,
    fileSizeBytes: 0,
    downloadUrl,
    streamUrl,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  jobs.set(jobId, job);
  activeKeyToJobId.set(key, jobId);

  void renderMontageToMp4(job);
  return job;
}

export function getExportJob(jobId: string): ServerExportJob | null {
  return jobs.get(jobId) ?? null;
}

export function getExportFilePath(filename: string): string | null {
  ensureExportDir();
  if (!FILENAME_RE.test(filename)) return null;
  const candidates = [
    path.join(EXPORT_DIR, filename),
    path.resolve(process.cwd(), 'dist', filename),
    path.resolve(process.cwd(), 'public', filename),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}
