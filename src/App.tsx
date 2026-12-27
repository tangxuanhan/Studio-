import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Image as ImageIcon,
  Maximize2,
  Music,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  AudioPlaybackController,
  BeatEnvelopeData,
  analyzeAudioBuffer,
  createFallbackEnvelope,
  sampleBeatFrame,
} from './audio/beatSyncEngine';
import { ExportModal } from './components/ExportModal';
import {
  export4KStillPng,
  exportSafeFallbackVideo,
  exportServer4KVideo,
  isLikelyMobileDevice,
} from './export/videoExporter';
import { LivingSceneEngine } from './three/LivingSceneEngine';
import {
  DEFAULT_SCENES,
  ExportFrameRate,
  ExportProgress,
  ExportResolution,
  MONTAGE_DURATION,
} from './types/montage';

const AUDIO_TRACK_URL = '/assets/audio/when_it_falls.m4a';

function formatTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  const tenths = Math.floor((s % 1) * 10);
  return `${mins}:${String(rem).padStart(2, '0')}.${tenths}`;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<LivingSceneEngine | null>(null);
  const audioRef = useRef<AudioPlaybackController | null>(null);
  const envelopeRef = useRef<BeatEnvelopeData>(createFallbackEnvelope(DEFAULT_SCENES));
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  const isPlayingRef = useRef(false);
  const hasUserSeekedRef = useRef(false);
  const currentTimeRef = useRef(5.3); // Open directly on Sakura Onsen Dawn preview
  const lastRafTsRef = useRef<number | null>(null);
  const isExportingRef = useRef(false);
  const lockedSceneRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(5.3);
  const [activeSceneIdx, setActiveSceneIdx] = useState(1);
  const [lockedSceneIdx, setLockedSceneIdx] = useState<number | null>(null);
  const [beatPulseUi, setBeatPulseUi] = useState(0);
  const [muted, setMuted] = useState(false);
  const [preview4k, setPreview4k] = useState(false);
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [audioLabel, setAudioLabel] = useState('When It All Falls Down');
  const [audioLoaded, setAudioLoaded] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportRes, setExportRes] = useState<ExportResolution>('4k');
  const [exportFps, setExportFps] = useState<ExportFrameRate>(120);
  const [exportProgress, setExportProgress] = useState<ExportProgress>(() => ({
    status: 'idle',
    currentFrame: 0,
    totalFrames: Math.ceil(MONTAGE_DURATION * 120),
    percent: 0,
    resolutionLabel: '3840 × 2160 (4K Ultra HD)',
    codecLabel: 'MP4 · 4K Live Shader + 48kHz AAC',
    message: '',
  }));

  // Auto-detect ready cached render on dialog open or resolution/fps switch
  useEffect(() => {
    if (!exportOpen || isExportingRef.current) return;
    let cancelled = false;
    fetch('/api/export/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolution: exportRes, fps: exportFps }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((job) => {
        if (!cancelled && job && job.status === 'done') {
          const totalFrames = Math.ceil(MONTAGE_DURATION * exportFps);
          setExportProgress({
            status: 'done',
            currentFrame: totalFrames,
            totalFrames,
            percent: 100,
            resolutionLabel:
              exportRes === '4k'
                ? '3840 × 2160 (4K Ultra HD)'
                : exportRes === '1440p'
                ? '2560 × 1440 (2K QHD)'
                : '1920 × 1080 (Full HD)',
            codecLabel: job.codecLabel,
            message: job.message,
            downloadUrl: job.downloadUrl,
            streamUrl: job.streamUrl,
            downloadFilename: job.filename,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [exportOpen, exportRes, exportFps]);

  const audioLoadPromiseRef = useRef<Promise<AudioBuffer> | null>(null);
  const lastExportUrlRef = useRef<string | null>(null);

  // Load default soundtrack & compute deterministic beat envelope
  useEffect(() => {
    const audio = new AudioPlaybackController();
    audioRef.current = audio;
    let cancelled = false;

    const loadPromise = audio.loadUrl(AUDIO_TRACK_URL);
    audioLoadPromiseRef.current = loadPromise;
    loadPromise
      .then((buf) => {
        if (cancelled) return;
        envelopeRef.current = analyzeAudioBuffer(buf, DEFAULT_SCENES);
        setAudioLoaded(true);
      })
      .catch(() => {
        // Fallback rhythmic envelope remains active
      });

    return () => {
      cancelled = true;
      if (lastExportUrlRef.current) {
        URL.revokeObjectURL(lastExportUrlRef.current);
        lastExportUrlRef.current = null;
      }
      audio.dispose();
    };
  }, []);

  // Initialize LivingSceneEngine & paced render loop
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    let engine: LivingSceneEngine;
    try {
      engine = new LivingSceneEngine(mount, () => {
        if (!isExportingRef.current) {
          const beat = sampleBeatFrame(currentTimeRef.current, envelopeRef.current, DEFAULT_SCENES);
          engine.renderFrame(beat, lockedSceneRef.current);
        }
      });
      engineRef.current = engine;
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL initialization failed.');
      return;
    }

    const canvas = engine.getCanvas();
    const onLost = (e: Event) => {
      e.preventDefault();
      setWebglError('Graphics context paused. Reload to restore 4K viewport.');
    };
    const onRestored = () => {
      setWebglError(null);
      engine.resizeToViewport();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    const onResize = () => engine.resizeToViewport();
    window.addEventListener('resize', onResize);

    let frameId = 0;
    let uiSyncAccumulator = 0;
    let destroyed = false;

    const afterDraw = (cb: () => void) => {
      const gl = engine.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (destroyed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = (now?: number) => {
      if (destroyed) return;
      const ts = now ?? performance.now();
      const dt = lastRafTsRef.current !== null ? Math.min(0.1, (ts - lastRafTsRef.current) / 1000) : 0.016;
      lastRafTsRef.current = ts;

      if (!isExportingRef.current) {
        if (isPlayingRef.current) {
          const audio = audioRef.current;
          if (audio && audio.isPlaying()) {
            currentTimeRef.current = audio.getCurrentTime();
          } else {
            currentTimeRef.current += dt;
          }

          if (currentTimeRef.current >= MONTAGE_DURATION) {
            currentTimeRef.current = 0;
            if (audio && audio.getBuffer()) {
              void audio.play(0);
            }
          }
        } else {
          // Subtle living water & particle motion even while paused on a calming frame
          const idleBeat = sampleBeatFrame(currentTimeRef.current, envelopeRef.current, DEFAULT_SCENES);
          idleBeat.time = ts * 0.001;
          engine.renderFrame(idleBeat, lockedSceneRef.current);
          if (engine.isSoftwareGl) afterDraw(() => tick());
          else frameId = requestAnimationFrame(tick);
          return;
        }

        const beat = sampleBeatFrame(currentTimeRef.current, envelopeRef.current, DEFAULT_SCENES);
        engine.renderFrame(beat, lockedSceneRef.current);

        uiSyncAccumulator += dt;
        if (uiSyncAccumulator > 0.045) {
          uiSyncAccumulator = 0;
          setCurrentTime(beat.time);
          setActiveSceneIdx(lockedSceneRef.current !== null ? lockedSceneRef.current : beat.sceneIndex);
          setBeatPulseUi(beat.pulse);
        }
      }

      if (engine.isSoftwareGl) {
        afterDraw(() => tick());
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const initialBeat = sampleBeatFrame(currentTimeRef.current, envelopeRef.current, DEFAULT_SCENES);
    engine.renderFrame(initialBeat, lockedSceneRef.current);

    if (engine.isSoftwareGl) {
      afterDraw(() => tick());
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      destroyed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (isPlayingRef.current) {
      if (audio) {
        currentTimeRef.current = audio.pause();
      }
      isPlayingRef.current = false;
      setIsPlaying(false);
    } else {
      if (!hasUserSeekedRef.current || currentTimeRef.current >= MONTAGE_DURATION - 0.1) {
        currentTimeRef.current = 0;
        hasUserSeekedRef.current = true;
      }
      if (audio && audio.getBuffer()) {
        await audio.play(currentTimeRef.current);
      }
      lastRafTsRef.current = performance.now();
      isPlayingRef.current = true;
      setIsPlaying(true);
    }
  }, []);

  const restartFromStart = useCallback(async () => {
    hasUserSeekedRef.current = true;
    lockedSceneRef.current = null;
    setLockedSceneIdx(null);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setActiveSceneIdx(0);
    const audio = audioRef.current;
    if (audio && audio.getBuffer()) {
      await audio.play(0);
    }
    lastRafTsRef.current = performance.now();
    isPlayingRef.current = true;
    setIsPlaying(true);
  }, []);

  const seekTo = useCallback((sec: number) => {
    hasUserSeekedRef.current = true;
    const clamped = Math.max(0, Math.min(sec, MONTAGE_DURATION));
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
    const beat = sampleBeatFrame(clamped, envelopeRef.current, DEFAULT_SCENES);
    setActiveSceneIdx(lockedSceneRef.current !== null ? lockedSceneRef.current : beat.sceneIndex);
    if (audioRef.current) {
      audioRef.current.seek(clamped);
    }
    if (engineRef.current && !isPlayingRef.current) {
      engineRef.current.renderFrame(beat, lockedSceneRef.current);
    }
  }, []);

  const selectChapter = useCallback(
    (idx: number) => {
      const sc = DEFAULT_SCENES[idx];
      if (!sc) return;
      if (lockedSceneRef.current !== null) {
        lockedSceneRef.current = idx;
        setLockedSceneIdx(idx);
      }
      seekTo(idx === 0 ? 2.4 : sc.startTime + 0.1);
    },
    [seekTo]
  );

  const toggleLockScene = useCallback(() => {
    setLockedSceneIdx((prev) => {
      const next = prev === null ? activeSceneIdx : null;
      lockedSceneRef.current = next;
      return next;
    });
  }, [activeSceneIdx]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      audioRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleToggle4kPreview = useCallback(() => {
    setPreview4k((prev) => {
      const next = !prev;
      engineRef.current?.setPreview4kMode(next);
      return next;
    });
  }, []);

  const handleCustomAudioFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file || !audioRef.current) return;
      try {
        const buf = await audioRef.current.loadFile(file);
        envelopeRef.current = analyzeAudioBuffer(buf, DEFAULT_SCENES);
        setAudioLabel(file.name.replace(/\.[^/.]+$/, ''));
        setAudioLoaded(true);
        await restartFromStart();
      } catch {
        // Ignore unsupported audio file
      }
    },
    [restartFromStart]
  );

  const handleCapture4KStill = useCallback(async () => {
    if (!engineRef.current) return;
    isExportingRef.current = true;
    try {
      await export4KStillPng(
        engineRef.current,
        envelopeRef.current,
        DEFAULT_SCENES,
        currentTimeRef.current,
        lockedSceneRef.current
      );
    } finally {
      isExportingRef.current = false;
    }
  }, []);

  const handleStartVideoExport = useCallback(async () => {
    if (isPlayingRef.current) {
      audioRef.current?.pause();
      isPlayingRef.current = false;
      setIsPlaying(false);
    }

    const abort = new AbortController();
    exportAbortRef.current = abort;
    isExportingRef.current = true;

    try {
      if (lastExportUrlRef.current && lastExportUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(lastExportUrlRef.current);
      }
      lastExportUrlRef.current = null;

      await exportServer4KVideo({
        resolution: exportRes,
        fps: exportFps,
        signal: abort.signal,
        onProgress: setExportProgress,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      setExportProgress((prev) => ({
        ...prev,
        status: abort.signal.aborted ? 'cancelled' : 'error',
        message: abort.signal.aborted ? 'Render cancelled.' : msg,
        suggestSafeFallback: !abort.signal.aborted,
      }));
    } finally {
      isExportingRef.current = false;
      exportAbortRef.current = null;
      const engine = engineRef.current;
      if (engine) {
        const beat = sampleBeatFrame(currentTimeRef.current, envelopeRef.current, DEFAULT_SCENES);
        engine.renderFrame(beat, lockedSceneRef.current);
      }
    }
  }, [exportFps, exportRes]);

  const handleStartSafeVideoExport = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;

    if (isPlayingRef.current) {
      audioRef.current?.pause();
      isPlayingRef.current = false;
      setIsPlaying(false);
    }

    const abort = new AbortController();
    exportAbortRef.current = abort;
    isExportingRef.current = true;

    try {
      if (!audioRef.current?.getBuffer() && audioLoadPromiseRef.current) {
        try {
          const buf = await audioLoadPromiseRef.current;
          envelopeRef.current = analyzeAudioBuffer(buf, DEFAULT_SCENES);
          setAudioLoaded(true);
        } catch {
          // Proceed cleanly even if audio failed to load
        }
      }

      if (lastExportUrlRef.current) {
        URL.revokeObjectURL(lastExportUrlRef.current);
        lastExportUrlRef.current = null;
      }

      const result = await exportSafeFallbackVideo({
        engine,
        envelope: envelopeRef.current,
        scenes: DEFAULT_SCENES,
        audioBuffer: audioRef.current?.getBuffer() ?? null,
        resolution: exportRes,
        fps: exportFps >= 60 ? 60 : 30,
        signal: abort.signal,
        onProgress: setExportProgress,
      });
      lastExportUrlRef.current = result.url;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Recording failed.';
      setExportProgress((prev) => ({
        ...prev,
        status: abort.signal.aborted ? 'cancelled' : 'error',
        message: abort.signal.aborted ? 'Recording cancelled.' : msg,
      }));
    } finally {
      isExportingRef.current = false;
      exportAbortRef.current = null;
      const beat = sampleBeatFrame(currentTimeRef.current, envelopeRef.current, DEFAULT_SCENES);
      engine.renderFrame(beat, lockedSceneRef.current);
    }
  }, [exportFps, exportRes]);

  const handleCancelExport = useCallback(() => {
    exportAbortRef.current?.abort();
  }, []);

  // Subtle interactive parallax on mouse drift
  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!engineRef.current) return;
    const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
    const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    engineRef.current.setPointerParallax(-nx, ny);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (exportOpen) return;
      if (e.code === 'Space') {
        e.preventDefault();
        void togglePlay();
      } else if (e.key === 'h' || e.key === 'H') {
        setHudCollapsed((prev) => !prev);
      } else if (e.code === 'ArrowRight') {
        const nextIdx = Math.min(DEFAULT_SCENES.length - 1, activeSceneIdx + 1);
        selectChapter(nextIdx);
      } else if (e.code === 'ArrowLeft') {
        const prevIdx = Math.max(0, activeSceneIdx - 1);
        selectChapter(prevIdx);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSceneIdx, exportOpen, selectChapter, togglePlay]);

  const displayIdx = lockedSceneIdx !== null ? lockedSceneIdx : activeSceneIdx;
  const activeScene = DEFAULT_SCENES[displayIdx] ?? DEFAULT_SCENES[0];

  return (
    <div
      className="relative flex h-[100dvh] w-screen items-center justify-center overflow-hidden bg-[#05060b] select-none"
      onPointerMove={handlePointerMove}
    >
      {/* Dedicated isolated 16:9 Landscape WebGL stage */}
      <div
        ref={canvasMountRef}
        className="relative aspect-video max-h-full w-full max-w-full"
      />

      {webglError && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#07080d] p-8 text-center">
          <p className="font-display text-xl font-semibold text-white">4K Canvas Unavailable</p>
          <p className="mt-2 max-w-md text-sm text-slate-400">{webglError}</p>
        </div>
      )}

      {/* Subtle top & bottom gradient scrims for crisp text legibility */}
      {!hudCollapsed && (
        <>
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-28"
            style={{ background: 'linear-gradient(to bottom, rgba(7,8,13,0.72), rgba(7,8,13,0))' }}
          />
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-36"
            style={{ background: 'linear-gradient(to top, rgba(7,8,13,0.78), rgba(7,8,13,0))' }}
          />
        </>
      )}

      {/* Top Overlay Header — responsive with safe-area insets so Download is always visible on iPhone 12 */}
      <header
        className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start sm:items-center justify-between gap-2 sm:gap-6 px-3 sm:px-6 pb-3 transition-all duration-200 ${
          hudCollapsed ? '-translate-y-4 opacity-0' : 'translate-y-0 opacity-100'
        }`}
        style={{
          paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
          paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
          paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
        }}
      >
        <div className="pointer-events-auto flex min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <span className="font-display text-sm sm:text-lg font-bold tracking-tight text-white truncate">
              CraftHorizon 4K
            </span>
            <span className="hidden sm:inline text-xs text-slate-400 whitespace-nowrap" aria-hidden="true">
              ·
            </span>
            <span className="hidden sm:inline text-xs font-medium text-slate-300 whitespace-nowrap">
              {preview4k ? '3840 × 2160 Live Render' : 'Minecraft 4K Shaders'}
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-slate-300/90">
            <span className="font-medium text-amber-300 whitespace-nowrap shrink-0">
              {activeScene.id === 0 ? 'Prelude' : `Scene 0${activeScene.id}`}
            </span>
            <span aria-hidden="true" className="shrink-0">·</span>
            <span className="font-medium text-white truncate">{activeScene.title}</span>
            <span aria-hidden="true" className="hidden md:inline">
              ·
            </span>
            <span className="hidden italic text-slate-300/80 md:inline truncate max-w-sm">
              “{activeScene.lyricCue}”
            </span>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleCapture4KStill}
            aria-label="Save 4K Image"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 sm:px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-amber-400 whitespace-nowrap"
            style={{ backgroundColor: 'rgba(12, 15, 24, 0.85)' }}
          >
            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">4K Image</span>
          </button>
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 sm:gap-2 rounded-lg bg-amber-400 px-3 sm:px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-white whitespace-nowrap shadow-lg"
          >
            <Download className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">Download</span>
            <span className="hidden sm:inline">Download 4K · 120fps</span>
          </button>
        </div>
      </header>

      {/* Collapsible Bottom Control Dock */}
      <div
        className="pointer-events-none fixed inset-x-0 z-20 flex flex-col items-center px-2.5 sm:px-3"
        style={{
          bottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          paddingLeft: 'max(0.625rem, env(safe-area-inset-left))',
          paddingRight: 'max(0.625rem, env(safe-area-inset-right))',
        }}
      >
        <button
          type="button"
          onClick={() => setHudCollapsed((c) => !c)}
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 rounded-md border border-white/10 px-3 py-1 text-xs font-medium text-slate-300 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-amber-400 whitespace-nowrap"
          style={{ backgroundColor: 'rgba(10, 12, 20, 0.88)' }}
          title="Toggle Zen Mode (H)"
        >
          {hudCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              Show Controls
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              Hide Controls
            </>
          )}
        </button>

        {!hudCollapsed && (
          <div
            className="pointer-events-auto w-full rounded-xl border border-white/10 px-3 sm:px-4 py-2.5 sm:py-3 shadow-2xl"
            style={{
              maxWidth: 'min(960px, 95vw)',
              backgroundColor: 'rgba(10, 12, 20, 0.92)',
            }}
          >
            {/* 10-Chapter Fast Beat-Synced Minecraft Gallery Strip (horizontally scrollable on iPhone) */}
            <div className="flex gap-1 overflow-x-auto pb-0.5 sm:grid sm:grid-cols-10 sm:overflow-visible sm:pb-0" role="tablist" aria-label="Minecraft Scenes">
              {DEFAULT_SCENES.map((sc, idx) => {
                const isActive = idx === displayIdx;
                const span = sc.endTime - sc.startTime;
                const localPct =
                  lockedSceneIdx !== null
                    ? isActive
                      ? 100
                      : 0
                    : currentTime >= sc.endTime
                    ? 100
                    : currentTime <= sc.startTime
                    ? 0
                    : Math.round(((currentTime - sc.startTime) / span) * 100);

                return (
                  <button
                    key={sc.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => selectChapter(idx)}
                    title={`${sc.title} — ${sc.subtitle}`}
                    className={`group relative min-w-[66px] shrink-0 overflow-hidden rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 sm:min-w-0 ${
                      isActive
                        ? 'bg-white/12 text-white'
                        : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08] hover:text-slate-200'
                    }`}
                  >
                    <div
                      className="absolute inset-y-0 left-0 opacity-25 transition-all duration-100"
                      style={{
                        width: `${localPct}%`,
                        backgroundColor: sc.accentHex,
                      }}
                    />
                    <div className="relative flex items-center justify-between gap-1">
                      <span className="font-mono-tabular text-[10px] font-semibold">
                        {sc.id === 0 ? '00' : `0${sc.id}`}
                      </span>
                      <span
                        className="hidden h-1 w-3 rounded-sm sm:block"
                        style={{
                          backgroundColor: isActive ? sc.accentHex : 'rgba(255,255,255,0.18)',
                          transform: isActive ? `scaleX(${1 + beatPulseUi * 0.45})` : undefined,
                        }}
                      />
                    </div>
                    <div className="relative mt-0.5 truncate text-[11px] font-medium">
                      {sc.title.split(' ')[0]}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Timeline Scrubber */}
            <div className="mt-2.5 flex items-center gap-3">
              <span className="font-mono-tabular w-11 text-xs text-slate-300">
                {formatTimecode(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={MONTAGE_DURATION}
                step={0.02}
                value={currentTime}
                onChange={(e) => seekTo(parseFloat(e.target.value))}
                aria-label="Timeline position"
                className="cinema-range flex-1"
                style={{
                  background: `linear-gradient(to right, #f59e0b ${(currentTime / MONTAGE_DURATION) * 100}%, rgba(255,255,255,0.15) ${(currentTime / MONTAGE_DURATION) * 100}%)`,
                  height: '4px',
                  borderRadius: '9999px',
                }}
              />
              <span className="font-mono-tabular w-11 text-right text-xs text-slate-400">
                {formatTimecode(MONTAGE_DURATION)}
              </span>
            </div>

            {/* Transport & Studio Options */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void togglePlay()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-amber-400 whitespace-nowrap"
                >
                  {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {isPlaying ? 'Pause' : 'Play Beat Sync'}
                </button>
                <button
                  type="button"
                  onClick={() => void restartFromStart()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restart
                </button>
                <button
                  type="button"
                  onClick={handleToggleMute}
                  className="rounded-lg border border-white/10 p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
                  aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                >
                  {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleLockScene}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    lockedSceneIdx !== null
                      ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                      : 'border-white/10 text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                  title="Hold on the current calming scene instead of switching"
                >
                  <Repeat className="h-3.5 w-3.5" />
                  {lockedSceneIdx !== null ? 'Looping Scene' : 'Full Montage'}
                </button>

                <button
                  type="button"
                  onClick={handleToggle4kPreview}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    preview4k
                      ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                      : 'border-white/10 text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                  title="Render live canvas at 3840 × 2160"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  {preview4k ? '4K Live On' : '4K Live'}
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleCustomAudioFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white whitespace-nowrap"
                >
                  <Music className="h-3.5 w-3.5" />
                  <span className="max-w-28 truncate">{audioLoaded ? audioLabel : 'Load Audio'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Center Play CTA when paused on initial load */}
      {!isPlaying && !hudCollapsed && !exportOpen && (
        <button
          type="button"
          onClick={() => void togglePlay()}
          className="group fixed left-1/2 top-1/2 z-10 flex max-w-[90vw] -translate-x-1/2 -translate-y-1/2 items-center gap-2.5 sm:gap-3 rounded-xl border border-white/20 px-4 sm:px-5 py-2.5 sm:py-3 text-sm font-semibold text-white shadow-2xl transition-transform duration-200 hover:scale-105 focus-visible:outline-2 focus-visible:outline-amber-400"
          style={{ backgroundColor: 'rgba(10, 12, 20, 0.86)' }}
        >
          <span className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg bg-amber-400 text-slate-950">
            <Play className="h-4 w-4 fill-current" />
          </span>
          <span className="flex flex-col text-left">
            <span className="font-display text-sm sm:text-base leading-tight whitespace-nowrap">Play 4K Minecraft Montage</span>
            <span className="text-[11px] sm:text-xs font-normal text-slate-300 whitespace-nowrap">
              9 Fast Beat-Synced Cuts · 120 fps Ready
            </span>
          </span>
          <Sparkles className="ml-1 hidden sm:block h-4 w-4 text-amber-300 opacity-80" />
        </button>
      )}

      <ExportModal
        open={exportOpen}
        resolution={exportRes}
        fps={exportFps}
        progress={exportProgress}
        onResolutionChange={setExportRes}
        onFpsChange={setExportFps}
        onStartExport={() => void handleStartVideoExport()}
        onStartSafeExport={() => void handleStartSafeVideoExport()}
        onCancelExport={handleCancelExport}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}
