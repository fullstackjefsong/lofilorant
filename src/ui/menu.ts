import type { Input } from '../engine/input';
import { sfx } from '../engine/audio';
import { Crosshair } from './crosshair';
import {
  ACTIONS, DEFAULT_BINDS, FIELDS, getField, keyName, parseXhCode, saveSettings, setField, xhCode,
  type Action, type Settings, type Tab,
} from './settings';

const TABS: Tab[] = ['GENERAL', 'CONTROLS', 'CROSSHAIR', 'VIDEO', 'AUDIO', 'MATCH'];
const BRAND = `<div class="brand"><img src="./songlabs.png" alt="">SONG LABS</div>`;

export interface Results {
  kills: number;
  deaths: number;
  kd: string;
  acc: string;
  hs: string;
  knives: number;
  best: number;
  map: string;
}

/** All DOM menus: splash, title, pause, results and settings. */
export class Menu {
  readonly el = document.createElement('div');
  onPlay = () => {};
  onResume = () => {};
  onQuit = () => {};
  onChange: (key: string) => void = () => {};
  private tab: Tab = 'GENERAL';
  private back: () => void = () => {};
  private preview = new Crosshair();

  constructor(private s: Settings, private input: Input) {
    this.el.className = 'menu';
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (e) => this.click(e));
    this.el.addEventListener('input', (e) => this.edit(e.target as HTMLInputElement));
    this.el.addEventListener('pointerover', (e) => (e.target as HTMLElement).matches?.('button') && sfx.ui(false));
  }

  hide() {
    this.el.innerHTML = '';
    this.el.className = 'menu';
  }

  splash() {
    return new Promise<void>((done) => {
      const el = document.createElement('div');
      el.className = 'splash';
      el.innerHTML = `<img src="./songlabs.png" alt="SONG Labs"><div>SONG LABS<small>presents</small></div>`;
      document.body.appendChild(el);
      let finished = false;
      const end = () => {
        if (finished) return;
        finished = true;
        el.classList.add('out');
        setTimeout(() => el.remove(), 500);
        done();
      };
      el.addEventListener('pointerdown', end);
      addEventListener('keydown', end, { once: true });
      setTimeout(end, 2200);
    });
  }

  title() {
    this.screen('title', `<div class="title-l">${BRAND}
      <h1>LOFI<span>LORANT</span></h1><p class="tag">Movement &amp; aim trainer · 1997 edition</p>
      <button data-do="play" class="big">PLAY</button><button data-do="settings">SETTINGS</button>
      <p class="hint">${this.input.isTouch ? 'Touch controls enabled' : 'Click PLAY to lock the mouse · Esc pauses'}</p></div>
      <footer>© 2026 SONG LABS</footer>`);
    this.back = () => this.title();
  }

  pause() {
    this.screen('panel', `<h2>PAUSED</h2><button data-do="resume" class="big">RESUME</button>
      <button data-do="settings">SETTINGS</button><button data-do="quit">QUIT TO TITLE</button>
      <p class="tag">Click RESUME to capture the mouse · Esc leaves fullscreen</p>`);
    this.back = () => this.pause();
  }

  results(r: Results) {
    const stat = (k: string, v: string | number) => `<div><small>${k}</small><b>${v}</b></div>`;
    this.screen('panel', `<h2>MATCH COMPLETE</h2><p class="tag">${r.map}</p><div class="stats">
      ${stat('KILLS', r.kills)}${stat('DEATHS', r.deaths)}${stat('K/D', r.kd)}${stat('ACCURACY', r.acc)}
      ${stat('HEADSHOT %', r.hs)}${stat('KNIFE KILLS', r.knives)}${stat('BEST STREAK', r.best)}</div>
      <button data-do="play" class="big">PLAY AGAIN</button><button data-do="settings">SETTINGS</button>
      <button data-do="quit">QUIT TO TITLE</button>`);
    this.back = () => this.results(r);
  }

  settings() {
    const fields = FIELDS.filter((f) => f.tab === this.tab)
      .map((f) => {
        const v = getField(this.s, f.k);
        let ctl: string;
        if (f.bool) ctl = `<input type="checkbox" data-k="${f.k}" ${v ? 'checked' : ''}>`;
        else if (f.range) {
          const [a, b, st] = f.range;
          ctl = `<input type="range" min="${a}" max="${b}" step="${st}" value="${v}" data-k="${f.k}"><output>${v}</output>`;
        } else
          ctl = `<select data-k="${f.k}">${f.opts!
            .map(([o, n]) => `<option value='${JSON.stringify(o)}' ${o === v ? 'selected' : ''}>${n}</option>`)
            .join('')}</select>`;
        return `<label><span>${f.label}</span><div class="ctl">${ctl}</div></label>`;
      })
      .join('');
    let extra = '';
    if (this.tab === 'CONTROLS')
      extra = `<h3>KEY BINDINGS <button data-do="binds-reset" class="sm">RESET DEFAULTS</button></h3>${ACTIONS.map(
        ([a, n]) => `<label><span>${n}</span><button class="bind" data-bind="${a}">${keyName(this.s.binds[a])}</button></label>`,
      ).join('')}`;
    if (this.tab === 'CROSSHAIR')
      extra = `<h3>PROFILE CODE</h3><label class="code"><input id="xhcode" value="${xhCode(this.s.xh)}" spellcheck="false">
        <button data-do="xh-import" class="sm">IMPORT</button><button data-do="xh-copy" class="sm">COPY</button>
        <button data-do="xh-reset" class="sm">RESET</button></label>`;
    this.screen('panel settings', `<h2>SETTINGS</h2><nav>${TABS.map((t) => `<button data-tab="${t}" class="${t === this.tab ? 'on' : ''}">${t}</button>`).join('')}</nav>
      ${this.tab === 'CROSSHAIR' ? '<div class="xh-prev"></div>' : ''}<div class="fields">${this.tab === 'CROSSHAIR' ? extra + fields : fields + extra}</div>
      <button data-do="close" class="big">DONE</button>`);
    if (this.tab === 'CROSSHAIR') {
      this.el.querySelector('.xh-prev')!.appendChild(this.preview.el);
      this.preview.draw(this.s.xh, 0, 0);
    }
  }

  private screen(cls: string, html: string) {
    this.el.className = `menu on ${cls}`;
    this.el.innerHTML = html;
  }

  private commit(key: string) {
    saveSettings(this.s);
    this.onChange(key);
    if (this.tab === 'CROSSHAIR') {
      this.preview.draw(this.s.xh, 0, 0);
      const code = this.el.querySelector<HTMLInputElement>('#xhcode');
      if (code && document.activeElement !== code) code.value = xhCode(this.s.xh);
    }
  }

  private edit(t: HTMLInputElement) {
    const k = t.dataset.k;
    if (!k) return;
    const v = t.type === 'checkbox' ? t.checked : t.tagName === 'SELECT' ? JSON.parse(t.value) : +t.value;
    setField(this.s, k, v);
    if (t.nextElementSibling?.tagName === 'OUTPUT') t.nextElementSibling.textContent = String(v);
    this.commit(k);
  }

  private click(e: Event) {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    sfx.unlock();
    sfx.ui(true);
    const d = b.dataset;
    if (d.tab) {
      this.tab = d.tab as Tab;
      return this.settings();
    }
    if (d.bind) {
      const a = d.bind as Action;
      b.textContent = 'PRESS A KEY…';
      b.classList.add('wait');
      // Defer so this click's own mouseup/next mousedown isn't captured.
      setTimeout(() => {
        this.input.capture = (code) => {
          if (code !== 'Escape') {
            const other = (Object.keys(this.s.binds) as Action[]).find((x) => x !== a && this.s.binds[x] === code);
            if (other) this.s.binds[other] = this.s.binds[a];
            this.s.binds[a] = code;
            this.commit('binds');
          }
          this.settings();
        };
      }, 0);
      return;
    }
    switch (d.do) {
      case 'play': return this.onPlay();
      case 'resume': return this.onResume();
      case 'quit': return this.onQuit();
      case 'settings': return this.settings();
      case 'close':
        this.input.capture = null;
        return this.back();
      case 'binds-reset':
        this.s.binds = { ...DEFAULT_BINDS };
        this.commit('binds');
        return this.settings();
      case 'xh-reset':
        this.s.xh = {};
        this.commit('xh');
        return this.settings();
      case 'xh-copy':
        void navigator.clipboard?.writeText(xhCode(this.s.xh));
        b.textContent = 'COPIED';
        return;
      case 'xh-import': {
        const code = this.el.querySelector<HTMLInputElement>('#xhcode')!.value;
        this.s.xh = parseXhCode(code);
        this.commit('xh');
        return this.settings();
      }
    }
  }
}
