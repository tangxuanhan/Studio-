import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import { canShareVideoFile, isLikelyMobileDevice, shareVideoFile } from '../export/videoExporter';
import { ExportFrameRate, ExportProgress, ExportResolution } from '../types/montage';

interface ExportModalProps {
  open: boolean;
  resolution: ExportResolution;
  fps: ExportFrameRate;
  progress: ExportProgress;
  onResolutionChange: (r: ExportResolution) => void;
  onFpsChange: (f: ExportFrameRate) => void;
  onStartExport: () => void;
  onStartSafeExport: () => void;
  onCancelExport: () => void;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  resolution,
  fps,
  progress,
  onResolutionChange,
  onFpsChange,
  onStartExport,
  onStartSafeExport,
  onCancelExport,
  onClose,
}) => {
  const isMobile = isLikelyMobileDevice();
  const isInIframe = (() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const [preparedBlob, setPreparedBlob] = useState<Blob | null>(null);
  const [preparingShare, setPreparingShare] = useState(false);
  const [copied, setCopied] = useState(false);

  const isWorking =
    progress.status === 'preparing' ||
    progress.status === 'rendering' ||
    progress.status === 'muxing';

  const activeBlob = progress.downloadBlob ?? preparedBlob;
  const showShareButton =
    progress.status === 'done' &&
    Boolean(activeBlob) &&
    canShareVideoFile(activeBlob ?? undefined, progress.downloadFilename);

  const absoluteDownloadUrl = (() => {
    if (!progress.downloadUrl) return '';
    if (progress.downloadUrl.startsWith('http') || progress.downloadUrl.startsWith('blob:')) {
      return progress.downloadUrl;
    }
    if (typeof window === 'undefined') return progress.downloadUrl;
    return `${window.location.origin}${progress.downloadUrl}`;
  })();

  const isHttpDownload =
    Boolean(progress.downloadUrl) &&
    !progress.downloadUrl?.startsWith('blob:');

  // Reset cached blob whenever the modal closes, a new render begins, or stream changes
  useEffect(() => {
    if (!open || progress.status !== 'done') {
      setPreparedBlob(null);
      setPreparingShare(false);
      setCopied(false);
      return;
    }
    if (progress.downloadBlob || !progress.streamUrl || !isMobile) return;

    let cancelled = false;
    setPreparingShare(true);
    fetch(progress.streamUrl)
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (!cancelled && blob && blob.size > 0) setPreparedBlob(blob);
      })
      .catch(() => {
        // Direct link / Copy Link remains available
      })
      .finally(() => {
        if (!cancelled) setPreparingShare(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, progress.status, progress.downloadBlob, progress.streamUrl, isMobile]);

  if (!open) return null;

  const resolutions: Array<{ id: ExportResolution; title: string; detail: string }> = [
    { id: '4k', title: '4K Ultra HD', detail: '3840 × 2160' },
    { id: '1440p', title: '2K QHD', detail: '2560 × 1440' },
    { id: '1080p', title: 'Full HD', detail: '1920 × 1080' },
  ];

  const bitrateHint = isMobile
    ? resolution === '4k'
      ? fps === 120
        ? '42 Mbps 4K'
        : fps === 60
        ? '32 Mbps 4K'
        : '24 Mbps 4K'
      : resolution === '1440p'
      ? fps === 120
        ? '30 Mbps'
        : fps === 60
        ? '22 Mbps'
        : '16 Mbps'
      : fps === 120
      ? '20 Mbps'
      : fps === 60
      ? '14 Mbps'
      : '10 Mbps'
    : resolution === '4k'
    ? fps === 120
      ? '72 Mbps Master'
      : fps === 60
      ? '52 Mbps Master'
      : '38 Mbps Master'
    : resolution === '1440p'
    ? fps === 120
      ? '42 Mbps'
      : fps === 60
      ? '30 Mbps'
      : '22 Mbps'
    : fps === 120
    ? '26 Mbps'
    : fps === 60
    ? '18 Mbps'
    : '12 Mbps';
  const resShortLabel = resolution === '4k' ? '4K' : resolution === '1440p' ? '2K' : '1080p';

  const handleShare = () => {
    if (activeBlob && progress.downloadFilename) {
      void shareVideoFile(activeBlob, progress.downloadFilename);
    }
  };

  const handleCopyLink = async () => {
    if (!absoluteDownloadUrl) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(absoluteDownloadUrl);
      ok = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = absoluteDownloadUrl;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      style={{ backgroundColor: 'rgba(5, 6, 11, 0.84)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div
        className="flex w-full max-w-lg max-h-[82dvh] flex-col overflow-hidden rounded-xl border border-white/10 shadow-2xl"
        style={{ backgroundColor: '#0e111b' }}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/10 px-4 pt-3.5 pb-2.5 sm:px-6 sm:pt-5 sm:pb-3.5">
          <div className="min-w-0">
            <h2 id="export-modal-title" className="font-display text-base sm:text-xl font-semibold text-white">
              Export Video
            </h2>
            <p className="mt-0.5 text-[11px] sm:text-sm text-slate-400">
              {bitrateHint} · {fps} fps · 28.8s 16:9 Master with 48 kHz Audio.
            </p>
          </div>
          {!isWorking && (
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded-lg p-1.5 sm:p-2 text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-amber-400"
              aria-label="Close export dialog"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4 space-y-3.5 sm:space-y-5">
          <div>
            <label className="block text-xs font-medium text-slate-300">Resolution</label>
            <div className="mt-1.5 sm:mt-2 grid grid-cols-3 gap-2">
              {resolutions.map((item) => {
                const active = resolution === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isWorking}
                    onClick={() => onResolutionChange(item.id)}
                    className={`rounded-lg border px-2.5 sm:px-3 py-2 sm:py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${
                      active
                        ? 'border-amber-400/70 bg-amber-500/15 text-white'
                        : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                    } disabled:opacity-50`}
                  >
                    <div className="text-xs sm:text-sm font-semibold whitespace-nowrap">{item.title}</div>
                    <div className="font-mono-tabular mt-0.5 text-[11px] sm:text-xs text-slate-400">{item.detail}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">Frame Rate</label>
            <div className="mt-1.5 sm:mt-2 grid grid-cols-3 gap-2">
              {([30, 60, 120] as ExportFrameRate[]).map((rate) => {
                const active = fps === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    disabled={isWorking}
                    onClick={() => onFpsChange(rate)}
                    className={`rounded-lg border px-2.5 sm:px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${
                      active
                        ? 'border-amber-400/70 bg-amber-500/15 text-white'
                        : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                    } disabled:opacity-50`}
                  >
                    <div className="font-mono-tabular text-xs sm:text-sm font-semibold whitespace-nowrap">
                      {rate} fps
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {rate === 30
                        ? '864 frames'
                        : rate === 60
                        ? '1,728 frames'
                        : '3,456 frames'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {isMobile && progress.status === 'idle' && (
            <div className="flex items-start gap-2 rounded-lg border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-[11px] leading-snug text-sky-100">
              <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
              <span>
                Renders in real <strong>{resShortLabel} ({fps} fps)</strong> on the server with 48 kHz audio so it downloads cleanly in Chrome &amp; Safari on iPhone without crashing.
              </span>
            </div>
          )}

          {progress.status !== 'idle' && (
            <div className="rounded-lg border border-white/10 bg-black/40 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="truncate font-medium text-slate-200">
                  {progress.status === 'error' ? 'Export stopped' : progress.message}
                </span>
                <span className="font-mono-tabular shrink-0 text-amber-400">{progress.percent}%</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-amber-400 transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-[11px] sm:text-xs text-slate-400">
                <span className="truncate">{progress.codecLabel}</span>
                <span className="font-mono-tabular shrink-0">
                  {progress.currentFrame} / {progress.totalFrames}
                </span>
              </div>
            </div>
          )}

          {progress.status === 'done' && progress.downloadUrl && (
            <div className="space-y-2.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-3 text-xs sm:text-sm text-emerald-200">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="truncate font-medium">{progress.downloadFilename} ready</span>
              </div>
              <video
                src={progress.streamUrl || progress.downloadUrl}
                controls
                playsInline
                preload="metadata"
                className="aspect-video w-full rounded-md bg-black object-contain"
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {showShareButton && (
                  <button
                    type="button"
                    onClick={handleShare}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-400 px-3 py-2.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-300 whitespace-nowrap"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Save to Photos / Share
                  </button>
                )}
                <a
                  href={progress.downloadUrl}
                  download={progress.downloadFilename || 'aethervoxel-4k-uhd-120fps.mp4'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    showShareButton
                      ? 'border border-emerald-300/40 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30'
                      : 'bg-emerald-400 text-slate-950 hover:bg-emerald-300'
                  }`}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download {resShortLabel} MP4
                </a>
              </div>

              {isMobile && !showShareButton && preparingShare && (
                <p className="text-[11px] text-emerald-200/85">
                  Preparing iPhone Save to Photos button…
                </p>
              )}

              {isHttpDownload && (
                <div className="space-y-1.5 rounded-md border border-white/10 bg-black/40 p-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                    <span>Direct {resShortLabel} MP4 Link</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyLink()}
                        className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[11px] font-medium text-white hover:bg-white/20"
                      >
                        {copied ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                        {copied ? 'Copied' : 'Copy Link'}
                      </button>
                      <a
                        href={progress.streamUrl || progress.downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[11px] font-medium text-white hover:bg-white/20"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Open
                      </a>
                    </div>
                  </div>
                  <input
                    type="text"
                    readOnly
                    value={absoluteDownloadUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Direct 4K MP4 download URL"
                    className="font-mono-tabular w-full rounded border border-white/10 bg-black/50 px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
                  />
                  {isMobile && isInIframe && (
                    <p className="text-[11px] leading-snug text-amber-200/90">
                      AI Studio&apos;s preview frame blocks direct phone downloads in Chrome. Tap <strong>Copy Link</strong> and paste it into a new Chrome tab (or use <strong>Save to Photos / Share</strong> above).
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {progress.status === 'error' && (
            <div className="space-y-2.5 rounded-lg border border-rose-400/30 bg-rose-500/10 p-3 text-xs leading-relaxed text-rose-200">
              <p>{progress.message}</p>
              <button
                type="button"
                onClick={onStartSafeExport}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-sky-400 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300"
              >
                <Smartphone className="h-3.5 w-3.5" />
                Try Browser {resShortLabel} Fallback
              </button>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2.5 sm:gap-3 border-t border-white/10 px-4 py-3 sm:px-6 sm:py-4">
          {isWorking ? (
            <button
              type="button"
              onClick={onCancelExport}
              className="rounded-lg border border-white/15 px-4 py-2 text-xs sm:text-sm font-medium text-slate-200 transition-colors hover:bg-white/10 whitespace-nowrap"
            >
              Cancel Render
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/15 px-4 py-2 text-xs sm:text-sm font-medium text-slate-300 transition-colors hover:bg-white/10 whitespace-nowrap"
              >
                Close
              </button>
              <button
                type="button"
                onClick={onStartExport}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 sm:px-5 py-2 text-xs sm:text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-white whitespace-nowrap"
              >
                <Film className="h-4 w-4" />
                {progress.status === 'done'
                  ? 'Render Again'
                  : `Render ${resShortLabel} ${fps}fps MP4`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
