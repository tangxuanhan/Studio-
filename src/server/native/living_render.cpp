#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

static constexpr float PI = 3.14159265358979323846f;
static constexpr float MONTAGE_DURATION = 28.8f;
static constexpr float INTRO_END = 4.967f;
static constexpr float INTRO_FOV_DEG = 40.0f;
static constexpr float SCREEN_W = 1.76f;
static constexpr float SCREEN_H = 0.99f;
static constexpr float SCREEN_Z = 0.018f;
static constexpr int MAX_BIRDS = 5;

struct Vec2 {
  float x, y;
};
struct Vec3 {
  float x, y, z;
};

static inline float clampf(float v, float lo, float hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}
static inline float lerpf(float a, float b, float t) { return a + (b - a) * t; }
static inline float fractf(float x) { return x - std::floor(x); }
static inline float smoothstep(float edge0, float edge1, float x) {
  float t = clampf((x - edge0) / (edge1 - edge0), 0.0f, 1.0f);
  return t * t * (3.0f - 2.0f * t);
}
static inline float easeInOutSine(float t) {
  float c = clampf(t, 0.0f, 1.0f);
  return -(std::cos(PI * c) - 1.0f) * 0.5f;
}
static inline float easeOutQuint(float t) {
  float c = clampf(t, 0.0f, 1.0f);
  float m = 1.0f - c;
  return 1.0f - m * m * m * m * m;
}
static inline float easeInOutQuint(float t) {
  float c = clampf(t, 0.0f, 1.0f);
  if (c < 0.5f) return 16.0f * c * c * c * c * c;
  float m = -2.0f * c + 2.0f;
  return 1.0f - (m * m * m * m * m) * 0.5f;
}
static inline float easeInOutCubic(float t) {
  float c = clampf(t, 0.0f, 1.0f);
  if (c < 0.5f) return 4.0f * c * c * c;
  float m = -2.0f * c + 2.0f;
  return 1.0f - (m * m * m) * 0.5f;
}

static inline Vec3 add3(const Vec3& a, const Vec3& b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline Vec3 sub3(const Vec3& a, const Vec3& b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline Vec3 mul3(const Vec3& a, float s) { return {a.x * s, a.y * s, a.z * s}; }
static inline float dot3(const Vec3& a, const Vec3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline Vec3 cross3(const Vec3& a, const Vec3& b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
static inline Vec3 norm3(const Vec3& a) {
  float l = std::sqrt(dot3(a, a));
  return l > 1e-6f ? mul3(a, 1.0f / l) : Vec3{0, 0, 1};
}

// --- GLSL-identical noise functions ---
static inline float hash21(float px, float py) {
  px = fractf(px * 123.34f);
  py = fractf(py * 456.21f);
  float d = px * (px + 45.32f) + py * (py + 45.32f);
  px += d;
  py += d;
  return fractf(px * py);
}

static inline float noise2(float px, float py) {
  float ix = std::floor(px);
  float iy = std::floor(py);
  float fx = px - ix;
  float fy = py - iy;
  float ux = fx * fx * (3.0f - 2.0f * fx);
  float uy = fy * fy * (3.0f - 2.0f * fy);
  float a = hash21(ix, iy);
  float b = hash21(ix + 1.0f, iy);
  float c = hash21(ix, iy + 1.0f);
  float d = hash21(ix + 1.0f, iy + 1.0f);
  return lerpf(lerpf(a, b, ux), lerpf(c, d, ux), uy);
}

static inline float fbm(float px, float py) {
  float v = 0.0f;
  float a = 0.5f;
  for (int i = 0; i < 4; i++) {
    v += a * noise2(px, py);
    px *= 2.02f;
    py *= 2.02f;
    a *= 0.5f;
  }
  return v;
}

static inline float rectMask(float u, float v, float x0, float x1, float y0, float y1, float feather) {
  if (x1 <= x0 || y1 <= y0) return 0.0f;
  float mx = smoothstep(x0, x0 + feather, u) * (1.0f - smoothstep(x1 - feather, x1, u));
  float my = smoothstep(y0, y0 + feather, v) * (1.0f - smoothstep(y1 - feather, y1, v));
  return mx * my;
}

static inline float ellipseMask(float u, float v, float x0, float x1, float y0, float y1) {
  if (x1 <= x0 || y1 <= y0) return 0.0f;
  float cx = (x0 + x1) * 0.5f;
  float cy = (y0 + y1) * 0.5f;
  float hx = std::max(0.01f, (x1 - x0) * 0.5f);
  float hy = std::max(0.01f, (y1 - y0) * 0.5f);
  float dx = (u - cx) / hx;
  float dy = (v - cy) / hy;
  float d = std::sqrt(dx * dx + dy * dy);
  return smoothstep(1.06f, 0.72f, d);
}

static inline float isWaterColor(const Vec3& c) {
  float luma = c.x * 0.299f + c.y * 0.587f + c.z * 0.114f;
  float blueWater = smoothstep(0.032f, 0.095f, c.z - c.x) *
                    smoothstep(-0.02f, 0.045f, c.z - c.y * 0.94f);
  float aquaWater = smoothstep(0.065f, 0.15f, c.z - c.x) *
                    smoothstep(0.02f, 0.1f, c.y - c.x);
  float roseReflect = smoothstep(0.42f, 0.68f, c.x) *
                      smoothstep(0.36f, 0.64f, c.z) *
                      smoothstep(0.34f, 0.62f, c.y) *
                      (1.0f - smoothstep(0.18f, 0.34f, c.x - c.z));
  float darkMirror = (1.0f - smoothstep(0.14f, 0.28f, luma)) *
                     smoothstep(-0.005f, 0.035f, c.z - c.x) *
                     smoothstep(-0.005f, 0.03f, c.z - c.y);

  float notGreen = 1.0f - smoothstep(0.008f, 0.045f, c.y - c.z);
  float notWoodOrDirt = 1.0f - smoothstep(0.045f, 0.12f, c.x - c.z) *
                                   (1.0f - smoothstep(0.42f, 0.6f, c.z));
  float mx = std::max(c.x, std::max(c.y, c.z));
  float mn = std::min(c.x, std::min(c.y, c.z));
  float chroma = mx - mn;
  float notGrayOrSnow = std::max(smoothstep(0.035f, 0.10f, chroma), darkMirror * 0.85f) *
                        (1.0f - smoothstep(0.84f, 0.96f, luma));

  float m = std::max(std::max(std::max(blueWater, aquaWater), roseReflect * 0.9f), darkMirror * 0.72f);
  return clampf(m, 0.0f, 1.0f) * notGreen * notWoodOrDirt * notGrayOrSnow;
}

static inline float hash01(float seed) {
  float x = std::sin(seed * 127.1f + 311.7f) * 43758.5453123f;
  return x - std::floor(x);
}

struct ImageRGB {
  int w = 0, h = 0;
  std::vector<float> data; // w * h * 3 in [0, 1]

  bool loadRawRgb24(const std::string& path, int iw, int ih) {
    w = iw;
    h = ih;
    std::ifstream ifs(path, std::ios::binary);
    if (!ifs) return false;
    std::vector<uint8_t> buf(static_cast<size_t>(w) * h * 3);
    ifs.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(buf.size()));
    if (ifs.gcount() != static_cast<std::streamsize>(buf.size())) return false;
    data.resize(buf.size());
    constexpr float inv255 = 1.0f / 255.0f;
    for (size_t i = 0; i < buf.size(); i++) data[i] = buf[i] * inv255;
    return true;
  }

  // WebGL UV convention: u=0 left, v=0 bottom, v=1 top
  inline Vec3 sampleBilinear(float u, float v) const {
    float x = clampf(u, 0.0f, 1.0f) * (w - 1);
    float y = clampf(1.0f - v, 0.0f, 1.0f) * (h - 1);
    int x0 = static_cast<int>(x);
    int y0 = static_cast<int>(y);
    int x1 = std::min(x0 + 1, w - 1);
    int y1 = std::min(y0 + 1, h - 1);
    float fx = x - x0;
    float fy = y - y0;
    const float* p00 = &data[(static_cast<size_t>(y0) * w + x0) * 3];
    const float* p10 = &data[(static_cast<size_t>(y0) * w + x1) * 3];
    const float* p01 = &data[(static_cast<size_t>(y1) * w + x0) * 3];
    const float* p11 = &data[(static_cast<size_t>(y1) * w + x1) * 3];
    float w00 = (1.0f - fx) * (1.0f - fy);
    float w10 = fx * (1.0f - fy);
    float w01 = (1.0f - fx) * fy;
    float w11 = fx * fy;
    return {
        p00[0] * w00 + p10[0] * w10 + p01[0] * w01 + p11[0] * w11,
        p00[1] * w00 + p10[1] * w10 + p01[1] * w01 + p11[1] * w11,
        p00[2] * w00 + p10[2] * w10 + p01[2] * w01 + p11[2] * w11,
    };
  }
};

struct RGBAImage {
  int w = 0, h = 0;
  std::vector<Vec3> rgb;
  std::vector<float> a;

  void init(int iw, int ih) {
    w = iw;
    h = ih;
    rgb.assign(static_cast<size_t>(w) * h, {0, 0, 0});
    a.assign(static_cast<size_t>(w) * h, 0.0f);
  }

  void setPixel(int x, int y, uint32_t hex, float alpha = 1.0f) {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    size_t idx = static_cast<size_t>(y) * w + x;
    rgb[idx] = {((hex >> 16) & 255) / 255.0f, ((hex >> 8) & 255) / 255.0f, (hex & 255) / 255.0f};
    a[idx] = alpha;
  }

  // Nearest-neighbor matching Three.js NearestFilter with UV (0,0) bottom-left
  inline void sampleNearest(float u, float v, Vec3& outRgb, float& outA) const {
    if (u < 0.0f || u >= 1.0f || v < 0.0f || v >= 1.0f) {
      outRgb = {0, 0, 0};
      outA = 0.0f;
      return;
    }
    int x = std::min(w - 1, std::max(0, static_cast<int>(u * w)));
    int y = std::min(h - 1, std::max(0, static_cast<int>((1.0f - v) * h)));
    size_t idx = static_cast<size_t>(y) * w + x;
    outRgb = rgb[idx];
    outA = a[idx];
  }
};

struct SceneDef {
  int id = 0;
  float startTime = 0.0f;
  float endTime = 1.0f;
  int imgW = 1376, imgH = 768;
  std::string rgbPath;
  ImageRGB img;
  float waterLine = 0.0f;
  float wb[4] = {0, 1, 0, 0};
  bool waterEllipse = false;
  bool hasWf = false;
  float wf[4] = {0, 0, 0, 0};
  float sunX = 0.5f, sunY = 0.7f;
  Vec3 sunColor = {1, 0.9f, 0.6f};
  Vec3 mistColor = {1, 0.95f, 0.8f};
  float mistHeight = 0.48f;
  float mistStrength = 0.2f;
  float rayAngle = -0.45f;
  float rayStrength = 0.14f;
  float sunGlowStrength = 0.16f;
  float focusX = 0.5f, focusY = 0.5f;
  float panX = 0.0f, panY = 0.0f;
  float zoomStart = 1.015f, zoomEnd = 1.06f;
  int birdCount = 0;
  int transitionStyle = 0; // 0=dolly-in, 1=slide-left, 2=slide-right, 3=slide-up
};

struct BirdInit {
  float baseX, baseY, z, speed, phase, flapSpeed, direction;
};

static std::vector<BirdInit> makeBirds() {
  std::vector<BirdInit> birds;
  for (int i = 0; i < MAX_BIRDS; i++) {
    birds.push_back({
        -3.2f + i * 1.25f,
        1.05f + hash01(i * 4.3f) * 0.72f,
        -5.2f - (i % 3) * 0.65f,
        0.22f + hash01(i * 7.7f) * 0.12f,
        hash01(i * 9.1f) * PI * 2.0f,
        7.0f + hash01(i * 3.1f) * 1.8f,
        (i % 2 == 0) ? 1.0f : -1.0f,
    });
  }
  return birds;
}

// --- Intro pixel textures matching src/three/minecraftIntro.ts identically ---
static float roundedRectSdf(float px, float py, float hw, float hh, float r) {
  float dx = std::fabs(px) - (hw - r);
  float dy = std::fabs(py) - (hh - r);
  float outside = std::hypot(std::max(dx, 0.0f), std::max(dy, 0.0f));
  float inside = std::min(std::max(dx, dy), 0.0f);
  return outside + inside - r;
}

static RGBAImage buildFrameTexture() {
  RGBAImage tex;
  const int w = 64, h = 112;
  tex.init(w, h);
  const float hw = w * 0.5f, hh = h * 0.5f, outerR = 11.5f;
  for (int y = 0; y < h; y++) {
    for (int x = 0; x < w; x++) {
      float px = x + 0.5f - hw;
      float py = y + 0.5f - hh;
      float d = roundedRectSdf(px, py, hw, hh, outerR);
      if (d > 0.0f) continue;
      bool checker = ((x + y) & 1) == 0;
      bool topLeftRim = px < 0.0f || py < 0.0f;
      if (d > -1.35f) tex.setPixel(x, y, topLeftRim ? 0xa1a1aa : 0x52525b);
      else if (d > -2.65f) tex.setPixel(x, y, checker ? 0x52525b : 0x3f3f46);
      else if (d > -4.0f) tex.setPixel(x, y, 0x18181b);
      else tex.setPixel(x, y, checker ? 0x23262e : 0x1d2027);
    }
  }
  return tex;
}

static RGBAImage buildNotchTexture() {
  RGBAImage tex;
  const int w = 32, h = 7;
  tex.init(w, h);
  for (int y = 0; y < h; y++) {
    for (int x = 0; x < w; x++) {
      bool isBottomCorner =
          (y == h - 1 && (x <= 1 || x >= w - 2)) || (y == h - 2 && (x == 0 || x == w - 1));
      if (isBottomCorner) continue;
      bool isSpeaker = y == 2 && x >= 11 && x <= 19;
      bool isLensRing = y >= 1 && y <= 3 && x >= 22 && x <= 24;
      bool isLensDot = y == 2 && x == 23;
      bool isBottomEdge = y == h - 1;
      if (isLensDot) tex.setPixel(x, y, 0x71717a);
      else if (isLensRing) tex.setPixel(x, y, 0x27272a);
      else if (isSpeaker) tex.setPixel(x, y, 0x3f3f46);
      else if (isBottomEdge) tex.setPixel(x, y, 0x27272a);
      else tex.setPixel(x, y, 0x111216);
    }
  }
  return tex;
}

static RGBAImage buildArrowsTexture() {
  RGBAImage tex;
  const int grid = 112;
  tex.init(grid, grid);
  const float cx = grid * 0.5f, cy = grid * 0.5f, r = 42.5f;
  auto drawArc = [&](float startA, float endA) {
    float dir = endA > startA ? 1.0f : -1.0f;
    float shaftEndA = endA - dir * 0.09f;
    for (int i = 0; i <= 200; i++) {
      float a = startA + (shaftEndA - startA) * (i / 200.0f);
      for (float dr = -0.8f; dr <= 0.801f; dr += 0.4f) {
        int px = static_cast<int>(std::round(cx + std::cos(a) * (r + dr)));
        int py = static_cast<int>(std::round(cy + std::sin(a) * (r + dr)));
        tex.setPixel(px, py, dr >= 0.0f ? 0xf3f4f6 : 0x9ca3af);
      }
    }
    float tx = -std::sin(endA) * dir;
    float ty = std::cos(endA) * dir;
    float nx = -ty;
    float ny = tx;
    float tipX = cx + std::cos(endA) * r;
    float tipY = cy + std::sin(endA) * r;
    for (float back = 0.0f; back <= 7.5f; back += 0.4f) {
      float hw = back * 0.68f;
      for (float side = -hw; side <= hw; side += 0.4f) {
        int px = static_cast<int>(std::round(tipX - tx * back + nx * side));
        int py = static_cast<int>(std::round(tipY - ty * back + ny * side));
        tex.setPixel(px, py, back <= 3.0f ? 0xffffff : 0xd1d5db);
      }
    }
  };
  drawArc(-PI * 0.68f, -PI * 0.96f);
  drawArc(PI * 0.32f, PI * 0.04f);
  return tex;
}

static const char* const* getGlyph(char ch) {
  static const char* A[7] = {"01110","10001","10001","11111","10001","10001","10001"};
  static const char* B[7] = {"11110","10001","10001","11110","10001","10001","11110"};
  static const char* C[7] = {"01110","10001","10000","10000","10000","10001","01110"};
  static const char* E[7] = {"11111","10000","10000","11110","10000","10000","11111"};
  static const char* F[7] = {"11111","10000","10000","11110","10000","10000","10000"};
  static const char* H[7] = {"10001","10001","10001","11111","10001","10001","10001"};
  static const char* I[7] = {"01110","00100","00100","00100","00100","00100","01110"};
  static const char* N[7] = {"10001","11001","10101","10011","10001","10001","10001"};
  static const char* O[7] = {"01110","10001","10001","10001","10001","10001","01110"};
  static const char* P[7] = {"11110","10001","10001","11110","10000","10000","10000"};
  static const char* R[7] = {"11110","10001","10001","11110","10100","10010","10001"};
  static const char* T[7] = {"11111","00100","00100","00100","00100","00100","00100"};
  static const char* U[7] = {"10001","10001","10001","10001","10001","10001","01110"};
  static const char* X[7] = {"10001","10001","01010","00100","01010","10001","10001"};
  static const char* Y[7] = {"10001","10001","01010","00100","00100","00100","00100"};
  static const char* SP[7] = {"00000","00000","00000","00000","00000","00000","00000"};
  switch (ch) {
    case 'A': return A; case 'B': return B; case 'C': return C; case 'E': return E;
    case 'F': return F; case 'H': return H; case 'I': return I; case 'N': return N;
    case 'O': return O; case 'P': return P; case 'R': return R; case 'T': return T;
    case 'U': return U; case 'X': return X; case 'Y': return Y; default: return SP;
  }
}

static RGBAImage buildTextTexture(const std::string& text, float& outAspect) {
  static const uint32_t PAL[7] = {0xf9fafb, 0xf3f4f6, 0xe5e7eb, 0xd1d5db, 0xcbd5e1, 0x9ca3af, 0x94a3b8};
  const int glyphW = 5, glyphH = 7, letterGap = 1, wordExtra = 2, padX = 2, padY = 1;
  int textW = 0;
  for (size_t i = 0; i < text.size(); i++) {
    char ch = text[i];
    textW += (ch == ' ') ? (3 + wordExtra) : glyphW;
    if (i + 1 < text.size() && ch != ' ' && text[i + 1] != ' ') textW += letterGap;
  }
  int w = padX * 2 + textW + 1;
  int h = padY * 2 + glyphH + 1;
  RGBAImage tex;
  tex.init(w, h);
  auto drawPass = [&](int ox, int oy, bool shadow) {
    int cx = padX;
    for (size_t i = 0; i < text.size(); i++) {
      char ch = text[i];
      if (ch == ' ') {
        cx += 3 + wordExtra;
        continue;
      }
      const char* const* g = getGlyph(ch);
      for (int r = 0; r < glyphH; r++) {
        uint32_t col = shadow ? 0x0f1115 : PAL[r];
        for (int c = 0; c < glyphW; c++) {
          if (g[r][c] == '1') tex.setPixel(cx + c + ox, padY + r + oy, col, 1.0f);
        }
      }
      cx += glyphW + ((i + 1 < text.size() && text[i + 1] != ' ') ? letterGap : 0);
    }
  };
  drawPass(1, 1, true);
  drawPass(0, 0, false);
  outAspect = static_cast<float>(w) / h;
  return tex;
}

// --- 3D Rotation helpers matching Three.js default Euler 'XYZ' ---
static inline Vec3 rotX(const Vec3& p, float a) {
  float c = std::cos(a), s = std::sin(a);
  return {p.x, p.y * c - p.z * s, p.y * s + p.z * c};
}
static inline Vec3 rotY(const Vec3& p, float a) {
  float c = std::cos(a), s = std::sin(a);
  return {p.x * c + p.z * s, p.y, -p.x * s + p.z * c};
}
static inline Vec3 rotZ(const Vec3& p, float a) {
  float c = std::cos(a), s = std::sin(a);
  return {p.x * c - p.y * s, p.x * s + p.y * c, p.z};
}
static inline Vec3 applyEulerXYZ(const Vec3& p, float rx, float ry, float rz) {
  // Three.js Euler XYZ applies R = Rx * Ry * Rz
  return rotX(rotY(rotZ(p, rz), ry), rx);
}

struct Plane3D {
  Vec3 origin;
  Vec3 uAxis; // world unit vector * halfWidth? We keep unit axes + half sizes
  Vec3 vAxis;
  Vec3 normal;
  float halfW;
  float halfH;

  inline bool intersect(const Vec3& ro, const Vec3& rd, float& outU, float& outV, float& outT) const {
    float denom = dot3(normal, rd);
    if (std::fabs(denom) < 1e-6f) return false;
    float t = dot3(sub3(origin, ro), normal) / denom;
    if (t <= 0.0f) return false;
    Vec3 hit = sub3(add3(ro, mul3(rd, t)), origin);
    float lx = dot3(hit, uAxis);
    float ly = dot3(hit, vAxis);
    if (std::fabs(lx) > halfW || std::fabs(ly) > halfH) return false;
    outU = lx / (2.0f * halfW) + 0.5f;
    outV = ly / (2.0f * halfH) + 0.5f;
    outT = t;
    return true;
  }
};

struct LivingUniforms {
  const SceneDef* scene;
  float uTime;
  float uZoom;
  float uPanX, uPanY;
  float uWhipX, uWhipY;
  float uDarkness;
};

static inline Vec3 shadeLivingPixel(const LivingUniforms& u, float vUvX, float vUvY) {
  const SceneDef& sc = *u.scene;
  const float safeZoom = std::max(u.uZoom, 1.055f + std::hypot(u.uPanX, u.uPanY) * 1.15f);
  const float dyH = (vUvY - 0.54f) / 0.25f;
  const float horizonWeight = std::exp(-dyH * dyH);
  const float depthScale = lerpf(1.14f, 0.72f, horizonWeight);
  const float uvx = clampf((vUvX - 0.5f) / safeZoom + sc.focusX + u.uPanX * depthScale, 0.002f, 0.998f);
  const float uvy = clampf((vUvY - 0.5f) / safeZoom + sc.focusY + u.uPanY * depthScale, 0.002f, 0.998f);

  Vec3 col = sc.img.sampleBilinear(uvx, uvy);

  // Whip velocity streak
  const float whipMag = std::hypot(u.uWhipX, u.uWhipY);
  if (whipMag > 0.0008f) {
    Vec3 c1 = sc.img.sampleBilinear(clampf(uvx - u.uWhipX * 0.45f, 0.002f, 0.998f),
                                    clampf(uvy - u.uWhipY * 0.45f, 0.002f, 0.998f));
    Vec3 c2 = sc.img.sampleBilinear(clampf(uvx + u.uWhipX * 0.45f, 0.002f, 0.998f),
                                    clampf(uvy + u.uWhipY * 0.45f, 0.002f, 0.998f));
    float mixAmt = smoothstep(0.0008f, 0.009f, whipMag) * 0.65f;
    col.x = lerpf(col.x, col.x * 0.44f + (c1.x + c2.x) * 0.28f, mixAmt);
    col.y = lerpf(col.y, col.y * 0.44f + (c1.y + c2.y) * 0.28f, mixAmt);
    col.z = lerpf(col.z, col.z * 0.44f + (c1.z + c2.z) * 0.28f, mixAmt);
  }

  // 2. Strict water-only animation
  if (sc.waterLine > 0.01f && uvy < sc.waterLine) {
    float regionMask = sc.waterEllipse
                           ? ellipseMask(uvx, uvy, sc.wb[0], sc.wb[1], sc.wb[2], sc.wb[3])
                           : rectMask(uvx, uvy, sc.wb[0], sc.wb[1], sc.wb[2], sc.wb[3], 0.045f);
    if (regionMask > 0.01f) {
      float waterPos = clampf((sc.wb[3] - uvy) / std::max(0.08f, sc.wb[3] - sc.wb[2]), 0.0f, 1.0f);
      float waterTone = isWaterColor(col);
      float topEdge = smoothstep(sc.wb[3], sc.wb[3] - 0.045f, uvy);
      float surfaceMask = regionMask * topEdge * waterTone;

      if (surfaceMask > 0.02f) {
        float perspY = std::pow(waterPos, 0.68f) * 12.5f;
        float perspX = (uvx - 0.5f) * lerpf(14.0f, 6.0f, waterPos);

        float nA = fbm((perspX * 0.9f - u.uTime * 0.36f) * 1.2f, (perspY * 1.4f - u.uTime * 0.66f) * 1.2f);
        float nB = noise2((perspX * 1.25f + u.uTime * 0.3f) * 1.7f, (perspY * 1.95f + u.uTime * 0.44f) * 1.7f);
        float bandWave = std::sin(perspY * 6.4f - u.uTime * 1.95f + nA * 2.8f) * 0.55f +
                         std::cos(perspX * 3.2f + perspY * 3.8f + u.uTime * 1.45f - nB * 2.1f) * 0.45f;

        float ampScale = lerpf(0.4f, 1.0f, waterPos) * surfaceMask;
        float rx = clampf(uvx + (bandWave * 0.0023f + (nA - 0.5f) * 0.0018f) * ampScale, 0.002f, 0.998f);
        float ry = clampf(uvy + ((nB - 0.5f) * 0.001f +
                                 std::sin(perspY * 8.2f - u.uTime * 2.1f + perspX * 1.9f) * 0.00055f) *
                                    ampScale,
                          0.002f, 0.998f);
        Vec3 rip = sc.img.sampleBilinear(rx, ry);
        float sampleIsWater = isWaterColor(rip);
        float wBlend = 0.92f * surfaceMask * sampleIsWater;
        col.x = lerpf(col.x, rip.x, wBlend);
        col.y = lerpf(col.y, rip.y, wBlend);
        col.z = lerpf(col.z, rip.z, wBlend);

        float dx = std::cos(perspX * 3.2f + perspY * 3.8f + u.uTime * 1.45f - nB * 2.1f) * 0.5f + (nA - nB);
        float dy = std::cos(perspY * 6.4f - u.uTime * 1.95f + nA * 2.8f);
        float sdx = sc.sunX - uvx;
        float sdy = std::max(0.18f, sc.sunY - uvy);
        float sl = std::hypot(sdx, sdy);
        sdx /= sl;
        sdy /= sl;
        float gx = dx * 0.7f, gy = dy;
        float gl = std::max(1e-4f, std::hypot(gx, gy));
        gx /= gl;
        gy /= gl;
        float glint = smoothstep(0.36f, 0.94f, gx * sdx + gy * sdy);
        float ridgeBase = std::max(0.0f, bandWave * 0.5f + 0.5f);
        float ridge = ridgeBase * ridgeBase * ridgeBase * ridgeBase;
        float horizBoost = smoothstep(0.4f, 0.0f, std::fabs(uvx - sc.sunX));
        float sheen = (ridge * 0.1f + glint * ridge * (0.14f + 0.16f * horizBoost)) * surfaceMask;
        col.x += lerpf(sc.sunColor.x, 0.86f, 0.35f) * sheen;
        col.y += lerpf(sc.sunColor.y, 0.96f, 0.35f) * sheen;
        col.z += lerpf(sc.sunColor.z, 1.0f, 0.35f) * sheen;

        float cA = fbm(perspX * 1.5f + u.uTime * 0.28f, perspY * 1.8f - u.uTime * 0.4f);
        float cB = fbm(perspX * 1.7f - u.uTime * 0.24f, perspY * 1.6f + u.uTime * 0.34f);
        float causticWeb = std::pow(std::max(0.0f, 1.0f - std::fabs(cA - cB) * 3.2f), 3.4f);
        float clarityMask = smoothstep(0.03f, 0.16f, col.z - col.x);
        float cw = causticWeb * surfaceMask * (0.04f + 0.14f * clarityMask);
        col.x += lerpf(0.45f, sc.sunColor.x, 0.25f) * cw;
        col.y += lerpf(0.94f, sc.sunColor.y, 0.25f) * cw;
        col.z += lerpf(1.0f, sc.sunColor.z, 0.25f) * cw;

        float trough = std::pow(std::max(0.0f, 0.5f - bandWave * 0.5f), 2.8f);
        float tScale = 1.0f - trough * surfaceMask * 0.06f;
        col.x *= tScale;
        col.y *= tScale;
        col.z *= tScale;
      }
    }
  }

  // 3. Waterfall cascade & rolling base splash foam
  if (sc.hasWf) {
    float wfBox = rectMask(uvx, uvy, sc.wf[0], sc.wf[1], sc.wf[2], sc.wf[3], 0.022f);
    if (wfBox > 0.01f) {
      float isAqua = smoothstep(0.008f, 0.085f, col.z - col.x * 0.82f) * smoothstep(0.14f, 0.4f, col.z);
      float wfMask = wfBox * isAqua;
      if (wfMask > 0.02f) {
        float scrollA = fractf(uvy * 4.4f + u.uTime * 0.85f);
        float scrollB = fractf(uvy * 7.2f + u.uTime * 1.28f + 0.35f);
        float wfNoise = fbm(uvx * 22.0f, uvy * 9.0f + u.uTime * 2.1f);
        float streak = smoothstep(0.38f, 0.92f,
                                  std::sin(uvx * 130.0f + std::sin(uvy * 26.0f + u.uTime * 1.5f) * 1.3f)) *
                       (0.48f + 0.52f * std::sin((scrollA + scrollB) * 6.2831f));
        float addWf = (streak * 0.26f + wfNoise * 0.12f) * wfMask;
        col.x += 0.55f * addWf;
        col.y += 0.94f * addWf;
        col.z += 1.0f * addWf;

        float dyS = (uvy - sc.wf[2]) / 0.048f;
        float splashBand = std::exp(-dyS * dyS);
        float foam = fbm(uvx * 38.0f + std::sin(u.uTime * 1.4f), u.uTime * 2.6f);
        float sp = splashBand * smoothstep(0.28f, 0.78f, foam) * wfBox * 0.34f;
        col.x += 0.82f * sp;
        col.y += 0.98f * sp;
        col.z += 1.0f * sp;
      }
    }
  }

  // 4. Foliage breeze shimmer & dappled sunlight (reject lavender/pink sky clouds)
  float notSkyCloud = 1.0f - smoothstep(0.42f, 0.66f, col.z);
  float isLeaf = clampf(
      smoothstep(0.045f, 0.14f, col.y - std::max(col.x, col.z) * 0.92f) +
          smoothstep(0.06f, 0.18f, col.x - col.y) * smoothstep(0.48f, 0.74f, col.x) * notSkyCloud * 0.75f,
      0.0f, 1.0f);
  if (isLeaf > 0.03f && (sc.waterLine <= 0.01f || uvy > sc.waterLine * 0.96f)) {
    float tipRustle = std::sin(uvx * 76.0f + uvy * 62.0f - u.uTime * 2.3f);
    Vec3 lc = sc.img.sampleBilinear(clampf(uvx + tipRustle * 0.0004f * isLeaf, 0.002f, 0.998f),
                                    clampf(uvy + tipRustle * 0.0002f * isLeaf, 0.002f, 0.998f));
    float lBlend = 0.7f * isLeaf;
    col.x = lerpf(col.x, lc.x, lBlend);
    col.y = lerpf(col.y, lc.y, lBlend);
    col.z = lerpf(col.z, lc.z, lBlend);

    float dapple = std::sin(uvx * 17.0f - u.uTime * 1.25f + uvy * 9.5f) *
                   std::cos(uvy * 22.0f + u.uTime * 0.9f);
    if (dapple > 0.0f) {
      float dm = isLeaf * dapple * 0.055f;
      col.x += sc.sunColor.x * dm;
      col.y += sc.sunColor.y * dm;
      col.z += sc.sunColor.z * dm;
    }
  }

  // 5. Warm lantern / candle flicker
  float warmMask = smoothstep(0.7f, 0.92f, col.x) *
                   smoothstep(0.3f, 0.58f, col.y) *
                   (1.0f - smoothstep(0.38f, 0.68f, col.z));
  if (warmMask > 0.001f) {
    float warmBreath = 0.5f + 0.5f * std::sin(u.uTime * 3.8f + uvx * 20.0f);
    float wm = warmMask * (0.045f + warmBreath * 0.065f);
    col.x += wm;
    col.y += 0.68f * wm;
    col.z += 0.24f * wm;
  }

  // 6. Breathing solar corona & sweeping volumetric sunbeams
  float sunDx = uvx - sc.sunX;
  float sunDy = uvy - sc.sunY;
  float sunDist = std::hypot(sunDx, sunDy);
  float sunBreath = 0.86f + 0.14f * std::sin(u.uTime * 1.25f);
  float sunCorona = std::exp(-sunDist * 4.2f) * sc.sunGlowStrength * sunBreath;
  col.x += sc.sunColor.x * sunCorona;
  col.y += sc.sunColor.y * sunCorona;
  col.z += sc.sunColor.z * sunCorona;

  float rc = std::cos(sc.rayAngle), rs = std::sin(sc.rayAngle);
  float rotRx = sunDx * rc - sunDy * rs;
  float rotRy = sunDx * rs + sunDy * rc;
  float rayA = 0.5f + 0.5f * std::sin(rotRx * 19.0f - u.uTime * 0.44f);
  float rayB = 0.5f + 0.5f * std::cos(rotRx * 29.0f + u.uTime * 0.28f);
  float raySmooth = std::pow(rayA * 0.65f + rayB * 0.35f, 2.3f) *
                    std::exp(-sunDist * 1.8f) *
                    smoothstep(-0.32f, 0.25f, -rotRy);
  float rAmt = raySmooth * sc.rayStrength;
  col.x += sc.sunColor.x * rAmt;
  col.y += sc.sunColor.y * rAmt;
  col.z += sc.sunColor.z * rAmt;

  // 7. Gentle drifting valley mist
  if (sc.mistStrength > 0.01f) {
    float mistNoise = fbm(vUvX * 3.4f - u.uTime * 0.052f, vUvY * 4.2f + u.uTime * 0.01f);
    float dm = (vUvY - sc.mistHeight) / 0.16f;
    float mistBand = std::exp(-dm * dm);
    float mMix = mistNoise * mistBand * sc.mistStrength;
    col.x = lerpf(col.x, lerpf(col.x, sc.mistColor.x, 0.45f) + sc.mistColor.x * 0.12f, mMix);
    col.y = lerpf(col.y, lerpf(col.y, sc.mistColor.y, 0.45f) + sc.mistColor.y * 0.12f, mMix);
    col.z = lerpf(col.z, lerpf(col.z, sc.mistColor.z, 0.45f) + sc.mistColor.z * 0.12f, mMix);
  }

  // 8. Soft edge vignette & outro fade
  float vig = smoothstep(1.12f, 0.44f, std::hypot(vUvX - 0.5f, vUvY - 0.5f) * 1.16f);
  float vf = lerpf(0.93f, 1.0f, vig) * (1.0f - clampf(u.uDarkness, 0.0f, 1.0f));
  col.x = clampf(col.x * vf, 0.0f, 1.0f);
  col.y = clampf(col.y * vf, 0.0f, 1.0f);
  col.z = clampf(col.z * vf, 0.0f, 1.0f);
  return col;
}

// --- Distant voxel birds overlay matching LivingSceneEngine.buildDistantBirds ---
static void drawDistantBirds(uint8_t* frameRgb, int w, int h, const SceneDef& sc,
                             const std::vector<BirdInit>& birds, float t, float darkness,
                             float panX, float panY) {
  if (sc.birdCount <= 0) return;
  float vis = std::max(0.0f, 1.0f - darkness);
  if (vis <= 0.01f) return;
  float alpha = 0.62f * vis;
  const float br = 0x1e / 255.0f, bg = 0x29 / 255.0f, bb = 0x3b / 255.0f;
  const float birdSpan = 10.5f;
  const float tanHalfFov = std::tan((42.0f * PI / 180.0f) * 0.5f);
  const float aspect = 16.0f / 9.0f;
  const float camZ = 6.0f;

  auto project = [&](const Vec3& wp, float& sx, float& sy) {
    float dz = camZ - wp.z;
    if (dz <= 0.1f) return false;
    float ny = wp.y / (dz * tanHalfFov);
    float nx = wp.x / (dz * tanHalfFov * aspect);
    sx = (nx * 0.5f + 0.5f) * w;
    sy = (0.5f - ny * 0.5f) * h;
    return true;
  };

  auto blendTri = [&](float x0, float y0, float x1, float y1, float x2, float y2) {
    int minX = std::max(0, static_cast<int>(std::floor(std::min({x0, x1, x2}))));
    int maxX = std::min(w - 1, static_cast<int>(std::ceil(std::max({x0, x1, x2}))));
    int minY = std::max(0, static_cast<int>(std::floor(std::min({y0, y1, y2}))));
    int maxY = std::min(h - 1, static_cast<int>(std::ceil(std::max({y0, y1, y2}))));
    float area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (std::fabs(area) < 0.01f) return;
    float invA = 1.0f / area;
    for (int y = minY; y <= maxY; y++) {
      for (int x = minX; x <= maxX; x++) {
        float px = x + 0.5f, py = y + 0.5f;
        float w0 = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) * invA;
        float w1 = ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) * invA;
        float w2 = 1.0f - w0 - w1;
        if (w0 >= 0.0f && w1 >= 0.0f && w2 >= 0.0f) {
          uint8_t* p = &frameRgb[(static_cast<size_t>(y) * w + x) * 3];
          p[0] = static_cast<uint8_t>(clampf(lerpf(p[0], br * 255.0f, alpha), 0.0f, 255.0f));
          p[1] = static_cast<uint8_t>(clampf(lerpf(p[1], bg * 255.0f, alpha), 0.0f, 255.0f));
          p[2] = static_cast<uint8_t>(clampf(lerpf(p[2], bb * 255.0f, alpha), 0.0f, 255.0f));
        }
      }
    }
  };

  auto drawQuad = [&](const Vec3& p0, const Vec3& p1, const Vec3& p2, const Vec3& p3) {
    float sx0, sy0, sx1, sy1, sx2, sy2, sx3, sy3;
    if (!project(p0, sx0, sy0) || !project(p1, sx1, sy1) ||
        !project(p2, sx2, sy2) || !project(p3, sx3, sy3)) return;
    blendTri(sx0, sy0, sx1, sy1, sx2, sy2);
    blendTri(sx0, sy0, sx2, sy2, sx3, sy3);
  };

  for (int i = 0; i < sc.birdCount && i < static_cast<int>(birds.size()); i++) {
    const BirdInit& b = birds[i];
    float travel = t * b.speed * b.direction;
    float modVal = std::fmod(b.baseX + travel, birdSpan);
    if (modVal < 0.0f) modVal += birdSpan;
    float bx = modVal - birdSpan * 0.5f - panX * 16.0f;
    float by = b.baseY + std::sin(t * 0.85f + b.phase) * 0.11f - panY * 12.0f;
    float ry = b.direction > 0.0f ? 0.35f : -0.35f;
    float rx = 0.24f;
    float flap = std::sin(t * b.flapSpeed + b.phase) * 0.5f;

    auto toWorld = [&](Vec3 p) {
      Vec3 r = rotX(rotY(p, ry), rx);
      return Vec3{r.x + bx, r.y + by, r.z + b.z};
    };

    // Body strip
    drawQuad(toWorld({-0.024f, -0.009f, 0}), toWorld({0.024f, -0.009f, 0}),
             toWorld({0.024f, 0.009f, 0}), toWorld({-0.024f, 0.009f, 0}));
    // Left wing
    auto lw = [&](float lx, float ly) {
      Vec3 p = rotZ({lx, ly, 0}, -flap);
      return toWorld({p.x - 0.015f, p.y, p.z});
    };
    drawQuad(lw(-0.062f, -0.008f), lw(0.0f, -0.008f), lw(0.0f, 0.008f), lw(-0.062f, 0.008f));
    // Right wing
    auto rw = [&](float lx, float ly) {
      Vec3 p = rotZ({lx, ly, 0}, flap);
      return toWorld({p.x + 0.015f, p.y, p.z});
    };
    drawQuad(rw(0.0f, -0.008f), rw(0.062f, -0.008f), rw(0.062f, 0.008f), rw(0.0f, 0.008f));
  }
}

static void computeFrameParams(const std::vector<SceneDef>& scenes, float t,
                               int& outSceneIdx, float& outZoom, float& outPanX, float& outPanY,
                               float& outWhipX, float& outWhipY, float& outDarkness) {
  int idx = 0;
  for (int i = 0; i < static_cast<int>(scenes.size()); i++) {
    if (t >= scenes[i].startTime && t < scenes[i].endTime) {
      idx = i;
      break;
    }
    if (i == static_cast<int>(scenes.size()) - 1) idx = i;
  }
  outSceneIdx = idx;
  const SceneDef& sc = scenes[idx];
  float span = std::max(0.001f, sc.endTime - sc.startTime);
  float localT = clampf(t - sc.startTime, 0.0f, span);
  float p = easeInOutSine(localT / span);
  float timeToNext = std::max(0.0f, sc.endTime - t);

  outZoom = lerpf(sc.zoomStart, sc.zoomEnd, p);
  outPanX = sc.panX * (p - 0.5f) * 2.0f;
  outPanY = sc.panY * (p - 0.5f) * 2.0f;
  outWhipX = 0.0f;
  outWhipY = 0.0f;

  if (idx > 0) {
    float entryEase = (idx == 1) ? 0.0f : std::exp(-localT * 11.5f);
    float exitEase = timeToNext < 0.085f ? std::pow(1.0f - timeToNext / 0.085f, 2.2f) : 0.0f;
    float whipEnergy = entryEase + exitEase;
    outZoom += 0.036f * entryEase + 0.018f * exitEase;
    switch (sc.transitionStyle) {
      case 0: // dolly-in
        outZoom += 0.032f * entryEase + 0.016f * exitEase;
        outWhipX = 0.005f * whipEnergy;
        break;
      case 1: // slide-left
        outPanX += 0.032f * entryEase - 0.016f * exitEase;
        outWhipX = -0.011f * whipEnergy;
        break;
      case 2: // slide-right
        outPanX -= 0.032f * entryEase - 0.016f * exitEase;
        outWhipX = 0.011f * whipEnergy;
        break;
      case 3: // slide-up
        outPanY -= 0.026f * entryEase - 0.013f * exitEase;
        outWhipY = 0.009f * whipEnergy;
        break;
    }
  }

  outDarkness = (t > MONTAGE_DURATION - 0.85f)
                    ? std::min(1.0f, (t - (MONTAGE_DURATION - 0.85f)) / 0.8f)
                    : 0.0f;
}

static inline Vec3 samplePortalRgb(const uint8_t* portalRgb, int pw, int ph, float u, float v) {
  float x = clampf(u, 0.0f, 1.0f) * (pw - 1);
  float y = clampf(1.0f - v, 0.0f, 1.0f) * (ph - 1);
  int x0 = static_cast<int>(x), y0 = static_cast<int>(y);
  int x1 = std::min(x0 + 1, pw - 1), y1 = std::min(y0 + 1, ph - 1);
  float fx = x - x0, fy = y - y0;
  auto px = [&](int ix, int iy, int c) { return portalRgb[(static_cast<size_t>(iy) * pw + ix) * 3 + c]; };
  constexpr float inv = 1.0f / 255.0f;
  float w00 = (1.0f - fx) * (1.0f - fy), w10 = fx * (1.0f - fy), w01 = (1.0f - fx) * fy, w11 = fx * fy;
  return {
      (px(x0, y0, 0) * w00 + px(x1, y0, 0) * w10 + px(x0, y1, 0) * w01 + px(x1, y1, 0) * w11) * inv,
      (px(x0, y0, 1) * w00 + px(x1, y0, 1) * w10 + px(x0, y1, 1) * w01 + px(x1, y1, 1) * w11) * inv,
      (px(x0, y0, 2) * w00 + px(x1, y0, 2) * w10 + px(x0, y1, 2) * w01 + px(x1, y1, 2) * w11) * inv,
  };
}

static inline void compositeOver(Vec3& dst, const Vec3& src, float srcAlpha) {
  dst.x = dst.x * (1.0f - srcAlpha) + src.x * srcAlpha;
  dst.y = dst.y * (1.0f - srcAlpha) + src.y * srcAlpha;
  dst.z = dst.z * (1.0f - srcAlpha) + src.z * srcAlpha;
}

static bool parseConfig(const std::string& path, std::vector<SceneDef>& scenes) {
  std::ifstream ifs(path);
  if (!ifs) return false;
  int n = 0;
  if (!(ifs >> n) || n <= 0) return false;
  scenes.clear();
  scenes.reserve(n);
  for (int i = 0; i < n; i++) {
    SceneDef sc;
    int wEll = 0, hasWf = 0;
    if (!(ifs >> sc.id >> sc.startTime >> sc.endTime >> sc.imgW >> sc.imgH >> sc.rgbPath >>
          sc.waterLine >> sc.wb[0] >> sc.wb[1] >> sc.wb[2] >> sc.wb[3] >> wEll >>
          hasWf >> sc.wf[0] >> sc.wf[1] >> sc.wf[2] >> sc.wf[3] >>
          sc.sunX >> sc.sunY >> sc.sunColor.x >> sc.sunColor.y >> sc.sunColor.z >>
          sc.mistColor.x >> sc.mistColor.y >> sc.mistColor.z >>
          sc.mistHeight >> sc.mistStrength >> sc.rayAngle >> sc.rayStrength >> sc.sunGlowStrength >>
          sc.focusX >> sc.focusY >> sc.panX >> sc.panY >> sc.zoomStart >> sc.zoomEnd >>
          sc.birdCount >> sc.transitionStyle)) {
      return false;
    }
    sc.waterEllipse = (wEll != 0);
    sc.hasWf = (hasWf != 0);
    if (!sc.img.loadRawRgb24(sc.rgbPath, sc.imgW, sc.imgH)) {
      std::cerr << "Failed to load raw RGB: " << sc.rgbPath << "\n";
      return false;
    }
    scenes.push_back(std::move(sc));
  }
  return true;
}

template <typename Fn>
static void parallelRows(int height, int numThreads, Fn&& fn) {
  if (numThreads <= 1 || height < 64) {
    fn(0, height);
    return;
  }
  std::vector<std::thread> threads;
  threads.reserve(numThreads - 1);
  int chunk = (height + numThreads - 1) / numThreads;
  for (int ti = 0; ti < numThreads - 1; ti++) {
    int y0 = ti * chunk;
    int y1 = std::min(height, y0 + chunk);
    if (y0 >= y1) break;
    threads.emplace_back(fn, y0, y1);
  }
  int lastY0 = (numThreads - 1) * chunk;
  if (lastY0 < height) fn(lastY0, height);
  for (auto& th : threads) th.join();
}

int main(int argc, char** argv) {
  if (argc < 5) {
    std::cerr << "Usage: living_render <width> <height> <fps> <config_path>\n";
    return 1;
  }
  const int W = std::atoi(argv[1]);
  const int H = std::atoi(argv[2]);
  const int FPS = std::atoi(argv[3]);
  const std::string cfgPath = argv[4];
  if (W <= 0 || H <= 0 || FPS <= 0) return 1;

  std::vector<SceneDef> scenes;
  if (!parseConfig(cfgPath, scenes)) {
    std::cerr << "Invalid config file\n";
    return 1;
  }
  const auto birds = makeBirds();
  const int numThreads = static_cast<int>(std::min(4u, std::max(1u, std::thread::hardware_concurrency())));

  // Prebuild intro textures identical to minecraftIntro.ts
  const RGBAImage frameTex = buildFrameTexture();
  const RGBAImage notchTex = buildNotchTexture();
  const RGBAImage arrowsTex = buildArrowsTexture();
  float titleAspect = 1.0f, subAspect = 1.0f;
  const RGBAImage titleTex = buildTextTexture("ROTATE YOUR PHONE", titleAspect);
  const RGBAImage subTex = buildTextTexture("FOR BETTER EXPERIENCE", subAspect);

  const int totalFrames = static_cast<int>(std::ceil(MONTAGE_DURATION * FPS));
  const float aspect = 16.0f / 9.0f;
  const float tanHalfIntroFov = std::tan((INTRO_FOV_DEG * PI / 180.0f) * 0.5f);
  const float exactFillCamZ = SCREEN_Z + (SCREEN_H * 0.5f) / tanHalfIntroFov;

  // Portal render buffer for intro Scene 1 live feed
  const int PW = std::min(W, 960);
  const int PH = std::min(H, 540);
  std::vector<uint8_t> portalRgb(static_cast<size_t>(PW) * PH * 3);
  std::vector<uint8_t> frameRgb(static_cast<size_t>(W) * H * 3);

  std::setvbuf(stdout, nullptr, _IOFBF, 4 * 1024 * 1024);

  for (int fi = 0; fi < totalFrames; fi++) {
    const float t = static_cast<float>(fi) / FPS;

    if (t < INTRO_END && scenes.size() >= 2) {
      // 1. Render LIVE animated Scene 1 inside the iPhone 12 screen portal
      const SceneDef& s1 = scenes[1];
      const LivingUniforms pu{&s1, t, s1.zoomStart, -s1.panX, -s1.panY, 0.0f, 0.0f, 0.0f};
      parallelRows(PH, numThreads, [&](int y0, int y1) {
        for (int y = y0; y < y1; y++) {
          float vUvY = 1.0f - (y + 0.5f) / PH;
          uint8_t* row = &portalRgb[static_cast<size_t>(y) * PW * 3];
          for (int x = 0; x < PW; x++) {
            float vUvX = (x + 0.5f) / PW;
            Vec3 c = shadeLivingPixel(pu, vUvX, vUvY);
            row[x * 3 + 0] = static_cast<uint8_t>(c.x * 255.0f + 0.5f);
            row[x * 3 + 1] = static_cast<uint8_t>(c.y * 255.0f + 0.5f);
            row[x * 3 + 2] = static_cast<uint8_t>(c.z * 255.0f + 0.5f);
          }
        }
      });
      drawDistantBirds(portalRgb.data(), PW, PH, s1, birds, t, 0.0f, -s1.panX, -s1.panY);

      // 2. Exact minecraftIntro.ts choreography
      float fadeIn = easeOutQuint(t / 0.5f);
      float posY = 0.0f, rotZ = 0.0f;
      float rotY = -0.14f * (1.0f - std::min(1.0f, t / 0.5f));
      float rotX = 0.04f;
      float scale = lerpf(0.86f, 1.0f, fadeIn);
      float camZ = 5.15f;

      if (t >= 0.5f && t < 1.85f) {
        float p = easeInOutQuint((t - 0.5f) / 1.35f);
        rotZ = lerpf(0.0f, PI * 0.5f, p);
        rotY = std::sin(p * PI) * 0.14f;
        rotX = 0.04f + std::sin(p * PI) * 0.04f;
        scale = 1.0f + std::sin(p * PI) * 0.03f;
      } else if (t >= 1.85f && t < 3.15f) {
        rotZ = PI * 0.5f;
        posY = std::sin((t - 1.85f) * 1.65f) * 0.018f;
        rotY = std::sin((t - 1.85f) * 1.1f) * 0.02f;
        rotX = 0.012f * std::cos((t - 1.85f) * 1.35f);
      } else if (t >= 3.15f) {
        float p = easeInOutCubic((t - 3.15f) / (INTRO_END - 3.15f));
        float settle = 1.0f - std::min(1.0f, (t - 3.15f) / 0.35f);
        rotZ = PI * 0.5f;
        rotY = std::sin((t - 1.85f) * 1.1f) * 0.02f * settle;
        rotX = 0.012f * std::cos((t - 1.85f) * 1.35f) * settle;
        posY = std::sin((t - 1.85f) * 1.65f) * 0.018f * settle;
        float startDist = 5.15f - SCREEN_Z;
        float exactDist = exactFillCamZ - SCREEN_Z;
        float zoomFactor = lerpf(exactDist / startDist, 1.0f, p);
        camZ = SCREEN_Z + exactDist / zoomFactor;
      }

      float bezelOut = 1.0f - smoothstep(3.25f, 4.1f, t);
      float frameOpacity = fadeIn * bezelOut;
      float screenOpacity = fadeIn;
      float screenAwake = smoothstep(1.0f, 2.2f, t);
      float screenBright = lerpf(0.22f, 1.0f, screenAwake);
      float pixelMix = 1.0f - smoothstep(3.2f, 4.5f, t);
      float cornerMix = 1.0f - smoothstep(3.4f, 4.35f, t);
      float bgGlow = screenAwake;
      float bgFade = 1.0f - smoothstep(4.05f, 4.82f, t);

      float arrowOpacity = smoothstep(0.42f, 0.78f, t) * (1.0f - smoothstep(1.68f, 2.05f, t)) * 0.92f;
      float arrowRotZ = std::max(0.0f, t - 0.45f) * 0.42f;
      float zoomFade = 1.0f - smoothstep(3.0f, 3.6f, t);
      float titleOpacity = smoothstep(0.35f, 0.85f, t) * zoomFade;
      float subOpacity = smoothstep(1.55f, 2.1f, t) * zoomFade;

      auto makePhonePlane = [&](float lx, float ly, float lz, float hw, float hh, float localRotZ) {
        Vec3 o = add3({0, posY, 0}, mul3(applyEulerXYZ({lx, ly, lz}, rotX, rotY, rotZ), scale));
        Vec3 ux = applyEulerXYZ(Vec3{std::cos(localRotZ), std::sin(localRotZ), 0}, rotX, rotY, rotZ);
        Vec3 vy = applyEulerXYZ(Vec3{-std::sin(localRotZ), std::cos(localRotZ), 0}, rotX, rotY, rotZ);
        Vec3 n = norm3(cross3(ux, vy));
        return Plane3D{o, norm3(ux), norm3(vy), n, hw * scale, hh * scale};
      };

      const Plane3D framePlane = makePhonePlane(0, 0, 0.012f, 1.055f * 0.5f, 1.835f * 0.5f, 0.0f);
      const Plane3D screenPlane = makePhonePlane(0, 0, SCREEN_Z, SCREEN_W * 0.5f, SCREEN_H * 0.5f, -PI * 0.5f);
      const Plane3D notchPlane = makePhonePlane(0, 0.835f, SCREEN_Z + 0.005f, 0.46f * 0.5f, 0.105f * 0.5f, 0.0f);

      const Plane3D arrowsPlane{
          {0, 0, 0.16f},
          {std::cos(arrowRotZ), std::sin(arrowRotZ), 0},
          {-std::sin(arrowRotZ), std::cos(arrowRotZ), 0},
          {0, 0, 1},
          3.25f * 0.5f,
          3.25f * 0.5f,
      };
      const float titleH = 0.28f;
      const Plane3D titlePlane{{0, 1.24f, 0.08f}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1}, titleH * titleAspect * 0.5f, titleH * 0.5f};
      const float subH = 0.22f;
      const Plane3D subPlane{{0, -1.2f, 0.08f}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1}, subH * subAspect * 0.5f, subH * 0.5f};

      const Vec3 ro{0, 0, camZ};
      parallelRows(H, numThreads, [&](int y0, int y1) {
        for (int y = y0; y < y1; y++) {
          float vUvY = 1.0f - (y + 0.5f) / H;
          float ndcY = vUvY * 2.0f - 1.0f;
          uint8_t* row = &frameRgb[static_cast<size_t>(y) * W * 3];
          for (int x = 0; x < W; x++) {
            float vUvX = (x + 0.5f) / W;
            float ndcX = vUvX * 2.0f - 1.0f;

            // Smooth neutral-gray studio backdrop
            float cx = (vUvX - 0.5f) * 1.77f;
            float cy = (vUvY - 0.5f);
            float dist = std::hypot(cx, cy);
            float bm = smoothstep(0.08f, 0.92f, dist);
            float gBoost = std::exp(-dist * 2.8f) * bgGlow;
            Vec3 col{
                (lerpf(0.115f, 0.036f, bm) + 0.032f * gBoost) * bgFade,
                (lerpf(0.125f, 0.039f, bm) + 0.035f * gBoost) * bgFade,
                (lerpf(0.145f, 0.046f, bm) + 0.042f * gBoost) * bgFade,
            };

            Vec3 rd = norm3({ndcX * aspect * tanHalfIntroFov, ndcY * tanHalfIntroFov, -1.0f});
            float u, v, hitT;

            // 1. Rounded gray iPhone 12 bezel
            if (frameOpacity > 0.005f && framePlane.intersect(ro, rd, u, v, hitT)) {
              Vec3 tc;
              float ta;
              frameTex.sampleNearest(u, v, tc, ta);
              if (ta > 0.01f) compositeOver(col, tc, ta * frameOpacity);
            }

            // 2. Live animated Scene 1 portal with pixel-snapped rounded corners
            if (screenOpacity > 0.005f && screenPlane.intersect(ro, rd, u, v, hitT)) {
              float pixUx = (std::floor(u * 64.0f) + 0.5f) / 64.0f;
              float pixUy = (std::floor(v * 36.0f) + 0.5f) / 36.0f;
              float spx = (lerpf(u, pixUx, 0.72f) - 0.5f) * 1.76f;
              float spy = (lerpf(v, pixUy, 0.72f) - 0.5f) * 0.99f;
              float cornerR = 0.125f * cornerMix;
              float sd = roundedRectSdf(spx, spy, 0.88f, 0.495f, cornerR);
              float mask = (cornerMix > 0.001f) ? (sd <= 0.002f ? 1.0f : 0.0f) : 1.0f;
              if (mask > 0.0f) {
                Vec3 sharpC = samplePortalRgb(portalRgb.data(), PW, PH, u, v);
                Vec3 blockC = samplePortalRgb(portalRgb.data(), PW, PH, pixUx, pixUy);
                Vec3 sc{
                    lerpf(sharpC.x, blockC.x, pixelMix) * screenBright,
                    lerpf(sharpC.y, blockC.y, pixelMix) * screenBright,
                    lerpf(sharpC.z, blockC.z, pixelMix) * screenBright,
                };
                compositeOver(col, sc, screenOpacity * mask);
              }
            }

            // 3. Iconic wide iPhone 12 top notch
            if (frameOpacity > 0.005f && notchPlane.intersect(ro, rd, u, v, hitT)) {
              Vec3 tc;
              float ta;
              notchTex.sampleNearest(u, v, tc, ta);
              if (ta > 0.01f) compositeOver(col, tc, ta * frameOpacity);
            }

            // 4. Curved silver-gray pixel rotation arrows
            if (arrowOpacity > 0.005f && arrowsPlane.intersect(ro, rd, u, v, hitT)) {
              Vec3 tc;
              float ta;
              arrowsTex.sampleNearest(u, v, tc, ta);
              if (ta > 0.01f) compositeOver(col, tc, ta * arrowOpacity);
            }

            // 5. Pixel Typography
            if (titleOpacity > 0.005f && titlePlane.intersect(ro, rd, u, v, hitT)) {
              Vec3 tc;
              float ta;
              titleTex.sampleNearest(u, v, tc, ta);
              if (ta > 0.01f) compositeOver(col, tc, ta * titleOpacity);
            }
            if (subOpacity > 0.005f && subPlane.intersect(ro, rd, u, v, hitT)) {
              Vec3 tc;
              float ta;
              subTex.sampleNearest(u, v, tc, ta);
              if (ta > 0.01f) compositeOver(col, tc, ta * subOpacity);
            }

            row[x * 3 + 0] = static_cast<uint8_t>(clampf(col.x, 0.0f, 1.0f) * 255.0f + 0.5f);
            row[x * 3 + 1] = static_cast<uint8_t>(clampf(col.y, 0.0f, 1.0f) * 255.0f + 0.5f);
            row[x * 3 + 2] = static_cast<uint8_t>(clampf(col.z, 0.0f, 1.0f) * 255.0f + 0.5f);
          }
        }
      });
    } else {
      // Scenes 1..9: Exact beat-synced living shader + distant voxel birds
      int scIdx = 1;
      float zoom, panX, panY, whipX, whipY, darkness;
      computeFrameParams(scenes, t, scIdx, zoom, panX, panY, whipX, whipY, darkness);
      const SceneDef& sc = scenes[scIdx];
      const LivingUniforms lu{&sc, t, zoom, panX, panY, whipX, whipY, darkness};

      parallelRows(H, numThreads, [&](int y0, int y1) {
        for (int y = y0; y < y1; y++) {
          float vUvY = 1.0f - (y + 0.5f) / H;
          uint8_t* row = &frameRgb[static_cast<size_t>(y) * W * 3];
          for (int x = 0; x < W; x++) {
            float vUvX = (x + 0.5f) / W;
            Vec3 c = shadeLivingPixel(lu, vUvX, vUvY);
            row[x * 3 + 0] = static_cast<uint8_t>(c.x * 255.0f + 0.5f);
            row[x * 3 + 1] = static_cast<uint8_t>(c.y * 255.0f + 0.5f);
            row[x * 3 + 2] = static_cast<uint8_t>(c.z * 255.0f + 0.5f);
          }
        }
      });

      drawDistantBirds(frameRgb.data(), W, H, sc, birds, t, darkness, panX, panY);
    }

    size_t written = std::fwrite(frameRgb.data(), 1, frameRgb.size(), stdout);
    if (written != frameRgb.size()) {
      std::cerr << "Broken output pipe at frame " << fi << "\n";
      return 2;
    }

    if (fi % 10 == 0 || fi == totalFrames - 1) {
      std::fprintf(stderr, "FRAME %d %d\n", fi + 1, totalFrames);
      std::fflush(stderr);
    }
  }

  std::fflush(stdout);
  return 0;
}
