import { XH_COLORS, XH_DEFAULT } from './settings';

type Rect = [number, number, number, number, number];

/** Renders a Valorant-style crosshair from profile values; error offsets in CSS px. */
export class Crosshair {
  readonly el = document.createElement('canvas');
  private ctx = this.el.getContext('2d')!;
  private last = '';

  constructor(private size = 200) {
    this.el.className = 'xh';
  }

  draw(xh: Record<string, string>, moveErr = 0, fireErr = 0) {
    const key = `${JSON.stringify(xh)}|${moveErr | 0}|${fireErr | 0}|${devicePixelRatio}`;
    if (key === this.last) return;
    this.last = key;
    const v = (k: string) => (xh[k] !== undefined ? Number(xh[k]) : XH_DEFAULT[k]);
    const S = this.size;
    const dpr = devicePixelRatio || 1;
    this.el.width = this.el.height = S * dpr;
    this.el.style.width = this.el.style.height = `${S}px`;
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, (S / 2) * dpr, (S / 2) * dpr);
    c.clearRect(-S / 2, -S / 2, S, S);

    const rects: Rect[] = [];
    if (v('d')) {
      const z = v('z');
      rects.push([-z / 2, -z / 2, z, z, v('a')]);
    }
    for (const p of ['0', '1']) {
      if (!v(`${p}b`)) continue;
      const t = v(`${p}t`);
      const l = v(`${p}l`);
      const a = v(`${p}a`);
      const o = v(`${p}o`) + (v(`${p}m`) ? moveErr : 0) + (v(`${p}f`) ? fireErr : 0);
      if (!t || !l) continue;
      rects.push([o, -t / 2, l, t, a], [-o - l, -t / 2, l, t, a], [-t / 2, o, t, l, a], [-t / 2, -o - l, t, l, a]);
    }
    const ot = v('h') ? v('t') : 0;
    if (ot) {
      c.fillStyle = '#000';
      for (const [x, y, w, h, a] of rects) {
        c.globalAlpha = a * v('o');
        c.fillRect(x - ot, y - ot, w + ot * 2, h + ot * 2);
      }
    }
    c.fillStyle = v('c') === 8 && xh.u ? `#${xh.u.slice(0, 6)}` : XH_COLORS[v('c')] ?? '#fff';
    for (const [x, y, w, h, a] of rects) {
      c.globalAlpha = a;
      c.fillRect(x, y, w, h);
    }
  }
}
