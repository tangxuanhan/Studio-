import * as THREE from 'three';

const PIXEL_FONT_5X7: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

// Smooth monochrome silver-gray pixel palette
const ROW_SILVER_PALETTE = [
  '#f9fafb',
  '#f3f4f6',
  '#e5e7eb',
  '#d1d5db',
  '#cbd5e1',
  '#9ca3af',
  '#94a3b8',
];

function createPixelTextTexture(text: string): { tex: THREE.CanvasTexture; aspect: number } {
  const chars = text.toUpperCase().split('');
  const glyphW = 5;
  const glyphH = 7;
  const letterGap = 1;
  const wordExtra = 2;
  const padX = 2;
  const padY = 1;

  let textW = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    textW += ch === ' ' ? 3 + wordExtra : glyphW;
    if (i < chars.length - 1 && ch !== ' ' && chars[i + 1] !== ' ') {
      textW += letterGap;
    }
  }

  const w = padX * 2 + textW + 1;
  const h = padY * 2 + glyphH + 1;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const drawPass = (offsetX: number, offsetY: number, colorFn: (row: number) => string) => {
    let cursorX = padX;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (ch === ' ') {
        cursorX += 3 + wordExtra;
        continue;
      }
      const pattern = PIXEL_FONT_5X7[ch] ?? PIXEL_FONT_5X7[' '];
      for (let r = 0; r < glyphH; r++) {
        ctx.fillStyle = colorFn(r);
        for (let c = 0; c < glyphW; c++) {
          if (pattern[r][c] === '1') {
            ctx.fillRect(cursorX + c + offsetX, padY + r + offsetY, 1, 1);
          }
        }
      }
      cursorX += glyphW + (i < chars.length - 1 && chars[i + 1] !== ' ' ? letterGap : 0);
    }
  };

  drawPass(1, 1, () => '#0f1115');
  drawPass(0, 0, (r) => ROW_SILVER_PALETTE[r] ?? '#d1d5db');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  return { tex, aspect: w / h };
}

function roundedRectSdf(px: number, py: number, hw: number, hh: number, r: number): number {
  const dx = Math.abs(px) - (hw - r);
  const dy = Math.abs(py) - (hh - r);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - r;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function createRoundedIphone12FrameTexture(): THREE.CanvasTexture {
  // Crisp 64x112 pixelated iPhone 12 monochrome gray rounded frame
  const w = 64;
  const h = 112;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const hw = w * 0.5;
  const hh = h * 0.5;
  const outerR = 11.5;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hw;
      const py = y + 0.5 - hh;
      const d = roundedRectSdf(px, py, hw, hh, outerR);
      if (d > 0) continue;

      const checker = ((x + y) & 1) === 0;
      const topLeftRim = px < 0 || py < 0;

      if (d > -1.35) {
        // Crisp pixelated silver-gray flat aluminum edge
        ctx.fillStyle = topLeftRim ? '#a1a1aa' : '#52525b';
      } else if (d > -2.65) {
        // Brushed mid-gray chamfer ring
        ctx.fillStyle = checker ? '#52525b' : '#3f3f46';
      } else if (d > -4.0) {
        // Ultra-slim dark gray OLED bezel
        ctx.fillStyle = '#18181b';
      } else {
        // Subtle pixelated slate backing visible behind screen edges
        ctx.fillStyle = checker ? '#23262e' : '#1d2027';
      }
      ctx.fillRect(x, y, 1, 1);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createIphone12NotchTexture(): THREE.CanvasTexture {
  // Iconic wide iPhone 12 top notch (pixelated rounded bottom corners, speaker slit & camera lens)
  const w = 32;
  const h = 7;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Top-edge curve ears + rounded bottom corners
      const isBottomCorner =
        (y === h - 1 && (x <= 1 || x >= w - 2)) ||
        (y === h - 2 && (x === 0 || x === w - 1));
      if (isBottomCorner) continue;

      const isSpeaker = y === 2 && x >= 11 && x <= 19;
      const isLensRing = y >= 1 && y <= 3 && x >= 22 && x <= 24;
      const isLensDot = y === 2 && x === 23;
      const isBottomEdge = y === h - 1;

      if (isLensDot) {
        ctx.fillStyle = '#71717a';
      } else if (isLensRing) {
        ctx.fillStyle = '#27272a';
      } else if (isSpeaker) {
        ctx.fillStyle = '#3f3f46';
      } else if (isBottomEdge) {
        ctx.fillStyle = '#27272a';
      } else {
        ctx.fillStyle = '#111216';
      }
      ctx.fillRect(x, y, 1, 1);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createPixelArrowsTexture(): THREE.CanvasTexture {
  // Clean 112x112 pixel grid with unmistakable curved pixel arrows outside the phone
  const grid = 112;
  const canvas = document.createElement('canvas');
  canvas.width = grid;
  canvas.height = grid;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, grid, grid);

  const cx = grid / 2;
  const cy = grid / 2;
  const r = 42.5;

  const plot = (px: number, py: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(px), Math.round(py), 1, 1);
  };

  const drawCleanPixelArc = (startA: number, endA: number) => {
    const dir = Math.sign(endA - startA);
    const steps = 200;

    // Trim shaft slightly before tip so arrowhead point stays razor sharp
    const shaftEndA = endA - dir * 0.09;
    for (let i = 0; i <= steps; i++) {
      const a = startA + (shaftEndA - startA) * (i / steps);
      for (let dr = -0.8; dr <= 0.8; dr += 0.4) {
        const bx = cx + Math.cos(a) * (r + dr);
        const by = cy + Math.sin(a) * (r + dr);
        plot(bx, by, dr >= 0 ? '#f3f4f6' : '#9ca3af');
      }
    }

    // Exact tangent along rotation direction at endA
    const tx = -Math.sin(endA) * dir;
    const ty = Math.cos(endA) * dir;
    const nx = -ty;
    const ny = tx;

    const tipX = cx + Math.cos(endA) * r;
    const tipY = cy + Math.sin(endA) * r;

    for (let back = 0; back <= 7.5; back += 0.4) {
      const halfWidth = back * 0.68;
      for (let side = -halfWidth; side <= halfWidth; side += 0.4) {
        plot(
          tipX - tx * back + nx * side,
          tipY - ty * back + ny * side,
          back <= 3.0 ? '#ffffff' : '#d1d5db'
        );
      }
    }
  };

  // Diagonal arcs wrapping left-top and right-bottom with zero overlap with top/bottom text
  drawCleanPixelArc(-Math.PI * 0.68, -Math.PI * 0.96);
  drawCleanPixelArc(Math.PI * 0.32, Math.PI * 0.04);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function easeOutQuint(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 5);
}

function easeInOutQuint(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 16 * c * c * c * c * c : 1 - Math.pow(-2 * c + 2, 5) / 2;
}

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

const INTRO_FOV_DEG = 40;
const SCREEN_W = 1.76;
const SCREEN_H = 0.99; // Exact 16:9 portal ratio
const SCREEN_Z = 0.018;
const EXACT_FILL_CAM_Z =
  SCREEN_Z + (SCREEN_H * 0.5) / Math.tan((INTRO_FOV_DEG * Math.PI) / 360);

export class MinecraftRotateIntro {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(INTRO_FOV_DEG, 16 / 9, 0.1, 40);

  private bgMat: THREE.ShaderMaterial;
  private phoneGroup = new THREE.Group();
  private bodySlabMat: THREE.MeshStandardMaterial;
  private frameMat: THREE.MeshBasicMaterial;
  private screenMesh: THREE.Mesh;
  private screenMat: THREE.ShaderMaterial;
  private notchMat: THREE.MeshBasicMaterial;
  private arrowsMesh: THREE.Mesh;
  private arrowsMat: THREE.MeshBasicMaterial;

  private titleMesh: THREE.Mesh;
  private titleMat: THREE.MeshBasicMaterial;
  private subMesh: THREE.Mesh;
  private subMat: THREE.MeshBasicMaterial;

  private disposableTextures: THREE.Texture[] = [];
  private disposableMaterials: THREE.Material[] = [];
  private disposableGeos: THREE.BufferGeometry[] = [];

  constructor() {
    this.camera.position.set(0, 0, 5.15);

    const ambient = new THREE.AmbientLight(0xe5e7eb, 1.35);
    const keyLight = new THREE.DirectionalLight(0xf9fafb, 1.5);
    keyLight.position.set(3.0, 4.0, 5.0);
    const rimLight = new THREE.DirectionalLight(0x9ca3af, 0.6);
    rimLight.position.set(-4.0, -2.5, 2.5);
    this.scene.add(ambient, keyLight, rimLight);

    // 1. Clean Smooth Neutral-Gray Studio Backdrop
    const bgGeo = new THREE.PlaneGeometry(24, 14);
    this.bgMat = new THREE.ShaderMaterial({
      uniforms: {
        uGlow: { value: 0 },
        uFade: { value: 1 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uGlow;
        uniform float uFade;
        varying vec2 vUv;
        void main() {
          vec2 centered = (vUv - 0.5) * vec2(1.77, 1.0);
          float dist = length(centered);
          vec3 outerDark = vec3(0.036, 0.039, 0.046);
          vec3 centerGray = vec3(0.115, 0.125, 0.145);
          vec3 col = mix(centerGray, outerDark, smoothstep(0.08, 0.92, dist));
          col += vec3(0.032, 0.035, 0.042) * exp(-dist * 2.8) * uGlow;
          col *= uFade;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      depthWrite: false,
    });
    const bgMesh = new THREE.Mesh(bgGeo, this.bgMat);
    bgMesh.position.z = -9;
    this.scene.add(bgMesh);
    this.disposableGeos.push(bgGeo);
    this.disposableMaterials.push(this.bgMat);

    // 2. Rounded Pixelated iPhone 12 Screen + Flat-Edge Gray Chassis + Classic Wide Top Notch
    const frameTex = createRoundedIphone12FrameTexture();
    const notchTex = createIphone12NotchTexture();
    this.disposableTextures.push(frameTex, notchTex);

    // Subtle 3D flat-edge iPhone 12 body slab tucked behind the pixelated front bezel
    const bodyShape = createRoundedRectShape(1.03, 1.80, 0.165);
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.036,
      bevelEnabled: false,
      curveSegments: 10,
    });
    bodyGeo.translate(0, 0, -0.028);
    this.bodySlabMat = new THREE.MeshStandardMaterial({
      color: '#3f3f46',
      roughness: 0.5,
      metalness: 0.35,
      transparent: true,
      opacity: 1,
    });
    const bodySlabMesh = new THREE.Mesh(bodyGeo, this.bodySlabMat);

    // Crisp pixelated rounded gray iPhone 12 front bezel face
    const frameGeo = new THREE.PlaneGeometry(1.055, 1.835);
    this.frameMat = new THREE.MeshBasicMaterial({
      map: frameTex,
      transparent: true,
      opacity: 1,
      depthWrite: true,
    });
    const frameMesh = new THREE.Mesh(frameGeo, this.frameMat);
    frameMesh.position.z = 0.012;

    // Exact 16:9 Live Portal Screen with pixel-snapped iPhone 12 rounded corners
    // Corners relax seamlessly to full rectangle as camera dives into Scene 1
    const screenGeo = new THREE.PlaneGeometry(SCREEN_W, SCREEN_H);
    this.screenMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: null },
        uBrightness: { value: 0.2 },
        uOpacity: { value: 1.0 },
        uPixelMix: { value: 1.0 },
        uCornerMix: { value: 1.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uBrightness;
        uniform float uOpacity;
        uniform float uPixelMix;
        uniform float uCornerMix;
        varying vec2 vUv;

        float roundedBox(vec2 p, vec2 b, float r) {
          vec2 d = abs(p) - b + vec2(r);
          return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
        }

        void main() {
          vec2 pixGrid = vec2(64.0, 36.0);
          vec2 pixUv = (floor(vUv * pixGrid) + 0.5) / pixGrid;
          vec3 sharpCol = texture2D(uMap, vUv).rgb;
          vec3 blockCol = texture2D(uMap, pixUv).rgb;
          vec3 texCol = mix(sharpCol, blockCol, uPixelMix);

          // Pixel-snapped rounded corners matching the iPhone 12 frame
          vec2 screenPos = (mix(vUv, pixUv, 0.72) - 0.5) * vec2(1.76, 0.99);
          float cornerR = 0.125 * uCornerMix;
          float sd = roundedBox(screenPos, vec2(0.88, 0.495), cornerR);
          float mask = uCornerMix > 0.001 ? step(sd, 0.002) : 1.0;

          gl_FragColor = vec4(texCol * uBrightness, uOpacity * mask);
        }
      `,
      transparent: true,
      depthWrite: true,
    });

    // Classic iPhone 12 wide top notch flush with the top screen edge
    const notchGeo = new THREE.PlaneGeometry(0.46, 0.105);
    this.notchMat = new THREE.MeshBasicMaterial({
      map: notchTex,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const notchMesh = new THREE.Mesh(notchGeo, this.notchMat);
    notchMesh.position.set(0, 0.835, SCREEN_Z + 0.005);

    this.screenMesh = new THREE.Mesh(screenGeo, this.screenMat);
    this.screenMesh.position.z = SCREEN_Z;
    this.screenMesh.rotation.z = -Math.PI / 2;

    this.phoneGroup.add(bodySlabMesh, frameMesh, this.screenMesh, notchMesh);
    this.scene.add(this.phoneGroup);
    this.disposableGeos.push(bodyGeo, frameGeo, screenGeo, notchGeo);
    this.disposableMaterials.push(this.bodySlabMat, this.frameMat, this.screenMat, this.notchMat);

    // 3. Clean Silver-Gray Pixel Rotation Arrows (spacious gap outside phone)
    const arrowsTex = createPixelArrowsTexture();
    this.disposableTextures.push(arrowsTex);
    const arrowsGeo = new THREE.PlaneGeometry(3.25, 3.25);
    this.arrowsMat = new THREE.MeshBasicMaterial({
      map: arrowsTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.arrowsMesh = new THREE.Mesh(arrowsGeo, this.arrowsMat);
    this.arrowsMesh.position.z = 0.16;
    this.scene.add(this.arrowsMesh);
    this.disposableGeos.push(arrowsGeo);
    this.disposableMaterials.push(this.arrowsMat);

    // 4. Clean Silver-Gray Pixel Typography balanced neatly near top & bottom of phone
    const titleArt = createPixelTextTexture('ROTATE YOUR PHONE');
    const subArt = createPixelTextTexture('FOR BETTER EXPERIENCE');
    this.disposableTextures.push(titleArt.tex, subArt.tex);

    const titleH = 0.28;
    const titleGeo = new THREE.PlaneGeometry(titleH * titleArt.aspect, titleH);
    this.titleMat = new THREE.MeshBasicMaterial({
      map: titleArt.tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.titleMesh = new THREE.Mesh(titleGeo, this.titleMat);
    this.titleMesh.position.set(0, 1.24, 0.08);

    const subH = 0.22;
    const subGeo = new THREE.PlaneGeometry(subH * subArt.aspect, subH);
    this.subMat = new THREE.MeshBasicMaterial({
      map: subArt.tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.subMesh = new THREE.Mesh(subGeo, this.subMat);
    this.subMesh.position.set(0, -1.2, 0.08);

    this.scene.add(this.titleMesh, this.subMesh);
    this.disposableGeos.push(titleGeo, subGeo);
    this.disposableMaterials.push(this.titleMat, this.subMat);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  render(renderer: THREE.WebGLRenderer, t: number, livePortalTexture: THREE.Texture): void {
    this.screenMat.uniforms.uMap.value = livePortalTexture;

    // Clean, smooth choreography (0.00s -> 4.967s):
    // 0.00s -> 0.50s: Smooth fade-in
    // 0.50s -> 1.85s: Smooth 90deg CCW rotation with silver pixel arrows outside the rectangle
    // 1.85s -> 3.15s: Calm hold as the pixelated screen brightens smoothly
    // 3.15s -> 4.967s: Slow optically-even zoom into the screen (top camera cutout fades gently away) -> seamless Scene 1

    const fadeIn = easeOutQuint(t / 0.5);
    let posY = 0;
    let rotZ = 0;
    let rotY = -0.14 * (1 - Math.min(1, t / 0.5));
    let rotX = 0.04;
    let scale = THREE.MathUtils.lerp(0.86, 1.0, fadeIn);
    let camZ = 5.15;

    if (t >= 0.5 && t < 1.85) {
      const p = easeInOutQuint((t - 0.5) / 1.35);
      rotZ = THREE.MathUtils.lerp(0, Math.PI / 2, p);
      rotY = Math.sin(p * Math.PI) * 0.14;
      rotX = 0.04 + Math.sin(p * Math.PI) * 0.04;
      scale = 1.0 + Math.sin(p * Math.PI) * 0.03;
    } else if (t >= 1.85 && t < 3.15) {
      rotZ = Math.PI / 2;
      posY = Math.sin((t - 1.85) * 1.65) * 0.018;
      rotY = Math.sin((t - 1.85) * 1.1) * 0.02;
      rotX = 0.012 * Math.cos((t - 1.85) * 1.35);
    } else if (t >= 3.15) {
      const p = easeInOutCubic((t - 3.15) / (4.967 - 3.15));
      const settle = 1 - Math.min(1, (t - 3.15) / 0.35);
      rotZ = Math.PI / 2;
      rotY = Math.sin((t - 1.85) * 1.1) * 0.02 * settle;
      rotX = 0.012 * Math.cos((t - 1.85) * 1.35) * settle;
      posY = Math.sin((t - 1.85) * 1.65) * 0.018 * settle;

      const startDist = 5.15 - SCREEN_Z;
      const exactDist = EXACT_FILL_CAM_Z - SCREEN_Z;
      const zoomFactor = THREE.MathUtils.lerp(exactDist / startDist, 1.0, p);
      camZ = SCREEN_Z + exactDist / zoomFactor;
    }

    this.phoneGroup.position.set(0, posY, 0);
    this.phoneGroup.rotation.set(rotX, rotY, rotZ);
    this.phoneGroup.scale.setScalar(scale);

    const bezelOut = 1 - THREE.MathUtils.smoothstep(t, 3.25, 4.1);
    this.bodySlabMat.opacity = fadeIn * bezelOut;
    this.frameMat.opacity = fadeIn * bezelOut;
    this.notchMat.opacity = fadeIn * bezelOut;
    this.screenMat.uniforms.uOpacity.value = fadeIn;

    const screenAwake = THREE.MathUtils.smoothstep(t, 1.0, 2.2);
    this.screenMat.uniforms.uBrightness.value = THREE.MathUtils.lerp(0.22, 1.0, screenAwake);
    this.screenMat.uniforms.uPixelMix.value = 1 - THREE.MathUtils.smoothstep(t, 3.2, 4.5);
    this.screenMat.uniforms.uCornerMix.value = 1 - THREE.MathUtils.smoothstep(t, 3.4, 4.35);
    this.bgMat.uniforms.uGlow.value = screenAwake;
    this.bgMat.uniforms.uFade.value = 1 - THREE.MathUtils.smoothstep(t, 4.05, 4.82);

    const arrowIn = THREE.MathUtils.smoothstep(t, 0.42, 0.78);
    const arrowOut = 1 - THREE.MathUtils.smoothstep(t, 1.68, 2.05);
    this.arrowsMat.opacity = arrowIn * arrowOut * 0.92;
    this.arrowsMesh.rotation.z = Math.max(0, t - 0.45) * 0.42;

    const zoomFade = 1 - THREE.MathUtils.smoothstep(t, 3.0, 3.6);
    this.titleMat.opacity = THREE.MathUtils.smoothstep(t, 0.35, 0.85) * zoomFade;
    this.subMat.opacity = THREE.MathUtils.smoothstep(t, 1.55, 2.1) * zoomFade;

    this.camera.position.z = camZ;
    renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposableGeos.forEach((g) => g.dispose());
    this.disposableMaterials.forEach((m) => m.dispose());
    this.disposableTextures.forEach((t) => t.dispose());
  }
}
