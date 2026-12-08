export interface Stats {
  kills: number;
  deaths: number;
  headHits: number;
  fired: number;
  hits: number;
  streak: number;
  bestStreak: number;
}

const BEST_KEY = 'lofilorant.bestStreak';

export class Score implements Stats {
  kills = 0;
  deaths = 0;
  headHits = 0;
  fired = 0;
  hits = 0;
  streak = 0;
  knives = 0;
  bestStreak = Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;

  reset() {
    this.kills = this.deaths = this.headHits = this.fired = this.hits = this.streak = this.knives = 0;
  }

  shot(hit: boolean, head: boolean) {
    this.fired++;
    if (hit) this.hits++;
    if (head) this.headHits++;
  }

  kill() {
    this.kills++;
    this.streak++;
    if (this.streak > this.bestStreak) {
      this.bestStreak = this.streak;
      localStorage.setItem(BEST_KEY, String(this.bestStreak));
    }
  }

  death() {
    this.deaths++;
    this.streak = 0;
  }

  get accuracy() {
    return this.fired ? (100 * this.hits) / this.fired : 0;
  }

  get hsPercent() {
    return this.hits ? (100 * this.headHits) / this.hits : 0;
  }

  get kd() {
    return this.deaths ? this.kills / this.deaths : this.kills;
  }
}
