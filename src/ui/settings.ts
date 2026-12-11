import type { Difficulty } from '../game/bots';
import type { ThemeId } from '../game/themes';

export type Action =
  | 'forward' | 'back' | 'left' | 'right' | 'walk' | 'crouch' | 'jump' | 'fire' | 'alt' | 'reload'
  | 'primary' | 'secondary' | 'melee' | 'next' | 'prev' | 'inspect' | 'scoreboard';

export const ACTIONS: [Action, string][] = [
  ['forward', 'Move Forward'], ['back', 'Move Backward'], ['left', 'Strafe Left'], ['right', 'Strafe Right'],
  ['walk', 'Walk'], ['crouch', 'Crouch'], ['jump', 'Jump'], ['fire', 'Fire'], ['alt', 'Alternate Fire'],
  ['reload', 'Reload'], ['primary', 'Equip Primary Weapon'], ['secondary', 'Equip Secondary Weapon'],
  ['melee', 'Equip Melee Weapon'], ['next', 'Use/Equip Next Weapon'], ['prev', 'Use/Equip Previous Weapon'],
  ['inspect', 'Inspect Weapon'], ['scoreboard', 'Scoreboard'],
];

// Valorant defaults.
export const DEFAULT_BINDS: Record<Action, string> = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', walk: 'ShiftLeft', crouch: 'ControlLeft',
  jump: 'Space', fire: 'Mouse0', alt: 'Mouse2', reload: 'KeyR', primary: 'Digit1', secondary: 'Digit2',
  melee: 'Digit3', next: 'WheelDown', prev: 'WheelUp', inspect: 'KeyY', scoreboard: 'Tab',
};

export function keyName(code: string) {
  const mouse = ['Left Mouse', 'Middle Mouse', 'Right Mouse', 'Mouse 4', 'Mouse 5'];
  return code
    .replace(/^Mouse(\d)$/, (_, n) => mouse[+n] ?? `Mouse ${n}`)
    .replace(/^Wheel(Up|Down)$/, 'Mouse Wheel $1')
    .replace(/^(Shift|Control|Alt|Meta)(Left|Right)$/, (_, k, s) => `${s} ${k === 'Control' ? 'Ctrl' : k}`)
    .replace(/^(Key|Digit|Numpad)/, '');
}

export interface Settings {
  sensitivity: number;
  adsMult: number;
  invertY: boolean;
  walkToggle: boolean;
  crouchToggle: boolean;
  binds: Record<Action, string>;
  /** Valorant crosshair profile values keyed by code letter (only non-defaults stored). */
  xh: Record<string, string>;
  enemyColor: 'red' | 'yellow' | 'purple';
  tracers: boolean;
  showFps: boolean;
  renderScale: number;
  fullscreen: boolean;
  volume: number;
  mode: 'arena' | 'range';
  difficulty: Difficulty;
  bots: number;
  timeLimit: number;
  randomize: boolean;
  theme: ThemeId | 'random';
  /** Settings schema revision, for one-off migrations of saved values. */
  rev?: number;
}

export const DEFAULTS: Settings = {
  sensitivity: 0.5, adsMult: 1, invertY: false, walkToggle: false, crouchToggle: false,
  binds: { ...DEFAULT_BINDS }, xh: {}, enemyColor: 'red', tracers: true, showFps: false, renderScale: 1,
  fullscreen: true, volume: 0.6, mode: 'arena', difficulty: 'normal', bots: 5, timeLimit: 5, randomize: true,
  theme: 'none', rev: 3,
};

const KEY = 'lofilorant.settings.v2';

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    // rev 3: default bot count dropped from 12 to 5.
    if ((s.rev ?? 0) < 3 && s.bots === 12) s.bots = 5;
    return { ...DEFAULTS, ...s, binds: { ...DEFAULT_BINDS, ...s.binds }, xh: { ...s.xh }, rev: 3 };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export const saveSettings = (s: Settings) => localStorage.setItem(KEY, JSON.stringify(s));

// ---- Valorant crosshair codes (primary profile subset) ----
export const XH_DEFAULT: Record<string, number> = {
  c: 0, h: 1, t: 1, o: 0.5, d: 0, z: 2, a: 1,
  '0b': 1, '0t': 2, '0l': 6, '0o': 3, '0a': 0.8, '0m': 0, '0f': 1,
  '1b': 1, '1t': 2, '1l': 2, '1o': 10, '1a': 0.35, '1m': 1, '1f': 1,
};
export const XH_COLORS = ['#ffffff', '#00ff00', '#7fff00', '#dfff00', '#ffff00', '#00ffff', '#ff00ff', '#ff0000'];

export function parseXhCode(code: string) {
  const p = code.trim().split(';');
  const out: Record<string, string> = {};
  for (let i = p.indexOf('P') + 1; i > 0 && i + 1 < p.length; i += 2) {
    if (p[i] === 'A' || p[i] === 'S') break;
    if (p[i] in XH_DEFAULT || p[i] === 'u') out[p[i]] = p[i + 1];
  }
  return out;
}

export function xhCode(xh: Record<string, string>) {
  const parts = Object.entries(xh).filter(([k, v]) => k === 'u' || +v !== XH_DEFAULT[k]);
  return parts.length ? `0;P;${parts.map(([k, v]) => `${k};${v}`).join(';')}` : '0';
}

// ---- Settings form schema ----
export type Tab = 'GENERAL' | 'CONTROLS' | 'CROSSHAIR' | 'VIDEO' | 'AUDIO' | 'MATCH';
export interface Field {
  k: string;
  label: string;
  tab: Tab;
  range?: [number, number, number];
  opts?: [unknown, string][];
  bool?: true;
}

const HOLD: [unknown, string][] = [[false, 'Hold'], [true, 'Toggle']];
const xhLines = (p: '0' | '1', name: string): Field[] => [
  { k: `xh.${p}b`, label: `Show ${name} Lines`, tab: 'CROSSHAIR', bool: true },
  { k: `xh.${p}a`, label: `${name} Line Opacity`, tab: 'CROSSHAIR', range: [0, 1, 0.05] },
  { k: `xh.${p}l`, label: `${name} Line Length`, tab: 'CROSSHAIR', range: [0, 20, 1] },
  { k: `xh.${p}t`, label: `${name} Line Thickness`, tab: 'CROSSHAIR', range: [0, 10, 1] },
  { k: `xh.${p}o`, label: `${name} Line Offset`, tab: 'CROSSHAIR', range: [0, 20, 1] },
  { k: `xh.${p}m`, label: `${name} Movement Error`, tab: 'CROSSHAIR', bool: true },
  { k: `xh.${p}f`, label: `${name} Firing Error`, tab: 'CROSSHAIR', bool: true },
];

export const FIELDS: Field[] = [
  { k: 'sensitivity', label: 'Sensitivity: Aim', tab: 'GENERAL', range: [0.05, 3, 0.01] },
  { k: 'adsMult', label: 'Scoped Sensitivity Multiplier', tab: 'GENERAL', range: [0.1, 2, 0.01] },
  { k: 'invertY', label: 'Invert Mouse', tab: 'GENERAL', bool: true },
  { k: 'enemyColor', label: 'Enemy Highlight Color', tab: 'GENERAL', opts: [['red', 'Red (Default)'], ['yellow', 'Yellow (Deuteranopia)'], ['purple', 'Purple (Tritanopia)']] },
  { k: 'tracers', label: 'Show Bullet Tracers', tab: 'GENERAL', bool: true },
  { k: 'walkToggle', label: 'Walk', tab: 'CONTROLS', opts: HOLD },
  { k: 'crouchToggle', label: 'Crouch', tab: 'CONTROLS', opts: HOLD },
  { k: 'xh.c', label: 'Crosshair Color', tab: 'CROSSHAIR', opts: ['White', 'Green', 'Yellow Green', 'Green Yellow', 'Yellow', 'Cyan', 'Pink', 'Red'].map((n, i) => [i, n]) },
  { k: 'xh.h', label: 'Outlines', tab: 'CROSSHAIR', bool: true },
  { k: 'xh.o', label: 'Outline Opacity', tab: 'CROSSHAIR', range: [0, 1, 0.05] },
  { k: 'xh.t', label: 'Outline Thickness', tab: 'CROSSHAIR', range: [1, 6, 1] },
  { k: 'xh.d', label: 'Center Dot', tab: 'CROSSHAIR', bool: true },
  { k: 'xh.a', label: 'Center Dot Opacity', tab: 'CROSSHAIR', range: [0, 1, 0.05] },
  { k: 'xh.z', label: 'Center Dot Thickness', tab: 'CROSSHAIR', range: [1, 6, 1] },
  ...xhLines('0', 'Inner'),
  ...xhLines('1', 'Outer'),
  { k: 'renderScale', label: 'Render Scale', tab: 'VIDEO', opts: [[0.5, '50%'], [0.75, '75%'], [1, '100%']] },
  { k: 'theme', label: 'World Theme (next match)', tab: 'VIDEO', opts: [['none', 'Gray Box (No Textures)'], ['desert', 'Desert Outpost'], ['neon', 'Neon City'], ['arctic', 'Arctic Base'], ['jungle', 'Jungle Ruins'], ['random', 'Random Each Match']] },
  { k: 'showFps', label: 'Show FPS', tab: 'VIDEO', bool: true },
  { k: 'fullscreen', label: 'Fullscreen on Play (makes Ctrl crouch safe)', tab: 'VIDEO', bool: true },
  { k: 'volume', label: 'Overall Volume', tab: 'AUDIO', range: [0, 1, 0.05] },
  { k: 'mode', label: 'Mode', tab: 'MATCH', opts: [['arena', 'Arena (bots shoot back)'], ['range', 'Range (passive targets)']] },
  { k: 'difficulty', label: 'Bot Difficulty', tab: 'MATCH', opts: [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']] },
  { k: 'bots', label: 'Number of Enemies', tab: 'MATCH', range: [1, 20, 1] },
  { k: 'timeLimit', label: 'Match Length', tab: 'MATCH', opts: [[0, 'Unlimited'], [2, '2 min'], [5, '5 min'], [10, '10 min']] },
  { k: 'randomize', label: 'Randomize Map & Spawns Each Game', tab: 'MATCH', bool: true },
];

export function getField(s: Settings, k: string): unknown {
  if (k.startsWith('xh.')) return Number(s.xh[k.slice(3)] ?? XH_DEFAULT[k.slice(3)]);
  return (s as unknown as Record<string, unknown>)[k];
}

export function setField(s: Settings, k: string, v: unknown) {
  if (k.startsWith('xh.')) s.xh[k.slice(3)] = String(+(v as number));
  else (s as unknown as Record<string, unknown>)[k] = v;
}
