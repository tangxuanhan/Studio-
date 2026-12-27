export type TransitionStyle = 'dolly-in' | 'slide-left' | 'slide-right' | 'slide-up';

export interface SceneSpec {
  id: number;
  title: string;
  subtitle: string;
  lyricCue: string;
  startTime: number;
  endTime: number;
  accentHex: string;
  imagePath: string;
  waterLine: number; // Normalized UV Y (0=bottom, 1=top) for animated water ripples & glints
  waterBounds?: [number, number, number, number]; // [xMin, xMax, yMin, yMax] strict water region
  waterEllipse?: boolean; // Use feathered oval mask for rounded ponds/lakes
  waterfallRect?: [number, number, number, number]; // [xMin, xMax, yMin, yMax] for animated falling cascade streaks
  sunCenter: [number, number]; // Normalized UV [x, y] of primary sunlight / skylight source
  sunColorHex: string;
  mistColorHex: string;
  mistHeight: number;
  mistStrength: number; // Gentle drifting valley mist intensity
  rayAngle: number; // Diagonal sunbeam angle (radians)
  rayStrength: number;
  sunGlowStrength: number;
  focusCenter: [number, number];
  panVector: [number, number]; // Gentle steady camera drift [dx, dy]
  zoomRange: [number, number]; // Gentle steady camera dolly [startScale, endScale]
  birdCount: number; // Subtle distant horizon bird silhouettes in open valleys
  transitionStyle: TransitionStyle;
}

export interface BeatFrame {
  time: number;
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  pulse: number;
  beatPhase: number;
  cutFlash: number;
  timeToNextCut: number;
  sceneIndex: number;
  sceneLocalTime: number;
  sceneProgress: number;
}

export type ExportResolution = '4k' | '1440p' | '1080p';
export type ExportFrameRate = 30 | 60 | 120;

export interface ExportProgress {
  status: 'idle' | 'preparing' | 'rendering' | 'muxing' | 'done' | 'error' | 'cancelled';
  currentFrame: number;
  totalFrames: number;
  percent: number;
  resolutionLabel: string;
  codecLabel: string;
  message: string;
  downloadUrl?: string;
  streamUrl?: string;
  downloadFilename?: string;
  downloadBlob?: Blob;
  downloadMimeType?: string;
  suggestSafeFallback?: boolean;
}

export const MONTAGE_DURATION = 28.8;

// 9 serene 4K Minecraft shader vistas with instant reference-matched velocity cuts (zero white flash)
export const DEFAULT_SCENES: SceneSpec[] = [
  {
    id: 0,
    title: 'Rotate Intro',
    subtitle: '3D Minecraft Rotate Your Phone buildup before the 4.97s drop',
    lyricCue: 'With you, and I’m sad…',
    startTime: 0.0,
    endTime: 4.967,
    accentHex: '#fbbf24',
    imagePath: '/src/assets/images/mc_calm_sunrise_valley_1798336261638.jpg',
    waterLine: 0.25,
    waterBounds: [0.68, 0.99, 0.0, 0.25],
    sunCenter: [0.59, 0.72],
    sunColorHex: '#fde68a',
    mistColorHex: '#fef3c7',
    mistHeight: 0.52,
    mistStrength: 0.26,
    rayAngle: -0.45,
    rayStrength: 0.14,
    sunGlowStrength: 0.16,
    focusCenter: [0.5, 0.5],
    panVector: [0.009, 0.0],
    zoomRange: [1.015, 1.055],
    birdCount: 4,
    transitionStyle: 'dolly-in',
  },
  {
    id: 1,
    title: 'Sunrise Cliff Valley',
    subtitle: 'Golden morning sunbeams over misty pine valley',
    lyricCue: '’Cause when it all falls down…',
    startTime: 4.967,
    endTime: 6.367,
    accentHex: '#fbbf24',
    imagePath: '/src/assets/images/mc_calm_sunrise_valley_1798336261638.jpg',
    waterLine: 0.25,
    waterBounds: [0.68, 0.99, 0.0, 0.25],
    sunCenter: [0.59, 0.72],
    sunColorHex: '#fde68a',
    mistColorHex: '#fef3c7',
    mistHeight: 0.52,
    mistStrength: 0.28,
    rayAngle: -0.42,
    rayStrength: 0.17,
    sunGlowStrength: 0.18,
    focusCenter: [0.5, 0.5],
    panVector: [0.011, 0.002],
    zoomRange: [1.015, 1.06],
    birdCount: 4,
    transitionStyle: 'dolly-in',
  },
  {
    id: 2,
    title: 'Emerald Lush Cavern',
    subtitle: 'Sunlit skylight shafts & terraced cave waterfall',
    lyricCue: '…then whatever',
    startTime: 6.367,
    endTime: 9.167,
    accentHex: '#34d399',
    imagePath: '/src/assets/images/mc_epic_lush_waterfall_oasis_1798335426247.jpg',
    waterLine: 0.25,
    waterBounds: [0.16, 0.77, -0.08, 0.25],
    waterEllipse: true,
    waterfallRect: [0.33, 0.59, 0.19, 0.74],
    sunCenter: [0.63, 0.8],
    sunColorHex: '#6ee7b7',
    mistColorHex: '#a7f3d0',
    mistHeight: 0.36,
    mistStrength: 0.18,
    rayAngle: -0.35,
    rayStrength: 0.18,
    sunGlowStrength: 0.14,
    focusCenter: [0.5, 0.5],
    panVector: [0.012, -0.003],
    zoomRange: [1.015, 1.06],
    birdCount: 0,
    transitionStyle: 'slide-right',
  },
  {
    id: 3,
    title: 'Cloudy Spruce Peaks',
    subtitle: 'Snow-dusted pine ridges above sunlit clouds',
    lyricCue: 'When it don’t work out…',
    startTime: 9.167,
    endTime: 12.067,
    accentHex: '#93c5fd',
    imagePath: '/src/assets/images/mc_calm_cloud_spruce_peaks_1798336262049.jpg',
    waterLine: 0.0,
    sunCenter: [0.88, 0.78],
    sunColorHex: '#fef08a',
    mistColorHex: '#f1f5f9',
    mistHeight: 0.44,
    mistStrength: 0.3,
    rayAngle: -0.45,
    rayStrength: 0.12,
    sunGlowStrength: 0.14,
    focusCenter: [0.5, 0.5],
    panVector: [-0.012, 0.002],
    zoomRange: [1.015, 1.06],
    birdCount: 3,
    transitionStyle: 'slide-left',
  },
  {
    id: 4,
    title: 'Lavender Snow Ridge',
    subtitle: 'Dreamy alpine horizon above calm clouds',
    lyricCue: '…for the better',
    startTime: 12.067,
    endTime: 15.0,
    accentHex: '#c4b5fd',
    imagePath: '/src/assets/images/mc_calm_lavender_ridge_1798336262186.jpg',
    waterLine: 0.0,
    sunCenter: [0.41, 0.6],
    sunColorHex: '#fed7aa',
    mistColorHex: '#e2e8f0',
    mistHeight: 0.42,
    mistStrength: 0.2,
    rayAngle: 0.18,
    rayStrength: 0.08,
    sunGlowStrength: 0.13,
    focusCenter: [0.5, 0.5],
    panVector: [0.012, 0.002],
    zoomRange: [1.015, 1.06],
    birdCount: 3,
    transitionStyle: 'slide-up',
  },
  {
    id: 5,
    title: 'Cherry Pagoda Pond',
    subtitle: 'Serene sakura shrine & mirror reflection at dawn',
    lyricCue: 'If it just ain’t right…',
    startTime: 15.0,
    endTime: 17.8,
    accentHex: '#fb7185',
    imagePath: '/src/assets/images/mc_epic_cherry_pagoda_lake_1798335424635.jpg',
    waterLine: 0.34,
    waterBounds: [0.02, 0.88, 0.0, 0.33],
    sunCenter: [0.92, 0.72],
    sunColorHex: '#fde68a',
    mistColorHex: '#fbcfe8',
    mistHeight: 0.48,
    mistStrength: 0.2,
    rayAngle: -0.62,
    rayStrength: 0.14,
    sunGlowStrength: 0.16,
    focusCenter: [0.5, 0.5],
    panVector: [-0.011, 0.002],
    zoomRange: [1.015, 1.06],
    birdCount: 4,
    transitionStyle: 'slide-right',
  },
  {
    id: 6,
    title: 'Lavender Fjord Lake',
    subtitle: 'Pastel twilight pine shores & mirror water calm',
    lyricCue: '…and it’s time to say goodbye',
    startTime: 17.8,
    endTime: 20.767,
    accentHex: '#f0abfc',
    imagePath: '/src/assets/images/mc_calm_lavender_fjord_lake_1798336263234.jpg',
    waterLine: 0.47,
    waterBounds: [0.02, 0.98, 0.11, 0.465],
    waterEllipse: true,
    sunCenter: [0.52, 0.72],
    sunColorHex: '#fbcfe8',
    mistColorHex: '#e9d5ff',
    mistHeight: 0.52,
    mistStrength: 0.18,
    rayAngle: 0.12,
    rayStrength: 0.09,
    sunGlowStrength: 0.13,
    focusCenter: [0.5, 0.5],
    panVector: [0.011, 0.002],
    zoomRange: [1.015, 1.06],
    birdCount: 4,
    transitionStyle: 'dolly-in',
  },
  {
    id: 7,
    title: 'Golden Canopy Cliff',
    subtitle: 'Amber sunset rays across rolling forest hills',
    lyricCue: 'When it all falls down…',
    startTime: 20.767,
    endTime: 23.567,
    accentHex: '#fb923c',
    imagePath: '/src/assets/images/mc_calm_golden_canopy_cliff_1798336263983.jpg',
    waterLine: 0.36,
    waterBounds: [0.51, 0.72, 0.14, 0.36],
    sunCenter: [0.9, 0.72],
    sunColorHex: '#fdba74',
    mistColorHex: '#fed7aa',
    mistHeight: 0.46,
    mistStrength: 0.24,
    rayAngle: -0.58,
    rayStrength: 0.17,
    sunGlowStrength: 0.18,
    focusCenter: [0.5, 0.5],
    panVector: [-0.012, 0.002],
    zoomRange: [1.015, 1.06],
    birdCount: 5,
    transitionStyle: 'slide-left',
  },
  {
    id: 8,
    title: 'Twilight Lantern Pier',
    subtitle: 'Warm oak boardwalk facing the sunset horizon',
    lyricCue: 'When it all falls down…',
    startTime: 23.567,
    endTime: 26.333,
    accentHex: '#f472b6',
    imagePath: '/src/assets/images/mc_twilight_lantern_pier_1798334796779.jpg',
    waterLine: 0.48,
    waterBounds: [0.56, 1.0, 0.08, 0.48],
    sunCenter: [0.52, 0.56],
    sunColorHex: '#fda4af',
    mistColorHex: '#d8b4fe',
    mistHeight: 0.48,
    mistStrength: 0.18,
    rayAngle: 0.35,
    rayStrength: 0.12,
    sunGlowStrength: 0.15,
    focusCenter: [0.5, 0.5],
    panVector: [0.011, 0.002],
    zoomRange: [1.015, 1.06],
    birdCount: 5,
    transitionStyle: 'slide-right',
  },
  {
    id: 9,
    title: 'Alpine Moonlit Pond',
    subtitle: 'Crescent moon & twilight mountain lake finale',
    lyricCue: '…I’ll be fine',
    startTime: 26.333,
    endTime: MONTAGE_DURATION,
    accentHex: '#c084fc',
    imagePath: '/src/assets/images/mc_calm_twilight_alpine_finale_1798336631262.jpg',
    waterLine: 0.45,
    waterBounds: [0.22, 0.82, 0.12, 0.43],
    waterEllipse: true,
    sunCenter: [0.24, 0.56],
    sunColorHex: '#fed7aa',
    mistColorHex: '#e9d5ff',
    mistHeight: 0.52,
    mistStrength: 0.2,
    rayAngle: 0.38,
    rayStrength: 0.13,
    sunGlowStrength: 0.16,
    focusCenter: [0.5, 0.5],
    panVector: [-0.01, 0.002],
    zoomRange: [1.015, 1.065],
    birdCount: 3,
    transitionStyle: 'dolly-in',
  },
];
