import { ArrayBufferTarget as Mp4ArrayBufferTarget, Muxer as Mp4Muxer } from 'mp4-muxer';
import { ArrayBufferTarget as WebmArrayBufferTarget, Muxer as WebmMuxer } from 'webm-muxer';
import { BeatEnvelopeData, sampleBeatFrame } from '../audio/beatSyncEngine';
import { LivingSceneEngine } from '../three/LivingSceneEngine';
import {
  ExportFrameRate,
  ExportProgress,
  ExportResolution,
  MONTAGE_DURATION,
  SceneSpec,
} from '../types/montage';

export function getResolutionDimensions(res: ExportResolution): {
  width: number;
  height: number;
  label: string;
} {
  switch (res) {
    case '4k':
      return { width: 3840, height: 2160, label: '3840 × 2160 (4K Ultra HD)' };
    case '1440p':
      return { width: 2560, height: 1440, label: '2560 × 1440 (2K QHD)' };
    case '1080p':
      return { width: 1920, height: 1080, label: '1920 × 1080 (Full HD)' };
  }
}

export function getTargetBitrate(
  width: number,
  fps: ExportFrameRate,
  forMobile = false
): number {
  if (forMobile) {
    if (width >= 3840) {
      if (fps >= 120) return 42_000_000;
      return fps >= 60 ? 32_000_000 : 24_000_000;
    }
    if (width >= 2560) {
      if (fps >= 120) return 30_000_000;
      return fps >= 60 ? 22_000_000 : 16_000_000;
    }
    if (fps >= 120) return 20_000_000;
    return fps >= 60 ? 14_000_000 : 10_000_000;
  }
  if (width >= 3840) {
    if (fps >= 120) return 72_000_000;
    return fps >= 60 ? 52_000_000 : 38_000_000;
  }
  if (width >= 2560) {
    if (fps >= 120) return 42_000_000;
    return fps >= 60 ? 30_000_000 : 22_000_000;
  }
  if (fps >= 120) return 26_000_000;
  return fps >= 60 ? 18_000_000 : 12_000_000;
}

interface SelectedPipeline {
  container: 'mp4' | 'webm';
  videoCodecString: string;
  muxerVideoCodec: 'avc' | 'hevc' | 'vp9' | 'V_VP9';
  hardwareAcceleration: HardwareAcceleration;
  audioCodecString: string | null;
  muxerAudioCodec: 'aac' | 'opus' | 'A_OPUS' | null;
  label: string;
}

export function isLikelyMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
}

export function canShareVideoFile(blob?: Blob, filename?: string): boolean {
  if (!blob || !filename || typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const file = new File([blob], filename, { type: blob.type || 'video/mp4' });
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareVideoFile(blob: Blob, filename: string): Promise<boolean> {
  if (!canShareVideoFile(blob, filename)) return false;
  try {
    const file = new File([blob], filename, { type: blob.type || 'video/mp4' });
    await navigator.share({
      files: [file],
      title: filename,
    });
    return true;
  } catch (err) {
    // User cancelling the share sheet is normal; treat as handled
    if (err instanceof DOMException && err.name === 'AbortError') return true;
    return false;
  }
}

async function normalizeAudioTo48kStereo(
  audioBuffer: AudioBuffer,
  durationSec: number
): Promise<AudioBuffer> {
  const targetRate = 48000;
  const targetChannels = 2;
  if (audioBuffer.sampleRate === targetRate && audioBuffer.numberOfChannels === targetChannels) {
    return audioBuffer;
  }
  const length = Math.ceil(Math.min(audioBuffer.duration, durationSec) * targetRate);
  const offline = new OfflineAudioContext(targetChannels, length, targetRate);
  const src = offline.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(offline.destination);
  src.start(0);
  return await offline.startRendering();
}

async function selectBestWebCodecsPipeline(
  width: number,
  height: number,
  fps: ExportFrameRate,
  hasAudio: boolean,
  sampleRate: number,
  channels: number
): Promise<SelectedPipeline | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }

  const isMobile = isLikelyMobileDevice();
  const bitrate = getTargetBitrate(width, fps, isMobile);
  const resShort = width >= 3840 ? '4K' : width >= 2560 ? '2K' : '1080p';

  type Candidate = {
    container: 'mp4' | 'webm';
    codec: string;
    muxerVideo: 'avc' | 'hevc' | 'vp9' | 'V_VP9';
    label: string;
  };

  // Apple iPhone 12 (A14) native 4K hardware codec: HEVC (hvc1) — half the RAM & faster!
  const hevcCandidates: Candidate[] = [
    ...(fps >= 120
      ? [{ container: 'mp4' as const, codec: 'hvc1.1.6.L156.B0', muxerVideo: 'hevc' as const, label: `MP4 · ${resShort} HEVC L5.2` }]
      : []),
    { container: 'mp4', codec: 'hvc1.1.6.L153.B0', muxerVideo: 'hevc', label: `MP4 · ${resShort} HEVC L5.1` },
    { container: 'mp4', codec: 'hvc1.1.6.L150.B0', muxerVideo: 'hevc', label: `MP4 · ${resShort} HEVC L5.0` },
    { container: 'mp4', codec: 'hev1.1.6.L153.B0', muxerVideo: 'hevc', label: `MP4 · ${resShort} HEVC` },
    { container: 'mp4', codec: 'hev1.1.6.L150.B0', muxerVideo: 'hevc', label: `MP4 · ${resShort} HEVC` },
  ];

  // Universal H.264 profiles (Levels 6.2 -> 4.0)
  const h264Candidates: Candidate[] = [
    ...(fps >= 120
      ? [
          { container: 'mp4' as const, codec: 'avc1.64003e', muxerVideo: 'avc' as const, label: `MP4 · ${resShort} H.264 L6.2` },
          { container: 'mp4' as const, codec: 'avc1.64003d', muxerVideo: 'avc' as const, label: `MP4 · ${resShort} H.264 L6.1` },
          { container: 'mp4' as const, codec: 'avc1.64003c', muxerVideo: 'avc' as const, label: `MP4 · ${resShort} H.264 L6.0` },
          { container: 'mp4' as const, codec: 'avc1.4d003e', muxerVideo: 'avc' as const, label: `MP4 · ${resShort} H.264 Main L6.2` },
          { container: 'mp4' as const, codec: 'avc1.4d003c', muxerVideo: 'avc' as const, label: `MP4 · ${resShort} H.264 Main L6.0` },
        ]
      : []),
    { container: 'mp4', codec: 'avc1.640034', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 High` },
    { container: 'mp4', codec: 'avc1.640033', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 High` },
    { container: 'mp4', codec: 'avc1.4d0034', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 Main` },
    { container: 'mp4', codec: 'avc1.4d0033', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 Main` },
    { container: 'mp4', codec: 'avc1.420034', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 Baseline` },
    { container: 'mp4', codec: 'avc1.64002a', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 L4.2` },
    { container: 'mp4', codec: 'avc1.4d002a', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 Main L4.2` },
    { container: 'mp4', codec: 'avc1.640028', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 L4.0` },
    { container: 'mp4', codec: 'avc1.4d0028', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 Main L4.0` },
    { container: 'mp4', codec: 'avc1.420028', muxerVideo: 'avc', label: `MP4 · ${resShort} H.264 Baseline L4.0` },
  ];

  const vp9Candidates: Candidate[] = [
    ...(fps >= 120
      ? [
          { container: 'mp4' as const, codec: 'vp09.00.60.08', muxerVideo: 'vp9' as const, label: `MP4 · ${resShort} VP9 L6.0` },
          { container: 'mp4' as const, codec: 'vp09.00.52.08', muxerVideo: 'vp9' as const, label: `MP4 · ${resShort} VP9 L5.2` },
        ]
      : []),
    { container: 'mp4', codec: 'vp09.00.51.08', muxerVideo: 'vp9', label: `MP4 · ${resShort} VP9` },
    { container: 'mp4', codec: 'vp09.00.50.08', muxerVideo: 'vp9', label: `MP4 · ${resShort} VP9` },
    ...(fps >= 120
      ? [
          { container: 'webm' as const, codec: 'vp09.00.60.08', muxerVideo: 'V_VP9' as const, label: `WebM · ${resShort} VP9 L6.0` },
          { container: 'webm' as const, codec: 'vp09.00.52.08', muxerVideo: 'V_VP9' as const, label: `WebM · ${resShort} VP9 L5.2` },
        ]
      : []),
    { container: 'webm', codec: 'vp09.00.51.08', muxerVideo: 'V_VP9', label: `WebM · ${resShort} VP9` },
    { container: 'webm', codec: 'vp09.00.50.08', muxerVideo: 'V_VP9', label: `WebM · ${resShort} VP9` },
  ];

  // On mobile (iPhone), prioritize HEVC (native 4K hardware) & H.264 — skip software VP9.
  const passes: Array<{
    candidates: Candidate[];
    hardwareAcceleration: HardwareAcceleration;
  }> = isMobile
    ? [
        { candidates: h264Candidates, hardwareAcceleration: 'prefer-hardware' },
        { candidates: hevcCandidates, hardwareAcceleration: 'prefer-hardware' },
        { candidates: h264Candidates, hardwareAcceleration: 'no-preference' },
        { candidates: hevcCandidates, hardwareAcceleration: 'no-preference' },
      ]
    : [
        { candidates: h264Candidates, hardwareAcceleration: 'prefer-hardware' },
        { candidates: h264Candidates, hardwareAcceleration: 'no-preference' },
        { candidates: hevcCandidates, hardwareAcceleration: 'prefer-hardware' },
        { candidates: vp9Candidates, hardwareAcceleration: 'prefer-hardware' },
        { candidates: vp9Candidates, hardwareAcceleration: 'no-preference' },
      ];

  let videoOnlyFallback: SelectedPipeline | null = null;

  for (const pass of passes) {
    for (const vc of pass.candidates) {
      try {
        const vSupport = await VideoEncoder.isConfigSupported({
          codec: vc.codec,
          width,
          height,
          bitrate,
          framerate: fps,
          hardwareAcceleration: pass.hardwareAcceleration,
        });
        if (!vSupport.supported) continue;

        if (!hasAudio || typeof AudioEncoder === 'undefined') {
          return {
            container: vc.container,
            videoCodecString: vc.codec,
            muxerVideoCodec: vc.muxerVideo,
            hardwareAcceleration: pass.hardwareAcceleration,
            audioCodecString: null,
            muxerAudioCodec: null,
            label: vc.label,
          };
        }

        if (!videoOnlyFallback) {
          videoOnlyFallback = {
            container: vc.container,
            videoCodecString: vc.codec,
            muxerVideoCodec: vc.muxerVideo,
            hardwareAcceleration: pass.hardwareAcceleration,
            audioCodecString: null,
            muxerAudioCodec: null,
            label: `${vc.label} (Video Only)`,
          };
        }

        const audioCandidates =
          vc.container === 'mp4'
            ? [
                { codec: 'mp4a.40.2', muxer: 'aac' as const },
                { codec: 'opus', muxer: 'opus' as const },
              ]
            : [{ codec: 'opus', muxer: 'A_OPUS' as const }];

        for (const ac of audioCandidates) {
          try {
            const aSupport = await AudioEncoder.isConfigSupported({
              codec: ac.codec,
              numberOfChannels: channels,
              sampleRate,
              bitrate: 192_000,
            });
            if (aSupport.supported) {
              return {
                container: vc.container,
                videoCodecString: vc.codec,
                muxerVideoCodec: vc.muxerVideo,
                hardwareAcceleration: pass.hardwareAcceleration,
                audioCodecString: ac.codec,
                muxerAudioCodec: ac.muxer,
                label: `${vc.label} + ${ac.muxer === 'aac' ? 'AAC' : 'Opus'}`,
              };
            }
          } catch {
            continue;
          }
        }
      } catch {
        continue;
      }
    }
  }

  return videoOnlyFallback;
}

export function triggerBlobDownload(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    // On iOS Safari / sandboxed iframes programmatic clicks can be ignored;
    // the caller still keeps downloadUrl + downloadBlob for manual Save / Share Sheet.
  }
  return url;
}

export async function export4KStillPng(
  engine: LivingSceneEngine,
  envelope: BeatEnvelopeData,
  scenes: SceneSpec[],
  time: number,
  lockSceneIndex: number | null = null
): Promise<string> {
  const beat = sampleBeatFrame(time, envelope, scenes);
  engine.beginExactExportSize(3840, 2160);
  engine.renderFrame(beat, lockSceneIndex);
  const canvas = engine.getCanvas();
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode 4K PNG frame'))),
      'image/png'
    );
  });
  engine.endExactExportSize();
  const idx = lockSceneIndex !== null ? lockSceneIndex : beat.sceneIndex;
  const sceneName = scenes[idx]?.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') ?? 'scene';
  const filename = `aethervoxel-4k-uhd-${sceneName}.png`;
  if (isLikelyMobileDevice() && canShareVideoFile(blob, filename)) {
    const shared = await shareVideoFile(blob, filename);
    if (shared) return URL.createObjectURL(blob);
  }
  return triggerBlobDownload(blob, filename);
}

/**
 * Server-side 4K Ultra HD FFmpeg MP4 exporter.
 * Encodes true 3840x2160 / 2K / 1080p H.264 High + 48kHz AAC MP4 on the server
 * and serves it with real HTTP Content-Disposition: attachment + Range streaming,
 * so it downloads reliably in Chrome on iPhone, Safari on iPhone, and Desktop
 * without hitting mobile browser RAM or WebCodecs limits.
 */
export async function exportServer4KVideo(params: {
  resolution: ExportResolution;
  fps: ExportFrameRate;
  signal: AbortSignal;
  onProgress: (p: ExportProgress) => void;
}): Promise<{ url: string; streamUrl: string; filename: string }> {
  const { resolution, fps, signal, onProgress } = params;
  const { label: resolutionLabel } = getResolutionDimensions(resolution);
  const totalFrames = Math.ceil(MONTAGE_DURATION * fps);

  onProgress({
    status: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 1,
    resolutionLabel,
    codecLabel: `MP4 · ${resolution === '4k' ? '4K' : resolution === '1440p' ? '2K' : '1080p'} H.264 High + 48kHz AAC`,
    message: `Starting ${resolutionLabel} server encoder…`,
  });

  const startResp = await fetch('/api/export/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resolution, fps }),
    signal,
  });

  if (!startResp.ok) {
    let detail = `Server returned HTTP ${startResp.status}`;
    try {
      const errJson = (await startResp.json()) as { error?: string };
      if (errJson.error) detail = errJson.error;
    } catch {
      // Ignore parse error
    }
    throw new Error(detail);
  }

  type JobPayload = {
    jobId: string;
    status: 'queued' | 'rendering' | 'done' | 'error';
    percent: number;
    message: string;
    codecLabel: string;
    fileSizeBytes: number;
    filename: string;
    downloadUrl: string;
    streamUrl: string;
    error?: string;
  };

  let job = (await startResp.json()) as JobPayload;

  while (job.status === 'queued' || job.status === 'rendering') {
    if (signal.aborted) throw new Error('Export cancelled');
    const curFrame = Math.min(totalFrames, Math.round((job.percent / 100) * totalFrames));
    onProgress({
      status: 'rendering',
      currentFrame: curFrame,
      totalFrames,
      percent: Math.max(1, Math.min(99, job.percent)),
      resolutionLabel,
      codecLabel: job.codecLabel,
      message: job.message,
    });

    await new Promise((r) => setTimeout(r, 750));
    if (signal.aborted) throw new Error('Export cancelled');

    const pollResp = await fetch(`/api/export/status/${encodeURIComponent(job.jobId)}`, {
      signal,
    });
    if (!pollResp.ok) {
      throw new Error(`Lost connection to export job (HTTP ${pollResp.status}).`);
    }
    job = (await pollResp.json()) as JobPayload;
  }

  if (job.status === 'error') {
    throw new Error(job.error || job.message || 'Server video render failed.');
  }

  // Trigger real HTTP attachment download (works natively in Chrome on iPhone & Desktop!)
  try {
    const a = document.createElement('a');
    a.href = job.downloadUrl;
    a.download = job.filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    // Manual Download MP4 button remains visible in modal
  }

  onProgress({
    status: 'done',
    currentFrame: totalFrames,
    totalFrames,
    percent: 100,
    resolutionLabel,
    codecLabel: job.codecLabel,
    message: job.message,
    downloadUrl: job.downloadUrl,
    streamUrl: job.streamUrl,
    downloadFilename: job.filename,
  });

  return {
    url: job.downloadUrl,
    streamUrl: job.streamUrl,
    filename: job.filename,
  };
}

/**
 * Safari / iPhone-native hardware MediaRecorder fallback.
 * Records real-time MP4 (defaults to FULL 4K 3840×2160 H.264/HEVC + AAC via Apple AVFoundation on iOS)
 * when WebCodecs rejects the config or hits WebKit's WebGL VideoFrame bug.
 */
export async function exportSafeFallbackVideo(params: {
  engine: LivingSceneEngine;
  envelope: BeatEnvelopeData;
  scenes: SceneSpec[];
  audioBuffer: AudioBuffer | null;
  resolution?: ExportResolution;
  fps?: 30 | 60;
  signal: AbortSignal;
  onProgress: (p: ExportProgress) => void;
}): Promise<{ url: string; filename: string; blob: Blob }> {
  const { engine, envelope, scenes, audioBuffer, signal, onProgress } = params;
  const resolution: ExportResolution = params.resolution ?? '4k';
  const { width: recW, height: recH } = getResolutionDimensions(resolution);
  const resTag = resolution === '4k' ? '4k-uhd' : resolution;
  const resShort = resolution === '4k' ? '4K' : resolution === '1440p' ? '2K' : '1080p';
  const fps = params.fps ?? 30;
  const duration = MONTAGE_DURATION;
  const totalFrames = Math.ceil(duration * fps);
  const resolutionLabel = `${recW} × ${recH} (${resShort} Native MP4)`;

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Video recording is not supported in this browser.');
  }

  const mimeCandidates = [
    'video/mp4;codecs=avc1.640033,mp4a.40.2',
    'video/mp4;codecs=hvc1.1.6.L153.B0,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const selectedMime =
    mimeCandidates.find((m) => {
      try {
        return MediaRecorder.isTypeSupported(m);
      } catch {
        return false;
      }
    }) ?? '';
  const isMp4 = selectedMime.includes('mp4') || selectedMime === '';
  const ext = isMp4 ? 'mp4' : 'webm';
  const codecLabel = isMp4
    ? `MP4 · Apple Native ${resShort} (${fps}fps)`
    : `WebM · Native ${resShort} (${fps}fps)`;

  onProgress({
    status: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 0,
    resolutionLabel,
    codecLabel,
    message: `Starting native ${resShort} MP4 recorder…`,
  });

  const recCanvas = document.createElement('canvas');
  recCanvas.width = recW;
  recCanvas.height = recH;
  const recCtx = recCanvas.getContext('2d', { alpha: false });
  if (!recCtx) {
    throw new Error(`Could not create ${resShort} recording canvas.`);
  }
  recCtx.fillStyle = '#05060b';
  recCtx.fillRect(0, 0, recW, recH);

  // Render at exact requested resolution (3840×2160 for true 4K!)
  engine.beginExactExportSize(recW, recH);
  const glCanvas = engine.getCanvas();
  const gl = engine.renderer.getContext();

  // Render first frame before captureStream starts
  const firstBeat = sampleBeatFrame(0, envelope, scenes);
  engine.renderFrame(firstBeat);
  gl.flush();
  recCtx.drawImage(glCanvas, 0, 0, recW, recH);

  const canvasStream = recCanvas.captureStream(fps);
  const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

  let audioCtx: AudioContext | null = null;
  let audioSrc: AudioBufferSourceNode | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;

  if (audioBuffer) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      audioDest = audioCtx.createMediaStreamDestination();
      audioSrc = audioCtx.createBufferSource();
      audioSrc.buffer = audioBuffer;
      audioSrc.connect(audioDest);
      tracks.push(...audioDest.stream.getAudioTracks());
    } catch {
      // Proceed cleanly without audio if WebAudio fails to attach
    }
  }

  const videoBps = getTargetBitrate(recW, fps, true);
  const combinedStream = new MediaStream(tracks);
  const recorderOptions: MediaRecorderOptions = {
    videoBitsPerSecond: videoBps,
    audioBitsPerSecond: 192_000,
  };
  if (selectedMime) recorderOptions.mimeType = selectedMime;

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(combinedStream, recorderOptions);
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  let rafId = 0;

  try {
    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        const finalType = recorder.mimeType || selectedMime || 'video/mp4';
        resolve(new Blob(chunks, { type: finalType }));
      };
      recorder.onerror = (ev) => {
        const errObj = (ev as unknown as { error?: Error }).error;
        reject(errObj ?? new Error('Native video recorder error.'));
      };
    });

    recorder.start(250);
    const startMs = performance.now();
    if (audioSrc) {
      audioSrc.start(0);
    }

    let lastUiUpdate = 0;
    await new Promise<void>((resolve, reject) => {
      const step = () => {
        if (signal.aborted) {
          reject(new Error('Export cancelled'));
          return;
        }
        const elapsedSec = (performance.now() - startMs) / 1000;
        const clampedSec = Math.min(duration, elapsedSec);

        const beat = sampleBeatFrame(clampedSec, envelope, scenes);
        engine.renderFrame(beat);
        gl.flush();
        recCtx.drawImage(glCanvas, 0, 0, recW, recH);

        const now = performance.now();
        if (now - lastUiUpdate > 140 || elapsedSec >= duration) {
          lastUiUpdate = now;
          const pct = Math.min(95, Math.round((clampedSec / duration) * 95));
          const curFrame = Math.min(totalFrames, Math.round(clampedSec * fps));
          onProgress({
            status: 'rendering',
            currentFrame: curFrame,
            totalFrames,
            percent: pct,
            resolutionLabel,
            codecLabel,
            message: `Recording ${resShort} · ${clampedSec.toFixed(1)}s / ${duration.toFixed(1)}s`,
          });
        }

        if (elapsedSec >= duration) {
          resolve();
          return;
        }
        rafId = requestAnimationFrame(step);
      };
      rafId = requestAnimationFrame(step);
    });

    onProgress({
      status: 'muxing',
      currentFrame: totalFrames,
      totalFrames,
      percent: 97,
      resolutionLabel,
      codecLabel,
      message: `Finalizing ${resShort} MP4 file…`,
    });

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    const blob = await donePromise;
    const filename = `aethervoxel-${resTag}-${fps}fps.${ext}`;
    const url = isLikelyMobileDevice() ? URL.createObjectURL(blob) : triggerBlobDownload(blob, filename);

    onProgress({
      status: 'done',
      currentFrame: totalFrames,
      totalFrames,
      percent: 100,
      resolutionLabel,
      codecLabel,
      message: `Ready to save ${filename} (${(blob.size / (1024 * 1024)).toFixed(1)} MB)`,
      downloadUrl: url,
      downloadFilename: filename,
      downloadBlob: blob,
      downloadMimeType: blob.type || (isMp4 ? 'video/mp4' : 'video/webm'),
    });

    return { url, filename, blob };
  } finally {
    cancelAnimationFrame(rafId);
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      // Ignore
    }
    try {
      audioSrc?.stop();
    } catch {
      // Ignore
    }
    try {
      await audioCtx?.close();
    } catch {
      // Ignore
    }
    combinedStream.getTracks().forEach((t) => t.stop());
    recCanvas.width = 0;
    recCanvas.height = 0;
    engine.endExactExportSize();
  }
}

export async function exportMontageVideo(params: {
  engine: LivingSceneEngine;
  envelope: BeatEnvelopeData;
  scenes: SceneSpec[];
  audioBuffer: AudioBuffer | null;
  resolution: ExportResolution;
  fps: ExportFrameRate;
  signal: AbortSignal;
  onProgress: (p: ExportProgress) => void;
}): Promise<{ url: string; filename: string; blob: Blob }> {
  const { engine, envelope, scenes, audioBuffer, resolution, fps, signal, onProgress } = params;
  const { width, height, label: resolutionLabel } = getResolutionDimensions(resolution);
  const duration = MONTAGE_DURATION;
  const totalFrames = Math.ceil(duration * fps);
  const isMobile = isLikelyMobileDevice();

  onProgress({
    status: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 0,
    resolutionLabel,
    codecLabel: 'Checking hardware encoder…',
    message: `Preparing ${resolutionLabel} master…`,
  });

  const normalizedAudio = audioBuffer
    ? await normalizeAudioTo48kStereo(audioBuffer, duration)
    : null;
  const sampleRate = normalizedAudio ? normalizedAudio.sampleRate : 48000;
  const numberOfChannels = normalizedAudio ? Math.min(2, normalizedAudio.numberOfChannels) : 2;

  const pipeline = await selectBestWebCodecsPipeline(
    width,
    height,
    fps,
    Boolean(normalizedAudio),
    sampleRate,
    numberOfChannels
  );

  if (!pipeline) {
    // Automatically fall back to Safari/native MediaRecorder preserving the requested resolution (e.g. 4K 30fps!)
    if (typeof MediaRecorder !== 'undefined') {
      return await exportSafeFallbackVideo({
        engine,
        envelope,
        scenes,
        audioBuffer: normalizedAudio ?? audioBuffer,
        resolution,
        fps: fps >= 60 ? 60 : 30,
        signal,
        onProgress,
      });
    }
    throw new Error(
      `This browser/device cannot encode ${resolutionLabel} at ${fps} fps. Try 4K 30 fps or export from Chrome/Edge on desktop.`
    );
  }

  const bitrate = getTargetBitrate(width, fps, isMobile);

  let mp4Muxer: Mp4Muxer<Mp4ArrayBufferTarget> | null = null;
  let webmMuxer: WebmMuxer<WebmArrayBufferTarget> | null = null;

  if (pipeline.container === 'mp4') {
    mp4Muxer = new Mp4Muxer({
      target: new Mp4ArrayBufferTarget(),
      video: {
        codec: pipeline.muxerVideoCodec as 'avc' | 'hevc' | 'vp9',
        width,
        height,
        frameRate: fps,
      },
      audio:
        pipeline.muxerAudioCodec && normalizedAudio
          ? {
              codec: pipeline.muxerAudioCodec as 'aac' | 'opus',
              numberOfChannels,
              sampleRate,
            }
          : undefined,
      // On mobile (iPhone 12), disable in-memory fastStart to halve peak RAM for 4K exports!
      fastStart: isMobile ? false : 'in-memory',
    });
  } else {
    webmMuxer = new WebmMuxer({
      target: new WebmArrayBufferTarget(),
      video: {
        codec: 'V_VP9',
        width,
        height,
        frameRate: fps,
      },
      audio:
        pipeline.muxerAudioCodec && normalizedAudio
          ? {
              codec: 'A_OPUS',
              numberOfChannels,
              sampleRate,
            }
          : undefined,
    });
  }

  let encoderError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (mp4Muxer) mp4Muxer.addVideoChunk(chunk, meta);
      else if (webmMuxer) webmMuxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: pipeline.videoCodecString,
    width,
    height,
    bitrate,
    framerate: fps,
    hardwareAcceleration: pipeline.hardwareAcceleration,
  });

  let audioEncoder: AudioEncoder | null = null;
  if (pipeline.audioCodecString && normalizedAudio) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        if (mp4Muxer) mp4Muxer.addAudioChunk(chunk, meta);
        else if (webmMuxer) webmMuxer.addAudioChunk(chunk, meta);
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure({
      codec: pipeline.audioCodecString,
      numberOfChannels,
      sampleRate,
      bitrate: 192_000,
    });
  }

  // Switch Three.js renderer to exact target resolution
  engine.beginExactExportSize(width, height);
  const canvas = engine.getCanvas();
  const gl = engine.renderer.getContext();

  // Reusable 2D staging canvas:
  // Used by default on mobile (iOS Safari WebKit loses direct WebGL VideoFrame buffers)
  // and as an automatic fallback on desktop if direct capture throws.
  const staging: { canvas: HTMLCanvasElement | null; ctx: CanvasRenderingContext2D | null } = {
    canvas: null,
    ctx: null,
  };

  const ensureStaging = () => {
    if (!staging.canvas) {
      staging.canvas = document.createElement('canvas');
      staging.canvas.width = width;
      staging.canvas.height = height;
      staging.ctx = staging.canvas.getContext('2d', { alpha: false });
    }
    return staging;
  };

  const captureVideoFrame = (
    beat: ReturnType<typeof sampleBeatFrame>,
    timestampUs: number,
    durationUs: number
  ): VideoFrame => {
    if (gl.isContextLost()) {
      throw new Error(
        `Graphics context reset while exporting ${resolutionLabel} @ ${fps} fps. Try 4K 30 fps or the Native MP4 Recorder button below.`
      );
    }
    gl.finish();

    // On mobile (iOS Safari), copy synchronously to 2D canvas first to avoid WebKit's "Canvas has no frame" bug
    if (isMobile) {
      const s = ensureStaging();
      if (s.ctx && s.canvas) {
        s.ctx.drawImage(canvas, 0, 0, width, height);
        return new VideoFrame(s.canvas, { timestamp: timestampUs, duration: durationUs });
      }
    }

    try {
      return new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (!/no frame|invalid|empty|detach|lost/i.test(msg)) {
        throw firstErr;
      }

      engine.renderFrame(beat);
      if (gl.isContextLost()) {
        throw new Error(
          `Graphics context reset while exporting ${resolutionLabel} @ ${fps} fps. Try 4K 30 fps or the Native MP4 Recorder button below.`
        );
      }
      gl.finish();

      const s = ensureStaging();
      if (!s.ctx || !s.canvas) {
        throw firstErr;
      }
      s.ctx.drawImage(canvas, 0, 0, width, height);
      try {
        return new VideoFrame(s.canvas, { timestamp: timestampUs, duration: durationUs });
      } catch (secondErr) {
        if (isMobile) {
          throw new Error(
            `iPhone Safari stopped encoding at ${resolutionLabel} ${fps} fps (${msg}). Try 4K 30 fps or tap "Try Native MP4 Recorder" below.`
          );
        }
        throw secondErr;
      }
    }
  };

  try {
    // 1. Encode and flush 48kHz stereo audio chunks BEFORE starting video frames
    // so AudioEncoder never competes with VideoEncoder on mobile hardware.
    if (audioEncoder && normalizedAudio) {
      const totalAudioSamples = Math.min(normalizedAudio.length, Math.floor(duration * sampleRate));
      const chunkSamples = 4096;
      const ch0 = normalizedAudio.getChannelData(0);
      const ch1 = numberOfChannels > 1 ? normalizedAudio.getChannelData(1) : ch0;

      for (let offset = 0; offset < totalAudioSamples; offset += chunkSamples) {
        if (signal.aborted) throw new Error('Export cancelled');
        if (encoderError) throw encoderError;

        while (audioEncoder.encodeQueueSize > 8) {
          await new Promise((r) => setTimeout(r, 2));
          if (signal.aborted) throw new Error('Export cancelled');
          if (encoderError) throw encoderError;
        }

        const frameCount = Math.min(chunkSamples, totalAudioSamples - offset);
        const planar = new Float32Array(frameCount * numberOfChannels);
        planar.set(ch0.subarray(offset, offset + frameCount), 0);
        if (numberOfChannels > 1) {
          planar.set(ch1.subarray(offset, offset + frameCount), frameCount);
        }

        const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: frameCount,
          numberOfChannels,
          timestamp: timestampUs,
          data: planar,
        });
        audioEncoder.encode(audioData);
        audioData.close();
      }
      await audioEncoder.flush();
      audioEncoder.close();
      audioEncoder = null;
    }

    // 2. Render and encode every deterministic frame with drift-free microsecond timestamps.
    // Always drain encoder backpressure BEFORE renderFrame() — never yield between
    // renderFrame() and capturing VideoFrame.
    const maxQueueSize = isMobile || (width >= 3840 && fps >= 120) ? 2 : 4;
    const yieldEvery = fps >= 120 ? 4 : 2;
    for (let f = 0; f < totalFrames; f++) {
      if (signal.aborted) throw new Error('Export cancelled');
      if (encoderError) throw encoderError;

      while (videoEncoder.encodeQueueSize > maxQueueSize) {
        await new Promise((r) => setTimeout(r, 4));
        if (signal.aborted) throw new Error('Export cancelled');
        if (encoderError) throw encoderError;
      }

      const t = f / fps;
      const beat = sampleBeatFrame(t, envelope, scenes);
      engine.renderFrame(beat);

      const timestampUs = Math.round((f * 1_000_000) / fps);
      const nextTimestampUs = Math.round(((f + 1) * 1_000_000) / fps);
      const frameDurationUs = Math.max(1, nextTimestampUs - timestampUs);
      const vf = captureVideoFrame(beat, timestampUs, frameDurationUs);
      const isKeyFrame = f === 0 || f % (fps * 2) === 0 || beat.cutFlash > 0.92;
      videoEncoder.encode(vf, { keyFrame: isKeyFrame });
      vf.close();

      if (f % yieldEvery === 0 || f === totalFrames - 1) {
        const pct = Math.round(((f + 1) / totalFrames) * 95);
        onProgress({
          status: 'rendering',
          currentFrame: f + 1,
          totalFrames,
          percent: pct,
          resolutionLabel,
          codecLabel: pipeline.label,
          message: `Rendering ${resolutionLabel} @ ${fps}fps · Frame ${f + 1} / ${totalFrames}`,
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    onProgress({
      status: 'muxing',
      currentFrame: totalFrames,
      totalFrames,
      percent: 97,
      resolutionLabel,
      codecLabel: pipeline.label,
      message: 'Finalizing video file…',
    });

    await videoEncoder.flush();
    videoEncoder.close();

    if (encoderError) throw encoderError;

    let arrayBuffer: ArrayBuffer;
    let mimeType: string;
    let ext: string;

    if (mp4Muxer) {
      mp4Muxer.finalize();
      arrayBuffer = mp4Muxer.target.buffer;
      mimeType = 'video/mp4';
      ext = 'mp4';
    } else if (webmMuxer) {
      webmMuxer.finalize();
      arrayBuffer = webmMuxer.target.buffer;
      mimeType = 'video/webm';
      ext = 'webm';
    } else {
      throw new Error('No muxer initialized');
    }

    const blob = new Blob([arrayBuffer], { type: mimeType });
    const resTag = resolution === '4k' ? '4k-uhd' : resolution;
    const filename = `aethervoxel-${resTag}-${fps}fps.${ext}`;
    const url = isMobile ? URL.createObjectURL(blob) : triggerBlobDownload(blob, filename);

    onProgress({
      status: 'done',
      currentFrame: totalFrames,
      totalFrames,
      percent: 100,
      resolutionLabel,
      codecLabel: pipeline.label,
      message: `Ready to save ${filename} (${(blob.size / (1024 * 1024)).toFixed(1)} MB)`,
      downloadUrl: url,
      downloadFilename: filename,
      downloadBlob: blob,
      downloadMimeType: mimeType,
    });

    return { url, filename, blob };
  } finally {
    if (staging.canvas) {
      staging.canvas.width = 0;
      staging.canvas.height = 0;
      staging.canvas = null;
      staging.ctx = null;
    }
    engine.endExactExportSize();
    if (videoEncoder.state !== 'closed') {
      try {
        videoEncoder.close();
      } catch {
        // Ignore
      }
    }
    if (audioEncoder && audioEncoder.state !== 'closed') {
      try {
        audioEncoder.close();
      } catch {
        // Ignore
      }
    }
  }
}
