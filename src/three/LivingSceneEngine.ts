import * as THREE from 'three';
import { BeatFrame, DEFAULT_SCENES, MONTAGE_DURATION, SceneSpec } from '../types/montage';
import { MinecraftRotateIntro } from './minecraftIntro';

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function easeInOutSine(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * c) - 1) / 2;
}

function createFallbackTexture(): THREE.DataTexture {
  const data = new Uint8Array([10, 12, 20, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

interface BirdRig {
  root: THREE.Group;
  leftWing: THREE.Group;
  rightWing: THREE.Group;
  material: THREE.MeshBasicMaterial;
  baseX: number;
  baseY: number;
  z: number;
  speed: number;
  phase: number;
  flapSpeed: number;
  direction: number;
}

const MAX_BIRDS = 5;

export class LivingSceneEngine {
  readonly isSoftwareGl: boolean;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.OrthographicCamera;

  private intro: MinecraftRotateIntro;
  private birdScene = new THREE.Scene();
  private birdCamera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 40);
  private birds: BirdRig[] = [];

  private mountEl: HTMLElement;
  private quadMesh: THREE.Mesh;
  private shaderMat: THREE.ShaderMaterial;
  private introPortalTarget: THREE.WebGLRenderTarget;
  private textures = new Map<string, THREE.Texture>();
  private fallbackTex: THREE.DataTexture;

  private pointerOffset = new THREE.Vector2(0, 0);
  private targetPointer = new THREE.Vector2(0, 0);

  private preview4kMode = false;
  private exportActive = false;
  private disposed = false;

  constructor(mountEl: HTMLElement, onTexturesReady?: () => void) {
    this.mountEl = mountEl;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.autoClear = false;
    mountEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
    this.camera.position.z = 5;

    this.birdCamera.position.set(0, 0, 6);
    this.intro = new MinecraftRotateIntro();
    const portalSize = this.getDefaultPortalSize();
    this.introPortalTarget = new THREE.WebGLRenderTarget(portalSize.w, portalSize.h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    });
    this.introPortalTarget.texture.colorSpace = THREE.NoColorSpace;

    this.fallbackTex = createFallbackTexture();
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const loader = new THREE.TextureLoader();
    const uniquePaths = Array.from(new Set(DEFAULT_SCENES.map((s) => s.imagePath)));
    let loadedCount = 0;

    uniquePaths.forEach((path) => {
      loader.load(
        path,
        (tex) => {
          if (this.disposed) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.anisotropy = Math.min(8, maxAniso);
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.needsUpdate = true;
          this.textures.set(path, tex);
          loadedCount++;
          if (loadedCount === uniquePaths.length && onTexturesReady) {
            onTexturesReady();
          }
        },
        undefined,
        () => {
          loadedCount++;
          if (loadedCount === uniquePaths.length && onTexturesReady) {
            onTexturesReady();
          }
        }
      );
    });

    // Living 4K Shader Engine:
    // - Unique 3D Minecraft Rotate-Your-Phone intro (0.00s -> 4.967s)
    // - Instant velocity-ease cuts on beat drops (ZERO white flash screen)
    // - Animated shader water ripples + underwater caustics + sunlight glints
    // - Fine leaf-tip breeze shimmer + dappled forest sunlight (trunks/cliffs stay rigid)
    // - Animated waterfall streaks, lantern candle flicker, sunbeams & valley mist
    // - Distant flying voxel bird silhouettes (NO particles, NO extra boxy clouds)
    this.shaderMat = new THREE.ShaderMaterial({
      uniforms: {
        tCurrent: { value: this.fallbackTex },
        uTime: { value: 0.0 },
        uWaterLine: { value: 0.3 },
        uWaterBounds: { value: new THREE.Vector4(0, 1, 0, 0.3) },
        uWaterEllipse: { value: 0.0 },
        uWaterfallRect: { value: new THREE.Vector4(0, 0, 0, 0) },
        uRayAngle: { value: -0.45 },
        uRayStrength: { value: 0.14 },
        uSunGlowStrength: { value: 0.16 },
        uZoom: { value: 1.02 },
        uPan: { value: new THREE.Vector2(0, 0) },
        uFocus: { value: new THREE.Vector2(0.5, 0.5) },
        uWhipVec: { value: new THREE.Vector2(0, 0) },
        uSunCenter: { value: new THREE.Vector2(0.5, 0.72) },
        uSunColor: { value: new THREE.Color('#fde68a') },
        uMistColor: { value: new THREE.Color('#fef3c7') },
        uMistHeight: { value: 0.48 },
        uMistStrength: { value: 0.24 },
        uDarkness: { value: 0.0 },
        uResolution: { value: new THREE.Vector2(1920, 1080) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tCurrent;
        uniform float uTime;
        uniform float uWaterLine;
        uniform vec4 uWaterBounds;
        uniform float uWaterEllipse;
        uniform vec4 uWaterfallRect;
        uniform float uRayAngle;
        uniform float uRayStrength;
        uniform float uSunGlowStrength;
        uniform float uZoom;
        uniform vec2 uPan;
        uniform vec2 uFocus;
        uniform vec2 uWhipVec;
        uniform vec2 uSunCenter;
        uniform vec3 uSunColor;
        uniform vec3 uMistColor;
        uniform float uMistHeight;
        uniform float uMistStrength;
        uniform float uDarkness;
        uniform vec2 uResolution;
        varying vec2 vUv;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise2(p);
            p *= 2.02;
            a *= 0.5;
          }
          return v;
        }

        float rectMask(vec2 uv, vec4 r, float feather) {
          if (r.y <= r.x || r.w <= r.z) return 0.0;
          float mx = smoothstep(r.x, r.x + feather, uv.x) * (1.0 - smoothstep(r.y - feather, r.y, uv.x));
          float my = smoothstep(r.z, r.z + feather, uv.y) * (1.0 - smoothstep(r.w - feather, r.w, uv.y));
          return mx * my;
        }

        float ellipseMask(vec2 uv, vec4 r) {
          if (r.y <= r.x || r.w <= r.z) return 0.0;
          vec2 center = vec2((r.x + r.y) * 0.5, (r.z + r.w) * 0.5);
          vec2 halfSize = max(vec2(0.01), vec2((r.y - r.x) * 0.5, (r.w - r.z) * 0.5));
          float d = length((uv - center) / halfSize);
          return smoothstep(1.06, 0.72, d);
        }

        float isWaterColor(vec3 c) {
          float luma = dot(c, vec3(0.299, 0.587, 0.114));
          // True blue / indigo / twilight water (strictly above neutral gray stone)
          float blueWater = smoothstep(0.032, 0.095, c.b - c.r)
                          * smoothstep(-0.02, 0.045, c.b - c.g * 0.94);
          // Clear cyan / emerald cavern pool water
          float aquaWater = smoothstep(0.065, 0.15, c.b - c.r)
                          * smoothstep(0.02, 0.1, c.g - c.r);
          // Pastel lavender / rose / warm peach sky reflection on smooth lakes (never brown wood/dirt)
          float roseReflect = smoothstep(0.42, 0.68, c.r)
                            * smoothstep(0.36, 0.64, c.b)
                            * smoothstep(0.34, 0.62, c.g)
                            * (1.0 - smoothstep(0.18, 0.34, c.r - c.b));
          // Deep pine-shadowed mirror reflection water inside strict lake masks
          float darkMirror = (1.0 - smoothstep(0.14, 0.28, luma))
                           * smoothstep(-0.005, 0.035, c.b - c.r)
                           * smoothstep(-0.005, 0.03, c.b - c.g);

          // Strictly reject green grass/moss/reeds/lily pads, warm oak planks/dirt, neutral gray cobble, and bright white snow
          float notGreen = 1.0 - smoothstep(0.008, 0.045, c.g - c.b);
          float notWoodOrDirt = 1.0 - smoothstep(0.045, 0.12, c.r - c.b) * (1.0 - smoothstep(0.42, 0.6, c.b));
          float chroma = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
          float notGrayOrSnow = max(smoothstep(0.035, 0.10, chroma), darkMirror * 0.85)
                              * (1.0 - smoothstep(0.84, 0.96, luma));

          return clamp(max(max(max(blueWater, aquaWater), roseReflect * 0.9), darkMirror * 0.72), 0.0, 1.0)
               * notGreen * notWoodOrDirt * notGrayOrSnow;
        }

        void main() {
          // 1. Clean 2.5D Depth Perspective + Reference Velocity Entry Motion
          float safeZoom = max(uZoom, 1.055 + length(uPan) * 1.15);
          float horizonWeight = exp(-pow((vUv.y - 0.54) / 0.25, 2.0));
          float depthScale = mix(1.14, 0.72, horizonWeight);
          vec2 uv = clamp((vUv - 0.5) / safeZoom + uFocus + uPan * depthScale, 0.002, 0.998);
          vec3 col = texture2D(tCurrent, uv).rgb;

          // Subtle directional optical velocity streak on whip-slide entry
          float whipMag = length(uWhipVec);
          if (whipMag > 0.0008) {
            vec3 blurAcc = col * 0.44;
            blurAcc += texture2D(tCurrent, clamp(uv - uWhipVec * 0.45, 0.002, 0.998)).rgb * 0.28;
            blurAcc += texture2D(tCurrent, clamp(uv + uWhipVec * 0.45, 0.002, 0.998)).rgb * 0.28;
            col = mix(col, blurAcc, smoothstep(0.0008, 0.009, whipMag) * 0.65);
          }

          // 2. Clean, Strict Water-Only Animation (zero ground/stone/wood/snow bleed)
          if (uWaterLine > 0.01 && uv.y < uWaterLine) {
            float regionMask = uWaterEllipse > 0.5
              ? ellipseMask(uv, uWaterBounds)
              : rectMask(uv, uWaterBounds, 0.045);

            if (regionMask > 0.01) {
              float waterPos = clamp((uWaterBounds.w - uv.y) / max(0.08, uWaterBounds.w - uWaterBounds.z), 0.0, 1.0);
              float waterTone = isWaterColor(col);
              // Gentle edge feather near the top shoreline
              float topEdge = smoothstep(uWaterBounds.w, uWaterBounds.w - 0.045, uv.y);
              float surfaceMask = regionMask * topEdge * waterTone;

              if (surfaceMask > 0.02) {
                // Smooth perspective-scaled wave coordinates
                float perspY = pow(waterPos, 0.68) * 12.5;
                float perspX = (uv.x - 0.5) * mix(14.0, 6.0, waterPos);

                vec2 wCoordA = vec2(perspX * 0.9 - uTime * 0.36, perspY * 1.4 - uTime * 0.66);
                vec2 wCoordB = vec2(perspX * 1.25 + uTime * 0.3, perspY * 1.95 + uTime * 0.44);
                float nA = fbm(wCoordA * 1.2);
                float nB = noise2(wCoordB * 1.7);
                float bandWave = sin(perspY * 6.4 - uTime * 1.95 + nA * 2.8) * 0.55
                               + cos(perspX * 3.2 + perspY * 3.8 + uTime * 1.45 - nB * 2.1) * 0.45;

                // Subtle, silky amplitude that stays strictly inside the water body
                float ampScale = mix(0.4, 1.0, waterPos) * surfaceMask;
                vec2 rippleUv = clamp(
                  uv + vec2(
                    (bandWave * 0.0023 + (nA - 0.5) * 0.0018) * ampScale,
                    ((nB - 0.5) * 0.001 + sin(perspY * 8.2 - uTime * 2.1 + perspX * 1.9) * 0.00055) * ampScale
                  ),
                  0.002,
                  0.998
                );
                vec3 rippledCol = texture2D(tCurrent, rippleUv).rgb;
                // Only blend sample if destination pixel is also water — never drag bank/wood pixels in!
                float sampleIsWater = isWaterColor(rippledCol);
                col = mix(col, rippledCol, 0.92 * surfaceMask * sampleIsWater);

                // Smooth analytic wave-normal sheen catching the sun / twilight glow
                float dx = cos(perspX * 3.2 + perspY * 3.8 + uTime * 1.45 - nB * 2.1) * 0.5 + (nA - nB);
                float dy = cos(perspY * 6.4 - uTime * 1.95 + nA * 2.8);
                vec2 sunDir = normalize(vec2(uSunCenter.x - uv.x, max(0.18, uSunCenter.y - uv.y)));
                vec2 grad = vec2(dx * 0.7, dy);
                vec2 gradN = grad / max(1e-4, length(grad));
                float glint = smoothstep(0.36, 0.94, dot(gradN, sunDir));
                float ridge = pow(max(0.0, bandWave * 0.5 + 0.5), 4.0);
                float horizBoost = smoothstep(0.4, 0.0, abs(uv.x - uSunCenter.x));
                col += mix(uSunColor, vec3(0.86, 0.96, 1.0), 0.35)
                     * (ridge * 0.1 + glint * ridge * (0.14 + 0.16 * horizBoost))
                     * surfaceMask;

                // Soft drifting underwater aqua caustics strictly in clear blue/teal water
                float cA = fbm(vec2(perspX * 1.5 + uTime * 0.28, perspY * 1.8 - uTime * 0.4));
                float cB = fbm(vec2(perspX * 1.7 - uTime * 0.24, perspY * 1.6 + uTime * 0.34));
                float causticWeb = pow(max(0.0, 1.0 - abs(cA - cB) * 3.2), 3.4);
                float clarityMask = smoothstep(0.03, 0.16, col.b - col.r);
                col += mix(vec3(0.45, 0.94, 1.0), uSunColor, 0.25) * causticWeb * surfaceMask * (0.04 + 0.14 * clarityMask);

                // Subtle ripple trough shading for calm natural depth
                float trough = pow(max(0.0, 0.5 - bandWave * 0.5), 2.8);
                col *= 1.0 - trough * surfaceMask * 0.06;
              }
            }
          }

          // 3. Smooth Lively Cave Waterfall Cascade & Rolling Base Splash Foam
          float wfBox = rectMask(uv, uWaterfallRect, 0.022);
          if (wfBox > 0.01) {
            float isAqua = smoothstep(0.008, 0.085, col.b - col.r * 0.82) * smoothstep(0.14, 0.4, col.b);
            float wfMask = wfBox * isAqua;
            if (wfMask > 0.02) {
              float scrollA = fract(uv.y * 4.4 + uTime * 0.85);
              float scrollB = fract(uv.y * 7.2 + uTime * 1.28 + 0.35);
              float wfNoise = fbm(vec2(uv.x * 22.0, uv.y * 9.0 + uTime * 2.1));
              float streak = smoothstep(0.38, 0.92, sin(uv.x * 130.0 + sin(uv.y * 26.0 + uTime * 1.5) * 1.3))
                           * (0.48 + 0.52 * sin((scrollA + scrollB) * 6.2831));
              col += vec3(0.55, 0.94, 1.0) * (streak * 0.26 + wfNoise * 0.12) * wfMask;

              float splashBand = exp(-pow((uv.y - uWaterfallRect.z) / 0.048, 2.0));
              float foam = fbm(vec2(uv.x * 38.0 + sin(uTime * 1.4), uTime * 2.6));
              col += vec3(0.82, 0.98, 1.0) * splashBand * smoothstep(0.28, 0.78, foam) * wfBox * 0.34;
            }
          }

          // 4. Clean Sub-Pixel Foliage Breeze Shimmer & Dappled Forest Sunlight
          // Reject bright lavender/pink/cream sky & clouds so only real leaves shimmer
          float notSkyCloud = 1.0 - smoothstep(0.42, 0.66, col.b);
          float isLeaf = clamp(
            smoothstep(0.045, 0.14, col.g - max(col.r, col.b) * 0.92) +
            smoothstep(0.06, 0.18, col.r - col.g) * smoothstep(0.48, 0.74, col.r) * notSkyCloud * 0.75,
            0.0,
            1.0
          );
          if (isLeaf > 0.03 && (uWaterLine <= 0.01 || uv.y > uWaterLine * 0.96)) {
            float tipRustle = sin(uv.x * 76.0 + uv.y * 62.0 - uTime * 2.3);
            vec2 leafUv = clamp(uv + vec2(tipRustle * 0.0004, tipRustle * 0.0002) * isLeaf, 0.002, 0.998);
            col = mix(col, texture2D(tCurrent, leafUv).rgb, 0.7 * isLeaf);

            float dapple = sin(uv.x * 17.0 - uTime * 1.25 + uv.y * 9.5) * cos(uv.y * 22.0 + uTime * 0.9);
            col += uSunColor * isLeaf * max(0.0, dapple) * 0.055;
          }

          // 5. Warm Lantern & Shrine Window Candle Flicker
          float warmMask = smoothstep(0.7, 0.92, col.r)
                         * smoothstep(0.3, 0.58, col.g)
                         * (1.0 - smoothstep(0.38, 0.68, col.b));
          float warmBreath = 0.5 + 0.5 * sin(uTime * 3.8 + uv.x * 20.0);
          col += vec3(1.0, 0.68, 0.24) * warmMask * (0.045 + warmBreath * 0.065);

          // 6. Breathing Solar Corona & Sweeping Volumetric Sunbeams
          vec2 sunDelta = uv - uSunCenter;
          float sunDist = length(sunDelta);
          float sunBreath = 0.86 + 0.14 * sin(uTime * 1.25);
          float sunCorona = exp(-sunDist * 4.2) * uSunGlowStrength * sunBreath;
          col += uSunColor * sunCorona;

          float c = cos(uRayAngle);
          float s = sin(uRayAngle);
          vec2 rotRay = vec2(sunDelta.x * c - sunDelta.y * s, sunDelta.x * s + sunDelta.y * c);
          float rayA = 0.5 + 0.5 * sin(rotRay.x * 19.0 - uTime * 0.44);
          float rayB = 0.5 + 0.5 * cos(rotRay.x * 29.0 + uTime * 0.28);
          float raySmooth = pow(rayA * 0.65 + rayB * 0.35, 2.3)
                          * exp(-sunDist * 1.8)
                          * smoothstep(-0.32, 0.25, -rotRay.y);
          col += uSunColor * raySmooth * uRayStrength;

          // 7. Gentle Drifting Valley Mist
          if (uMistStrength > 0.01) {
            float mistNoise = fbm(vec2(vUv.x * 3.4 - uTime * 0.052, vUv.y * 4.2 + uTime * 0.01));
            float mistBand = exp(-pow((vUv.y - uMistHeight) / 0.16, 2.0));
            col = mix(col, mix(col, uMistColor, 0.45) + uMistColor * 0.12, mistNoise * mistBand * uMistStrength);
          }

          // 8. Soft edge vignette & outro fade
          float vig = smoothstep(1.12, 0.44, length(vUv - 0.5) * 1.16);
          col *= mix(0.93, 1.0, vig);
          col *= (1.0 - clamp(uDarkness, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMesh = new THREE.Mesh(quadGeo, this.shaderMat);
    this.scene.add(this.quadMesh);

    this.buildDistantBirds();
    this.resizeToViewport();
  }

  private buildDistantBirds(): void {
    const bodyGeo = new THREE.BoxGeometry(0.048, 0.014, 0.018);
    const wingGeo = new THREE.BoxGeometry(0.062, 0.008, 0.022);

    for (let i = 0; i < MAX_BIRDS; i++) {
      const root = new THREE.Group();
      const leftWing = new THREE.Group();
      const rightWing = new THREE.Group();

      const material = new THREE.MeshBasicMaterial({
        color: '#1e293b',
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      });

      const body = new THREE.Mesh(bodyGeo, material);
      const lMesh = new THREE.Mesh(wingGeo, material);
      lMesh.position.x = -0.031;
      leftWing.position.x = -0.015;
      leftWing.add(lMesh);

      const rMesh = new THREE.Mesh(wingGeo, material);
      rMesh.position.x = 0.031;
      rightWing.position.x = 0.015;
      rightWing.add(rMesh);

      root.add(body, leftWing, rightWing);
      root.rotation.x = 0.24;
      this.birdScene.add(root);

      const dir = i % 2 === 0 ? 1 : -1;
      this.birds.push({
        root,
        leftWing,
        rightWing,
        material,
        baseX: -3.2 + i * 1.25,
        baseY: 1.05 + hash01(i * 4.3) * 0.72,
        z: -5.2 - (i % 3) * 0.65,
        speed: 0.22 + hash01(i * 7.7) * 0.12,
        phase: hash01(i * 9.1) * Math.PI * 2,
        flapSpeed: 7.0 + hash01(i * 3.1) * 1.8,
        direction: dir,
      });
    }
  }

  setPointerParallax(nx: number, ny: number): void {
    this.targetPointer.set(nx * 0.005, ny * 0.005);
  }

  setPreview4kMode(enabled: boolean): void {
    this.preview4kMode = enabled;
    this.resizeToViewport();
  }

  resizeToViewport(): void {
    if (this.disposed) return;
    const rect = this.mountEl.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));

    const targetAspect = 16 / 9;
    let renderW = w;
    let renderH = Math.round(w / targetAspect);
    if (renderH > h) {
      renderH = h;
      renderW = Math.round(h * targetAspect);
    }

    if (this.preview4kMode && !this.isSoftwareGl) {
      this.renderer.setPixelRatio(1.5);
      this.renderer.setSize(2560, 1440, false);
      this.shaderMat.uniforms.uResolution.value.set(3840, 2160);
    } else {
      const pr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.75);
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(renderW, renderH, false);
      this.shaderMat.uniforms.uResolution.value.set(Math.floor(renderW * pr), Math.floor(renderH * pr));
    }

    this.intro.setAspect(16 / 9);
    this.birdCamera.aspect = 16 / 9;
    this.birdCamera.updateProjectionMatrix();

    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.objectFit = 'contain';
  }

  private getTextureForScene(spec: SceneSpec): THREE.Texture {
    return this.textures.get(spec.imagePath) ?? this.fallbackTex;
  }

  private updateDistantBirds(currSpec: SceneSpec, t: number, darkness: number, panX: number, panY: number): void {
    const vis = Math.max(0, 1 - darkness);
    const birdSpan = 10.5;
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      const active = i < currSpec.birdCount;
      b.root.visible = active;
      if (!active) continue;

      const travel = t * b.speed * b.direction;
      const bx = ((((b.baseX + travel) % birdSpan) + birdSpan) % birdSpan) - birdSpan * 0.5;
      const by = b.baseY + Math.sin(t * 0.85 + b.phase) * 0.11;
      b.root.position.set(bx - panX * 16, by - panY * 12, b.z);
      b.root.rotation.y = b.direction > 0 ? 0.35 : -0.35;

      const flap = Math.sin(t * b.flapSpeed + b.phase) * 0.5;
      b.leftWing.rotation.z = -flap;
      b.rightWing.rotation.z = flap;
      b.material.opacity = 0.62 * vis;
    }
  }

  private updateLivingUniforms(
    spec: SceneSpec,
    t: number,
    zoom: number,
    panX: number,
    panY: number,
    whipBlurX: number,
    whipBlurY: number,
    darkness: number
  ): void {
    const wf = spec.waterfallRect ?? [0, 0, 0, 0];
    const wb = spec.waterBounds ?? [0, 1, 0, spec.waterLine];
    const u = this.shaderMat.uniforms;
    u.tCurrent.value = this.getTextureForScene(spec);
    u.uTime.value = t;
    u.uWaterLine.value = spec.waterLine;
    u.uWaterBounds.value.set(wb[0], wb[1], wb[2], wb[3]);
    u.uWaterEllipse.value = spec.waterEllipse ? 1.0 : 0.0;
    u.uWaterfallRect.value.set(wf[0], wf[1], wf[2], wf[3]);
    u.uRayAngle.value = spec.rayAngle;
    u.uRayStrength.value = spec.rayStrength;
    u.uSunGlowStrength.value = spec.sunGlowStrength;
    u.uZoom.value = zoom;
    u.uPan.value.set(panX, panY);
    u.uFocus.value.set(spec.focusCenter[0], spec.focusCenter[1]);
    u.uWhipVec.value.set(whipBlurX, whipBlurY);
    u.uSunCenter.value.set(spec.sunCenter[0], spec.sunCenter[1]);
    u.uSunColor.value.set(spec.sunColorHex);
    u.uMistColor.value.set(spec.mistColorHex);
    u.uMistHeight.value = spec.mistHeight;
    u.uMistStrength.value = spec.mistStrength;
    u.uDarkness.value = darkness;
  }

  renderFrame(beat: BeatFrame, lockSceneIndex: number | null = null): void {
    if (this.disposed) return;

    if (!this.exportActive) {
      this.pointerOffset.lerp(this.targetPointer, 0.05);
    } else {
      this.pointerOffset.set(0, 0);
    }

    const effectiveIdx = lockSceneIndex !== null ? lockSceneIndex : beat.sceneIndex;
    const t = beat.time;

    // 3D Minecraft "Rotate Your Phone" intro (0.00s -> 4.967s) with LIVE Scene 1 portal inside screen
    if (effectiveIdx === 0 && (lockSceneIndex === 0 || t < 4.967)) {
      const portalTime = t;
      const introTime = lockSceneIndex === 0 ? t % 4.6 : t;
      const scene1 = DEFAULT_SCENES[1];
      const p0 = 0;
      const startZoom = scene1.zoomRange[0];
      const startPanX = scene1.panVector[0] * (p0 - 0.5) * 2 + this.pointerOffset.x;
      const startPanY = scene1.panVector[1] * (p0 - 0.5) * 2 + this.pointerOffset.y;

      this.updateLivingUniforms(scene1, portalTime, startZoom, startPanX, startPanY, 0, 0, 0);
      this.updateDistantBirds(scene1, portalTime, 0, startPanX, startPanY);

      this.renderer.setRenderTarget(this.introPortalTarget);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.clearDepth();
      this.renderer.render(this.birdScene, this.birdCamera);
      this.renderer.setRenderTarget(null);

      this.renderer.clear();
      this.intro.render(this.renderer, introTime, this.introPortalTarget.texture);
      return;
    }

    const currSpec = DEFAULT_SCENES[effectiveIdx] ?? DEFAULT_SCENES[1];
    const p = lockSceneIndex !== null ? 0.5 + 0.5 * Math.sin(t * 0.2) : easeInOutSine(beat.sceneProgress);

    let zoom = THREE.MathUtils.lerp(currSpec.zoomRange[0], currSpec.zoomRange[1], p);
    let panX = currSpec.panVector[0] * (p - 0.5) * 2 + this.pointerOffset.x;
    let panY = currSpec.panVector[1] * (p - 0.5) * 2 + this.pointerOffset.y;
    let whipBlurX = 0;
    let whipBlurY = 0;

    if (lockSceneIndex === null && effectiveIdx > 0) {
      // Scene 1 seamlessly continues from the intro portal dive with zero entry snap;
      // Scenes 2..9 use fast reference velocity cuts synced to the beat drops.
      const entryEase = effectiveIdx === 1 ? 0 : Math.exp(-beat.sceneLocalTime * 11.5);
      const exitEase = beat.timeToNextCut < 0.085 ? Math.pow(1 - beat.timeToNextCut / 0.085, 2.2) : 0;
      const whipEnergy = entryEase + exitEase;

      zoom += 0.036 * entryEase + 0.018 * exitEase;

      switch (currSpec.transitionStyle) {
        case 'dolly-in':
          zoom += 0.032 * entryEase + 0.016 * exitEase;
          whipBlurX = 0.005 * whipEnergy;
          break;
        case 'slide-left':
          panX += 0.032 * entryEase - 0.016 * exitEase;
          whipBlurX = -0.011 * whipEnergy;
          break;
        case 'slide-right':
          panX -= 0.032 * entryEase - 0.016 * exitEase;
          whipBlurX = 0.011 * whipEnergy;
          break;
        case 'slide-up':
          panY -= 0.026 * entryEase - 0.013 * exitEase;
          whipBlurY = 0.009 * whipEnergy;
          break;
      }
    }

    let darkness = 0;
    if (lockSceneIndex === null && t > MONTAGE_DURATION - 0.85) {
      darkness = Math.min(1, (t - (MONTAGE_DURATION - 0.85)) / 0.8);
    }

    this.updateLivingUniforms(currSpec, t, zoom, panX, panY, whipBlurX, whipBlurY, darkness);
    this.updateDistantBirds(currSpec, t, darkness, panX, panY);

    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.birdScene, this.birdCamera);
  }

  private getDefaultPortalSize(): { w: number; h: number } {
    const isMobile =
      typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    return isMobile ? { w: 1280, h: 720 } : { w: 1920, h: 1080 };
  }

  beginExactExportSize(width: number, height: number): void {
    this.exportActive = true;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.shaderMat.uniforms.uResolution.value.set(width, height);
    // Keep the intro portal target capped to avoid allocating a second giant 4K RGBA buffer on mobile GPUs
    const maxPortal = this.getDefaultPortalSize();
    this.introPortalTarget.setSize(Math.min(maxPortal.w, width), Math.min(maxPortal.h, height));
    this.intro.setAspect(16 / 9);
    this.birdCamera.aspect = 16 / 9;
    this.birdCamera.updateProjectionMatrix();
  }

  endExactExportSize(): void {
    this.exportActive = false;
    const portalSize = this.getDefaultPortalSize();
    this.introPortalTarget.setSize(portalSize.w, portalSize.h);
    this.resizeToViewport();
  }

  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  dispose(): void {
    this.disposed = true;
    this.intro.dispose();
    this.introPortalTarget.dispose();
    this.quadMesh.geometry.dispose();
    this.shaderMat.dispose();
    this.fallbackTex.dispose();
    this.textures.forEach((t) => t.dispose());
    this.textures.clear();
    this.birds.forEach((b) => {
      b.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
      b.material.dispose();
    });
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.mountEl) {
      this.mountEl.removeChild(this.renderer.domElement);
    }
  }
}
