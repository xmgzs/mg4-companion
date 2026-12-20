// 程序化生成车模展示全景图（PPM P6），再用 ffmpeg 转 webp。
// 分辨率 2896x2172（上下两半各 1086），为旧版 2 倍；重做算法提升细节、消除锯齿与接缝。
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const W = 2896, H = 2172, HALF = H / 2;
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'viewer');

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
function mix(c1, c2, t) { return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)]; }
function hash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function noise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(xi + seed, yi + seed), b = hash(xi + 1 + seed, yi + seed);
  const c = hash(xi + seed, yi + 1 + seed), d = hash(xi + 1 + seed, yi + 1 + seed);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}
function fbm(x, y, seed, oct = 3) {
  let v = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { v += amp * noise(x * f, y * f, seed + i * 17); amp *= 0.5; f *= 2; }
  return v;
}

// 每个场景返回 [r,g,b]；near=true 为下半近景（地面占比大），false 为上半远景。
const scenes = {
  dusk(nx, ny, x, y, seed, near) {
    const horizon = near ? 0.82 : 0.56;
    const skyTop = hex('#241a3f'), skyMid = hex('#a8564f'), skyLow = hex('#f6b56e');
    let c;
    if (ny < horizon) {
      const t = clamp(ny / horizon, 0, 1);
      c = t < 0.5 ? mix(skyTop, skyMid, t * 2) : mix(skyMid, skyLow, (t - 0.5) * 2);
      const cloud = fbm(nx * 5, ny * 3, seed + 2, 4);
      const band = Math.exp(-Math.pow((ny - horizon * 0.55) * 6, 2));
      c = mix(c, hex('#f7c98a'), clamp((cloud - 0.5) * 2.2, 0, 1) * band * 0.5);
    } else {
      const t = clamp((ny - horizon) / (1 - horizon), 0, 1);
      c = mix(hex('#7a4a34'), hex('#2a1a2c'), t);
      const tex = fbm(nx * 12, ny * 8, seed + 9, 3) * 0.12;
      c = mix(c, hex('#1a101c'), tex);
    }
    const dx = (nx - 0.5) * 1.7, dy = (ny - horizon * 0.72) * 1.7;
    const d = Math.sqrt(dx * dx + dy * dy);
    c = mix(c, hex('#ffd98a'), Math.exp(-d * d * 10) * 0.7);
    c = mix(c, hex('#fff2c8'), (1 - smooth(0.045, 0.06, d)) * 0.9);
    if (!near) {
      for (let layer = 0; layer < 2; layer++) {
        const ridge = horizon - 0.12 + layer * 0.1 + fbm(nx * 4, seed + layer * 23, seed + 3 + layer * 11, 3) * 0.09;
        if (ny > ridge) c = mix(c, hex(layer ? '#3a2438' : '#5a3a48'), 0.75);
      }
    }
    return c;
  },
  blueprint(nx, ny) {
    const base = hex('#06152c');
    const g1 = Math.min(Math.abs(((nx * 20) % 1) - 0.5), Math.abs(((ny * 12) % 1) - 0.5)) * 2;
    const g2 = Math.min(Math.abs(((nx * 100) % 1) - 0.5), Math.abs(((ny * 60) % 1) - 0.5)) * 2;
    let c = mix(base, hex('#123a63'), clamp(1 - g1 * 22, 0, 1) * 0.5);
    c = mix(c, hex('#1a4a78'), clamp(1 - g2 * 40, 0, 1) * 0.18);
    const band = Math.exp(-Math.pow((ny - 0.5) * 9, 2));
    c = mix(c, hex('#2f80d0'), band * 0.45);
    if (ny > 0.78) c = mix(c, hex('#0e2f52'), (ny - 0.78) / 0.22 * 0.8);
    const axis = Math.exp(-Math.pow((nx - 0.5) * 180, 2)) + Math.exp(-Math.pow((ny - 0.5) * 180, 2));
    c = mix(c, hex('#5aa8e8'), clamp(axis, 0, 1) * 0.3);
    return c;
  },
  desert(nx, ny, x, y, seed, near) {
    const horizon = near ? 0.8 : 0.56;
    let c;
    if (ny < horizon) {
      const t = clamp(ny / horizon, 0, 1);
      c = mix(hex('#f0d9a8'), hex('#e8bd78'), t);
      const cloud = fbm(nx * 4, ny * 3, seed + 5, 3);
      c = mix(c, hex('#fff0cf'), clamp((cloud - 0.58) * 2, 0, 1) * 0.5);
      const sun = Math.exp(-Math.pow((nx - 0.5) * 7, 2) - Math.pow((ny - horizon * 0.55) * 9, 2));
      c = mix(c, hex('#fff6d8'), sun * 0.85);
    } else {
      const t = clamp((ny - horizon) / (1 - horizon), 0, 1);
      c = mix(hex('#d9a95c'), hex('#a9722f'), t);
      const ripple = fbm(nx * 20 + Math.sin(ny * 30) * 0.5, ny * 14, seed + 23, 3);
      c = mix(c, hex('#8a5b22'), ripple * 0.18);
    }
    if (!near) {
      for (let layer = 0; layer < 2; layer++) {
        const dune = horizon - 0.1 + layer * 0.08 + fbm(nx * 3, seed + layer * 31, seed + 11 + layer * 7, 3) * 0.09;
        if (ny > dune) c = mix(c, hex(layer ? '#a8732f' : '#c89551'), 0.7);
      }
    }
    return c;
  },
  ocean(nx, ny, x, y, seed, near) {
    const horizon = near ? 0.72 : 0.52;
    let c;
    if (ny < horizon) {
      const t = clamp(ny / horizon, 0, 1);
      c = mix(hex('#3b7fd0'), hex('#cfe6f5'), t);
      const cloud = fbm(nx * 5, ny * 4, seed, 5);
      const cm = clamp((cloud - 0.52) * 2.6, 0, 1) * smooth(0.02, 0.18, horizon - ny);
      c = mix(c, hex('#ffffff'), cm * 0.85);
    } else {
      const t = clamp((ny - horizon) / (1 - horizon), 0, 1);
      c = mix(hex('#3a86b8'), hex('#123a5c'), t);
      const wave = fbm(nx * 26, ny * 16, seed + 7, 4);
      c = mix(c, hex('#0c2a42'), wave * 0.22);
      const glint = Math.exp(-Math.pow((nx - 0.5) * 4, 2)) * Math.exp(-Math.pow((ny - horizon - 0.03) * 14, 2));
      c = mix(c, hex('#d8ecff'), glint * 0.5);
    }
    return c;
  },
  city(nx, ny, x, y, seed, near) {
    const horizon = near ? 0.82 : 0.56;
    let c = mix(hex('#080e20'), hex('#1b2c4c'), clamp(ny / horizon, 0, 1));
    if (ny < horizon * 0.75) {
      const s = hash(Math.floor(nx * 1400), Math.floor(ny * 900));
      if (s > 0.9975) c = mix(c, hex('#dfe8ff'), 0.9);
    }
    const mdx = (nx - 0.78) * 4.2, mdy = (ny - horizon * 0.28) * 3;
    if (mdx * mdx + mdy * mdy < 0.011) c = mix(c, hex('#e8eefc'), 0.9);
    // 建筑天际线：按列生成楼宽/楼高，窗格平滑柔化，避免硬边锯齿。
    const cell = nx * 20, idx = Math.floor(cell), f = cell - idx;
    const bw = 0.62 + hash(idx * 2.3, seed) * 0.3;
    const bh = 0.08 + hash(idx * 1.7, seed + 3) * 0.34;
    const roof = horizon - bh;
    if (f < bw && ny > roof && ny < horizon) {
      const wy = Math.floor((ny - roof) / (horizon - roof) * 14);
      const wx = Math.floor((f / bw) * 9);
      const lit = hash(wx + idx * 17, wy + idx * 7 + seed) > 0.55;
      const win = lit ? hex('#e8bc6a') : hex('#101a2e');
      const gx = Math.abs(((f / bw) * 9) % 1 - 0.5) * 2;
      const gy = Math.abs(((ny - roof) / (horizon - roof) * 14) % 1 - 0.5) * 2;
      const frame = smooth(0.05, 0.2, Math.min(gx, gy));
      const bcol = mix(hex('#0b1220'), win, frame * 0.9);
      c = mix(c, bcol, smooth(roof, roof + 0.006, ny) * 0.96);
    }
    if (ny > horizon) {
      const t = clamp((ny - horizon) / (1 - horizon), 0, 1);
      c = mix(hex('#151d30'), hex('#080d18'), t);
      const roadHalf = 0.06 + 0.22 * t;
      const d = Math.abs(nx - 0.5);
      if (d < roadHalf) {
        const edge = 1 - smooth(roadHalf - 0.03, roadHalf, d);
        c = mix(c, hex('#1e293e'), edge * 0.55);
        const dash = smooth(0.001, 0.004, 0.005 - d) * smooth(0.35, 0.5, (Math.floor(t * 20) % 1) + 0.5 - 0.5);
        c = mix(c, hex('#5a6480'), dash * 0.35);
      }
      const lamp = Math.exp(-Math.pow((nx - 0.5 - 0.3) * 8, 2) - Math.pow((ny - horizon - 0.15) * 10, 2))
        + Math.exp(-Math.pow((nx - 0.5 + 0.3) * 8, 2) - Math.pow((ny - horizon - 0.15) * 10, 2));
      c = mix(c, hex('#c99a52'), clamp(lamp, 0, 1) * 0.25);
    }
    return c;
  },
  mountain(nx, ny, x, y, seed, near) {
    const horizon = near ? 0.82 : 0.52;
    let c = mix(hex('#a8d4c8'), hex('#eaf5ee'), clamp(ny / horizon, 0, 1));
    for (let l = 0; l < 3; l++) {
      const ridge = horizon - 0.3 + l * 0.1 + fbm(nx * (3 + l * 2), seed * 3 + l * 11, seed + 5 + l * 23, 4) * 0.16;
      if (ny > ridge) {
        const depth = l / 2;
        const col = mix(hex(l === 0 ? '#4a7a5c' : l === 1 ? '#3a6a4e' : '#2a5440'), hex('#204030'), depth);
        const shade = fbm(nx * 16, ny * 10, seed + l * 17, 3) * 0.12;
        c = mix(col, hex('#162e22'), shade);
      }
    }
    if (ny > horizon) {
      const t = clamp((ny - horizon) / (1 - horizon), 0, 1);
      const grass = mix(hex('#5e8f5b'), hex('#2e5238'), t);
      const tex = fbm(nx * 20, ny * 14, seed + 33, 3) * 0.14;
      c = mix(grass, hex('#1e3a28'), tex);
    }
    const fog = fbm(nx * 3, ny * 5, seed + 41, 3) * smooth(horizon - 0.3, horizon + 0.1, ny);
    c = mix(c, hex('#dcebe6'), clamp((fog - 0.35) * 1.1, 0, 1) * 0.42);
    return c;
  },
};

const targets = ['dusk', 'blueprint', 'desert', 'ocean', 'city', 'mountain'];

function renderScene(name) {
  const paint = scenes[name];
  const full = Buffer.alloc(W * H * 3);
  const seed = 123 + (name.length * 7) % 100;
  for (let y = 0; y < H; y++) {
    const near = y >= HALF;
    const yy = y % HALF;
    const ny = yy / HALF;
    const base = y * W * 3;
    for (let x = 0; x < W; x++) {
      const nx = x / W;
      const [r, g, b] = paint(nx, ny, x, yy, seed, near);
      const px = base + x * 3;
      full[px] = clamp(Math.round(r), 0, 255);
      full[px + 1] = clamp(Math.round(g), 0, 255);
      full[px + 2] = clamp(Math.round(b), 0, 255);
    }
  }
  return full;
}

function writePPM(path, w, h, buf) {
  const header = Buffer.from(`P6\n${w} ${h}\n255\n`, 'ascii');
  writeFileSync(path, Buffer.concat([header, buf]));
}

mkdirSync(root, { recursive: true });
const outDir = join(root, '.gen');
mkdirSync(outDir, { recursive: true });

for (const name of targets) {
  console.log('rendering', name, '...');
  const full = renderScene(name);
  const ppm = join(outDir, name + '.ppm');
  writePPM(ppm, W, H, full);
  execFileSync('ffmpeg', ['-y', '-i', ppm, '-c:v', 'libwebp', '-quality', '92', '-method', '4', join(root, 'hd-' + name + '.webp')], { stdio: 'ignore' });
  execFileSync('ffmpeg', ['-y', '-i', ppm, '-vf', 'scale=320:240', '-c:v', 'libwebp', '-quality', '88', '-method', '4', join(root, 'thumb-' + name + '.webp')], { stdio: 'ignore' });
  console.log('done', name);
}
console.log('all done', W + 'x' + H);
