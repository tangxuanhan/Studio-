import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  getExportFilePath,
  getExportJob,
  startServerExportJob,
} from './src/server/videoRender.ts';
import type { ExportFrameRate, ExportResolution } from './src/types/montage.ts';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

function isValidRes(v: unknown): v is ExportResolution {
  return v === '4k' || v === '1440p' || v === '1080p';
}

function isValidFps(v: unknown): v is ExportFrameRate {
  return v === 30 || v === 60 || v === 120;
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  // Start (or reuse cached/active) server-side 4K MP4 render job
  app.post('/api/export/start', (req, res) => {
    const rawRes = req.body?.resolution ?? '4k';
    const rawFps = Number(req.body?.fps ?? 30);

    if (!isValidRes(rawRes) || !isValidFps(rawFps)) {
      res.status(400).json({ error: 'Invalid resolution or frame rate.' });
      return;
    }

    try {
      const job = startServerExportJob(rawRes, rawFps);
      res.json(job);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start export job.',
      });
    }
  });

  // Poll render progress
  app.get('/api/export/status/:jobId', (req, res) => {
    const job = getExportJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Export job not found.' });
      return;
    }
    res.json(job);
  });

  // Direct native MP4 endpoints for iPhone Chrome & Safari (opens native player with Share/Save Video)
  app.get(['/4k120.mp4', '/4k120', '/video-4k-120'], (_req, res) => {
    const filePath = getExportFilePath('aethervoxel-4k-uhd-120fps.mp4');
    if (!filePath) {
      res.status(404).send('Video not found. Please render in the app first.');
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'inline; filename="aethervoxel-4k-uhd-120fps.mp4"');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(filePath);
  });

  app.get(['/4k30.mp4', '/4k30', '/video-4k-30'], (_req, res) => {
    const filePath = getExportFilePath('aethervoxel-4k-uhd-30fps.mp4');
    if (!filePath) {
      res.status(404).send('Video not found. Please render in the app first.');
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'inline; filename="aethervoxel-4k-uhd-30fps.mp4"');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(filePath);
  });

  // Standalone download landing page (bypasses iframe sandboxing on mobile & auto-triggers download)
  app.get('/download/:filename', (req, res) => {
    const filename = req.params.filename;
    const filePath = getExportFilePath(filename);
    if (!filePath) {
      res.status(404).send('Video not found. Please render in the app first.');
      return;
    }
    const stat = fs.statSync(filePath);
    const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Download ${filename}</title>
  <style>
    body {
      margin: 0;
      padding: 24px 16px;
      background: #07080d;
      color: #f3f4f6;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      min-height: 100vh;
      box-sizing: border-box;
      text-align: center;
    }
    .card {
      width: 100%;
      max-width: 520px;
      background: #111420;
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 16px;
      padding: 20px;
      box-sizing: border-box;
      box-shadow: 0 10px 30px rgba(0,0,0,0.5);
    }
    video {
      width: 100%;
      aspect-ratio: 16/9;
      background: #000;
      border-radius: 10px;
      margin-bottom: 16px;
    }
    h1 {
      font-size: 1.15rem;
      margin: 0 0 6px 0;
    }
    p {
      color: #94a3b8;
      font-size: 0.85rem;
      margin: 0 0 18px 0;
    }
    .btn {
      display: block;
      width: 100%;
      box-sizing: border-box;
      padding: 14px 18px;
      margin-bottom: 12px;
      background: #f59e0b;
      color: #05060b;
      text-decoration: none;
      font-weight: 700;
      font-size: 0.95rem;
      border-radius: 10px;
      border: none;
      cursor: pointer;
    }
    .btn:active { background: #d97706; }
    .btn-secondary {
      background: rgba(255,255,255,0.08);
      color: #e2e8f0;
      border: 1px solid rgba(255,255,255,0.14);
    }
    .tip {
      font-size: 0.75rem;
      color: #64748b;
      margin-top: 12px;
      line-height: 1.4;
    }
  </style>
</head>
<body>
  <div class="card">
    <video src="/api/export/stream/${encodeURIComponent(filename)}" controls playsinline autoplay muted loop></video>
    <h1>${filename}</h1>
    <p>4K Ultra HD (3840×2160) · 120 fps · ${sizeMb} MB</p>
    <a id="dlBtn" class="btn" href="/api/export/download/${encodeURIComponent(filename)}" download="${filename}">
      ⬇️ Tap to Download 4K Video
    </a>
    <button id="shareBtn" class="btn btn-secondary" style="display:none;" type="button">
      📲 Save to Photos / Camera Roll
    </button>
    <div class="tip">
      If the download doesn't begin automatically, tap the button above or long-press the video to save.
    </div>
  </div>
  <script>
    setTimeout(() => {
      const a = document.getElementById('dlBtn');
      if (a) a.click();
    }, 500);

    if (navigator.canShare) {
      const shareBtn = document.getElementById('shareBtn');
      shareBtn.style.display = 'block';
      shareBtn.addEventListener('click', async () => {
        shareBtn.textContent = 'Preparing video…';
        try {
          const res = await fetch('/api/export/stream/${encodeURIComponent(filename)}');
          const blob = await res.blob();
          const file = new File([blob], '${filename}', { type: 'video/mp4' });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: '${filename}' });
          } else {
            window.location.href = '/api/export/download/${encodeURIComponent(filename)}';
          }
        } catch (e) {
          window.location.href = '/api/export/download/${encodeURIComponent(filename)}';
        } finally {
          shareBtn.textContent = '📲 Save to Photos / Camera Roll';
        }
      });
    }
  </script>
</body>
</html>`);
  });

  // Force browser attachment download (works in Chrome on iPhone, Safari on iPhone, & Desktop!)
  app.get('/api/export/download/:filename', (req, res) => {
    const filePath = getExportFilePath(req.params.filename);
    if (!filePath) {
      res.status(404).json({ error: 'Video file not found.' });
      return;
    }
    const stat = fs.statSync(filePath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.filename}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(filePath);
  });

  // Inline HTTP Range stream for smooth <video controls> preview on iPhone Chrome/Safari
  app.get('/api/export/stream/:filename', (req, res) => {
    const filePath = getExportFilePath(req.params.filename);
    if (!filePath) {
      res.status(404).json({ error: 'Video file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `inline; filename="${req.params.filename}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(filePath);
  });

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) res.sendFile(indexHtml);
      else res.status(404).send('Build not found');
    });
  } else {
    // HMR is disabled in this environment; serve a WebSocket-free /@vite/client shim
    // so Vite's dev CSS/module transforms work cleanly without throwing @vite/client:234:39.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheets = new Map();
export function updateStyle(id, content) {
  let el = sheets.get(id);
  if (!el) {
    el = document.createElement('style');
    el.setAttribute('type', 'text/css');
    el.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(el);
    sheets.set(id, el);
  }
  el.textContent = content;
}
export function removeStyle(id) {
  const el = sheets.get(id);
  if (el) {
    el.remove();
    sheets.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url || url[0] !== '.' && url[0] !== '/') return url;
  const idx = url.indexOf('?');
  if (idx === -1) return url + '?' + queryToInject;
  return url.slice(0, idx + 1) + queryToInject + '&' + url.slice(idx + 1);
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
