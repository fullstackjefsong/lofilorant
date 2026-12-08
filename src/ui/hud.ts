import { Crosshair } from './crosshair';

export interface HudState {
  hp: number;
  ammo: string;
  weapon: string;
  slot: number;
  reloading: boolean;
  kills: number;
  deaths: number;
  streak: number;
  time: number | null;
  fps: number | null;
  moveErr: number;
  fireErr: number;
  xh: Record<string, string>;
  ads: boolean;
}

export interface ScoreRow {
  name: string;
  k: number;
  d: number;
  me?: boolean;
}

const h = (cls: string, html = '') => {
  const e = document.createElement('div');
  e.className = cls;
  e.innerHTML = html;
  return e;
};

/** In-game overlay only; menus live in menu.ts. */
export class Hud {
  readonly root = h('hud');
  private xh = new Crosshair();
  private hp = h('hp');
  private ammo = h('ammo');
  private slots = h('slots', ['Vandal', 'Classic', 'Knife'].map((n, i) => `<div><b>${i + 1}</b>${n}</div>`).join(''));
  private timer = h('timer');
  private score = h('score');
  private fps = h('fps');
  private feed = h('feed');
  private banner = h('banner');
  private hit = h('hitmark');
  private vignette = h('vignette');
  private dead = h('dead');
  private board = h('board');
  private bannerT = 0;

  constructor() {
    this.root.append(this.vignette, this.xh.el, this.hit, this.hp, this.ammo, this.slots, this.timer, this.score, this.fps, this.feed, this.banner, this.dead, this.board);
    document.body.appendChild(this.root);
    this.show(false);
  }

  show(v: boolean) {
    this.root.style.display = v ? 'block' : 'none';
  }

  update(s: HudState, dt: number) {
    this.xh.draw(s.xh, s.moveErr, s.fireErr);
    this.xh.el.style.opacity = s.weapon === 'Knife' ? '0.5' : '1';
    this.root.classList.toggle('ads', s.ads);
    this.hp.innerHTML = `<b>${Math.ceil(s.hp)}</b><i style="width:${(s.hp / 150) * 100}%"></i>`;
    this.hp.classList.toggle('low', s.hp < 50);
    this.ammo.innerHTML = `<small>${s.weapon.toUpperCase()}</small><b>${s.reloading ? 'RELOADING' : s.ammo}</b>`;
    Array.from(this.slots.children).forEach((c, i) => c.classList.toggle('on', i === s.slot));
    const secs = Math.ceil(s.time ?? 0);
    this.timer.textContent = s.time === null ? '∞' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    this.timer.classList.toggle('low', s.time !== null && s.time < 10);
    this.score.innerHTML = `<b>${s.kills}</b> K &nbsp; <b>${s.deaths}</b> D${s.streak > 1 ? ` &nbsp; <em>${s.streak} STREAK</em>` : ''}`;
    this.fps.textContent = s.fps === null ? '' : `${s.fps} FPS`;
    if ((this.bannerT -= dt) <= 0) this.banner.classList.remove('on');
  }

  kill(text: string, tag: string) {
    const e = h('item', `${text} <em>${tag}</em>`);
    this.feed.prepend(e);
    setTimeout(() => e.remove(), 4000);
    while (this.feed.children.length > 5) this.feed.lastChild!.remove();
  }

  showBanner(title: string, sub = '', secs = 1.6) {
    this.banner.innerHTML = `<b>${title}</b>${sub ? `<small>${sub}</small>` : ''}`;
    this.banner.classList.add('on');
    this.bannerT = secs;
  }

  hitmarker(kind: 'body' | 'head' | 'kill') {
    this.hit.className = `hitmark ${kind}`;
    void this.hit.offsetWidth;
    this.hit.classList.add('on');
  }

  hurt() {
    this.vignette.classList.remove('on');
    void this.vignette.offsetWidth;
    this.vignette.classList.add('on');
  }

  deathScreen(text: string | null) {
    this.dead.innerHTML = text ?? '';
    this.dead.style.display = text ? 'flex' : 'none';
  }

  scoreboard(rows: ScoreRow[] | null) {
    this.board.style.display = rows ? 'block' : 'none';
    if (!rows) return;
    rows.sort((a, b) => b.k - a.k || a.d - b.d);
    this.board.innerHTML = `<table><tr><th>AGENT</th><th>K</th><th>D</th></tr>${rows
      .map((r) => `<tr class="${r.me ? 'me' : ''}"><td>${r.name}</td><td>${r.k}</td><td>${r.d}</td></tr>`)
      .join('')}</table>`;
  }
}
