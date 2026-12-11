/** Tiny synthesized SFX — no audio files, ~0 bytes of assets. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  volume = 0.6;

  unlock() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    this.master.gain.value = this.volume;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private out(pan = 0, vol = 1): AudioNode | null {
    if (!this.ctx) return null;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    if (pan !== 0) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p).connect(this.master);
    } else g.connect(this.master);
    return g;
  }

  private burst(dest: AudioNode, t: number, dur: number, freq: number, q: number, vol: number, type: BiquadFilterType = 'bandpass', freqEnd?: number) {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5, dur + 0.02);
  }

  private tone(dest: AudioNode, t: number, dur: number, f0: number, f1: number, vol: number, type: OscillatorType = 'sine') {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private play(vol: number, fn: (d: AudioNode, t: number) => void, pan = 0) {
    const d = this.out(pan, vol);
    if (d) fn(d, this.ctx!.currentTime);
  }

  shot(pitch = 1) {
    this.play(pitch > 1 ? 0.7 : 1, (d, t) => {
      this.burst(d, t, 0.09 / pitch, 2200 * pitch, 0.7, 0.9);
      this.burst(d, t, 0.18 / pitch, 600 * pitch, 0.5, 0.7, 'lowpass');
      this.tone(d, t, 0.12 / pitch, 150 * pitch, 45 * pitch, 0.9);
    });
  }

  jump() {
    this.play(0.3, (d, t) => this.burst(d, t, 0.08, 500, 1, 1, 'bandpass', 900));
  }

  knife(heavy: boolean) {
    this.play(heavy ? 0.5 : 0.35, (d, t) => this.burst(d, t + (heavy ? 0.1 : 0), heavy ? 0.22 : 0.14, 900, 2, 1, 'bandpass', heavy ? 4500 : 3500));
  }

  knifeHit(back: boolean) {
    this.play(0.6, (d, t) => {
      this.burst(d, t, 0.12, 700, 1.5, 1);
      this.tone(d, t, 0.15, 180, 70, 0.7);
      if (back) this.tone(d, t + 0.05, 0.35, 2600, 2500, 0.35, 'triangle');
    });
  }

  knifeWall() {
    this.play(0.35, (d, t) => {
      this.tone(d, t, 0.2, 3100, 2900, 0.4, 'triangle');
      this.burst(d, t, 0.05, 4000, 3, 1);
    });
  }

  /** Draw sound timed to the equip flair: knife spin whooshes + catch, or a gun rack (pull, snap). */
  equip(knife: boolean, dur: number) {
    this.play(0.35, (d, t) => {
      if (knife) {
        for (let i = 0; i < 3; i++) this.burst(d, t + 0.05 + i * 0.14, 0.12, 1800 + i * 400, 3, 0.7, 'bandpass', 4200);
        this.burst(d, t + dur * 0.8, 0.03, 3200, 6, 1);
        this.tone(d, t + dur * 0.8, 0.12, 2900, 2800, 0.15, 'triangle');
      } else {
        this.burst(d, t + 0.05, 0.04, 1500, 5, 0.6);
        this.burst(d, t + dur * 0.55, 0.07, 1300, 4, 1, 'bandpass', 900);
        this.burst(d, t + dur * 0.72, 0.04, 2600, 5, 1);
        this.tone(d, t + dur * 0.72, 0.05, 700, 300, 0.4, 'square');
      }
    });
  }

  ads(on: boolean) {
    this.play(0.2, (d, t) => this.burst(d, t, 0.04, on ? 2600 : 1800, 5, 1));
  }

  whiz(pan: number) {
    this.play(0.35, (d, t) => this.burst(d, t, 0.12, 5000, 3, 1, 'bandpass', 1500), pan);
  }

  death() {
    this.play(0.7, (d, t) => {
      this.tone(d, t, 0.8, 300, 40, 0.8, 'sawtooth');
      this.burst(d, t, 0.5, 300, 0.7, 0.6, 'lowpass');
    });
  }

  respawn() {
    this.play(0.3, (d, t) => {
      this.tone(d, t, 0.15, 440, 880, 0.5, 'triangle');
      this.tone(d, t + 0.1, 0.2, 880, 1320, 0.4, 'triangle');
    });
  }

  heartbeat() {
    this.play(0.5, (d, t) => {
      this.tone(d, t, 0.12, 70, 45, 1);
      this.tone(d, t + 0.18, 0.1, 65, 40, 0.7);
    });
  }

  ui(click: boolean) {
    this.play(click ? 0.25 : 0.1, (d, t) => this.tone(d, t, click ? 0.06 : 0.03, click ? 1200 : 1800, click ? 900 : 1700, 0.6, 'triangle'));
  }

  matchStart() {
    this.play(0.35, (d, t) => {
      for (let i = 0; i < 3; i++) this.tone(d, t + i * 0.18, 0.12, i === 2 ? 1320 : 660, i === 2 ? 1320 : 660, 0.6, 'square');
    });
  }

  tick() {
    this.play(0.2, (d, t) => this.tone(d, t, 0.05, 1500, 1500, 0.6, 'square'));
  }

  matchEnd() {
    this.play(0.4, (d, t) => {
      [660, 550, 440, 330].forEach((f, i) => this.tone(d, t + i * 0.15, 0.3, f, f, 0.5, 'triangle'));
    });
  }

  botShot(pan: number, dist: number) {
    const d = this.out(pan, Math.min(0.7, 6 / (6 + dist)));
    if (!d) return;
    const t = this.ctx!.currentTime;
    this.burst(d, t, 0.12, 1200 - Math.min(dist * 15, 800), 0.6, 0.8);
    this.tone(d, t, 0.1, 120, 50, 0.5);
  }

  hit(head: boolean) {
    const d = this.out(0, 0.5);
    if (!d) return;
    const t = this.ctx!.currentTime;
    if (head) {
      this.tone(d, t, 0.18, 2400, 2300, 0.5);
      this.tone(d, t, 0.12, 3600, 3500, 0.2);
    } else this.tone(d, t, 0.04, 900, 700, 0.35, 'square');
  }

  /** Kill confirm; pitch climbs with the current streak (capped at 5). */
  kill(head: boolean, streak = 1) {
    const d = this.out(0, 0.45);
    if (!d) return;
    const t = this.ctx!.currentTime + 0.05;
    const k = Math.pow(1.122, Math.min(5, streak) - 1);
    this.tone(d, t, 0.12, 880 * k, 880 * k, 0.5, 'triangle');
    const f = (head ? 1760 : 1320) * k;
    this.tone(d, t + 0.08, 0.22, f, f, 0.5, 'triangle');
  }

  hurt() {
    const d = this.out(0, 0.8);
    if (!d) return;
    const t = this.ctx!.currentTime;
    this.tone(d, t, 0.2, 110, 50, 0.8);
    this.burst(d, t, 0.1, 400, 1, 0.5);
  }

  step(pan = 0, vol = 0.35) {
    const d = this.out(pan, vol);
    if (!d) return;
    const t = this.ctx!.currentTime;
    this.burst(d, t, 0.06, 300 + Math.random() * 150, 1.2, 1);
    this.burst(d, t + 0.015, 0.04, 2500, 2, 0.25);
  }

  land() {
    const d = this.out(0, 0.5);
    if (!d) return;
    const t = this.ctx!.currentTime;
    this.burst(d, t, 0.12, 200, 1, 1);
  }

  reload(dur = 2.5) {
    const d = this.out(0, 0.35);
    if (!d) return;
    const t = this.ctx!.currentTime;
    const k = dur / 2.5;
    this.burst(d, t + 0.3 * k, 0.05, 1800, 4, 1);
    this.burst(d, t + 1.5 * k, 0.06, 1400, 4, 1);
    this.burst(d, t + 2.1 * k, 0.05, 2600, 5, 1);
    this.burst(d, t + 2.2 * k, 0.06, 1600, 5, 1);
  }

  empty() {
    const d = this.out(0, 0.3);
    if (!d) return;
    this.burst(d, this.ctx!.currentTime, 0.03, 3000, 6, 1);
  }
}

export const sfx = new Sfx();
