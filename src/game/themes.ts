import * as THREE from 'three';
import { mulberry32 } from './arena';

export type ThemeId = 'none' | 'desert' | 'neon' | 'arctic' | 'jungle';
export const THEME_IDS: ThemeId[] = ['none', 'desert', 'neon', 'arctic', 'jungle'];

type Draw = (g: CanvasRenderingContext2D, rnd: () => number) => void;
type Surface = { color: number; tex?: THREE.Texture; glow?: THREE.Texture; glowColor?: number; tile?: number };

export interface Theme {
  label: string;
  sky: number;
  fogFar: number;
  light: number;
  floor: Surface;
  wall: Surface;
  crate: Surface;
  /** Bot surfaces; textures are grayscale so the enemy highlight colour still tints them. */
  body?: THREE.Texture;
  legs?: THREE.Texture;
}

const S = 128;

function tex(draw: Draw, seed = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  draw(g, mulberry32(seed));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const gray = (v: number) => `rgb(${v},${v},${v})`;

function grain(g: CanvasRenderingContext2D, rnd: () => number, base: number, amt: number, n = 1600) {
  g.fillStyle = gray(base);
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < n; i++) {
    g.fillStyle = gray(Math.round(base + (rnd() - 0.5) * amt));
    g.fillRect(rnd() * S, rnd() * S, 2, 2);
  }
}

const bricks = (rows: number, cols: number, mortar: number): Draw => (g, rnd) => {
  grain(g, rnd, 200, 50);
  const h = S / rows;
  const w = S / cols;
  for (let r = 0; r < rows; r++)
    for (let c = -1; c < cols; c++) {
      g.fillStyle = `rgba(0,0,0,${rnd() * 0.12})`;
      g.fillRect(c * w + (r % 2) * (w / 2) + mortar, r * h + mortar, w - mortar * 2, h - mortar * 2);
    }
  g.fillStyle = gray(120);
  for (let r = 0; r <= rows; r++) g.fillRect(0, r * h - mortar / 2, S, mortar);
  for (let r = 0; r < rows; r++) for (let c = 0; c <= cols; c++) g.fillRect(c * w + (r % 2) * (w / 2) - mortar / 2, r * h, mortar, h);
};

const planks = (n: number, vertical = false): Draw => (g, rnd) => {
  grain(g, rnd, 190, 40);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(60,40,20,${0.05 + rnd() * 0.08})`;
    const p = rnd() * S;
    if (vertical) g.fillRect(p, 0, 1, S);
    else g.fillRect(0, p, S, 1);
  }
  g.fillStyle = gray(90);
  for (let i = 0; i <= n; i++) {
    const p = (i * S) / n;
    if (vertical) g.fillRect(p - 2, 0, 4, S);
    else g.fillRect(0, p - 2, S, 4);
  }
  g.strokeStyle = gray(110);
  g.lineWidth = 5;
  g.strokeRect(0, 0, S, S);
};

const grid = (n: number, line: number, bg: number, fg: number): Draw => (g) => {
  g.fillStyle = gray(bg);
  g.fillRect(0, 0, S, S);
  g.fillStyle = gray(fg);
  for (let i = 0; i < n; i++) {
    g.fillRect((i * S) / n, 0, line, S);
    g.fillRect(0, (i * S) / n, S, line);
  }
};

const camo = (shades: number[]): Draw => (g, rnd) => {
  g.fillStyle = gray(shades[0]);
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 70; i++) {
    g.fillStyle = gray(shades[1 + ((rnd() * (shades.length - 1)) | 0)]);
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 6 + rnd() * 14;
    // Draw wrapped copies so the pattern tiles seamlessly.
    for (const [dx, dy] of [[0, 0], [-S, 0], [S, 0], [0, -S], [0, S]]) {
      g.beginPath();
      g.ellipse(x + dx, y + dy, r, r * (0.5 + rnd() * 0.5), rnd() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
  }
};

const stripes = (bands: number, a: number, b: number, angle = 0): Draw => (g) => {
  g.fillStyle = gray(a);
  g.fillRect(0, 0, S, S);
  g.fillStyle = gray(b);
  const w = S / bands / 2;
  for (let i = -bands * 2; i < bands * 2; i++) {
    g.beginPath();
    const x = i * w * 2;
    g.moveTo(x, 0);
    g.lineTo(x + w, 0);
    g.lineTo(x + w + S * angle, S);
    g.lineTo(x + S * angle, S);
    g.fill();
  }
};

const tiles = (n: number): Draw => (g, rnd) => {
  grain(g, rnd, 215, 30, 800);
  const s = S / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      g.fillStyle = `rgba(255,255,255,${rnd() * 0.15})`;
      g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
    }
  g.fillStyle = gray(150);
  for (let i = 0; i <= n; i++) {
    g.fillRect(i * s - 1, 0, 2, S);
    g.fillRect(0, i * s - 1, S, 2);
  }
};

const compose = (...d: Draw[]): Draw => (g, rnd) => d.forEach((f) => f(g, rnd));
const overlay = (alpha: number, draw: Draw): Draw => (g, rnd) => {
  g.globalAlpha = alpha;
  draw(g, rnd);
  g.globalAlpha = 1;
};

let cache: Record<ThemeId, Theme> | null = null;

/** Built lazily: textures need a DOM canvas and are only made once. */
export function getTheme(id: ThemeId): Theme {
  cache ??= {
    none: { label: 'Gray Box', sky: 0xbfc8d2, fogFar: 120, light: 1, floor: { color: 0x6b6f75 }, wall: { color: 0xe8e8e8 }, crate: { color: 0x9aa3ad } },
    desert: {
      label: 'Desert Outpost', sky: 0xf2c58a, fogFar: 110, light: 1.1,
      floor: { color: 0xd8b98a, tex: tex(compose((g, r) => grain(g, r, 200, 70, 3000), overlay(0.25, tiles(2)))), tile: 4 },
      wall: { color: 0xe7c99a, tex: tex(bricks(8, 4, 2)), tile: 3 },
      crate: { color: 0xb98a55, tex: tex(planks(4)), tile: 1.5 },
      body: tex(camo([215, 180, 150, 235])), legs: tex(camo([170, 140, 200])),
    },
    neon: {
      label: 'Neon City', sky: 0x0b0716, fogFar: 90, light: 0.55,
      floor: { color: 0x22202c, tex: tex(grid(4, 2, 140, 255)), glow: tex(grid(4, 2, 0, 255)), glowColor: 0xff2bd6, tile: 4 },
      wall: { color: 0x2a2d3a, tex: tex(grid(2, 3, 150, 255)), glow: tex(grid(2, 3, 0, 255)), glowColor: 0x23e4ff, tile: 3 },
      crate: { color: 0x3a3350, tex: tex(stripes(4, 120, 200, 0.6)), glow: tex(overlay(0.6, stripes(4, 0, 255, 0.6))), glowColor: 0xffe23d, tile: 1.5 },
      body: tex(compose(grid(8, 2, 170, 255), overlay(0.4, stripes(3, 0, 255)))), legs: tex(grid(6, 2, 140, 230)),
    },
    arctic: {
      label: 'Arctic Base', sky: 0xd9ecf7, fogFar: 85, light: 1.15,
      floor: { color: 0xeef5fb, tex: tex((g, r) => grain(g, r, 225, 40, 2500)), tile: 4 },
      wall: { color: 0xa8c6dc, tex: tex(compose(tiles(4), overlay(0.3, (g, r) => grain(g, r, 255, 60)))), tile: 3 },
      crate: { color: 0x3f7cb5, tex: tex(planks(8, true)), tile: 2 },
      body: tex(camo([235, 205, 255, 180])), legs: tex(camo([200, 170, 230])),
    },
    jungle: {
      label: 'Jungle Ruins', sky: 0x9fc9a0, fogFar: 80, light: 1,
      floor: { color: 0x5d8a3f, tex: tex(compose((g, r) => grain(g, r, 170, 90, 4000), overlay(0.35, camo([150, 110, 200])))), tile: 4 },
      wall: { color: 0x9a9a82, tex: tex(compose(bricks(5, 3, 3), overlay(0.3, camo([200, 110, 160])))), tile: 3 },
      crate: { color: 0xa88a4c, tex: tex(planks(6, true)), tile: 1.5 },
      body: tex(camo([200, 120, 160, 90])), legs: tex(camo([140, 100, 180])),
    },
  };
  return cache[id] ?? cache.none;
}

/** Box with UVs scaled to world size so textures tile instead of stretching. */
export function boxGeometry(w: number, h: number, d: number, tile: number) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  // Face order: ±x (d×h), ±y (w×d), ±z (w×h); 4 vertices each.
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++)
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * dims[f][0]) / tile, (uv.getY(i) * dims[f][1]) / tile);
    }
  return geo;
}
