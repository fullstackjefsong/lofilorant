import * as THREE from 'three';
import './style.css';
import { Physics } from './engine/physics';
import { Input } from './engine/input';
import { Player } from './engine/player';
import { Arsenal } from './engine/weapons';
import { Fx } from './engine/fx';
import { sfx } from './engine/audio';
import { Arena } from './game/arena';
import { Bots } from './game/bots';
import { Score } from './game/scoring';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
import { TitleScene } from './ui/title';
import { loadSettings } from './ui/settings';
import { getTheme, THEME_IDS } from './game/themes';

type State = 'title' | 'playing' | 'paused' | 'results';
const FOV = 70;

// Served by the Windows launcher: heartbeat so closing the game window/tab stops the local server.
// Runs before the top-level awaits below so the launcher sees the page right away.
if (!import.meta.env.DEV && location.hostname === '127.0.0.1') {
  const id = Math.random().toString(36).slice(2);
  const ping = (p: string) => fetch(`/__${p}?id=${id}`, { cache: 'no-store', keepalive: true }).catch(() => {});
  void ping('alive');
  setInterval(() => ping('alive'), 15000);
  addEventListener('pagehide', () => ping('bye'));
  addEventListener('pageshow', (e) => e.persisted && ping('alive'));
}

const physics = new Physics();
await physics.init();

const s = loadSettings();
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setClearColor(0x000000, 0);
document.getElementById('app')!.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 400);
scene.add(camera);

const input = new Input(renderer.domElement, s.binds);
const fx = new Fx(scene);
const arena = new Arena(scene, physics);
const player = new Player(physics, camera);
const arsenal = new Arsenal(camera, fx);
const bots = new Bots(scene, physics, arena, fx);
const score = new Score();
const hud = new Hud();
const menu = new Menu(s, input);
const title = new TitleScene();

let state: State = 'title';
let timeLeft: number | null = null;
let deadT = 0;
let heartT = 0;
let fps = 60;
let killer = '';

function apply() {
  player.sensitivity = s.sensitivity;
  player.invertY = s.invertY;
  player.walkToggle = s.walkToggle;
  player.crouchToggle = s.crouchToggle;
  input.binds = s.binds;
  fx.tracers = s.tracers;
  sfx.volume = s.volume;
  sfx.unlock();
  bots.setColor(s.enemyColor);
  bots.difficulty = s.difficulty;
  bots.passive = s.mode === 'range';
  bots.timid = !bots.passive && !s.attack;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * s.renderScale);
}

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  title.resize(innerWidth, innerHeight);
}

function spawnPlayer() {
  const p = arena.playerSpawn();
  player.spawn(p.x, p.z, p.yaw);
  arsenal.reset();
}

function newGame() {
  apply();
  const themeId = s.theme === 'random' ? THEME_IDS[1 + ((Math.random() * (THEME_IDS.length - 1)) | 0)] : s.theme;
  arena.build(s.randomize ? (Math.random() * 2 ** 31) | 0 : null, themeId);
  bots.setTheme(themeId === 'none' ? null : getTheme(themeId));
  spawnPlayer();
  physics.step(1 / 60);
  bots.setCount(s.bots, player.feet);
  bots.resetStats();
  physics.step(1 / 60);
  score.reset();
  timeLeft = s.timeLimit ? s.timeLimit * 60 : null;
  deadT = 0;
  hud.deathScreen(null);
  hud.showBanner(arena.name.toUpperCase(), `${s.mode === 'range' ? 'RANGE' : s.attack ? s.difficulty.toUpperCase() : 'PEACEFUL'} · ${s.bots} BOTS`, 2.5);
  sfx.matchStart();
}

function play() {
  sfx.unlock();
  if (state === 'title' || state === 'results') newGame();
  state = 'playing';
  document.body.classList.remove('on-title');
  menu.hide();
  hud.show(true);
  if (input.isTouch) {
    input.touchActive = true;
    input.setTouchVisible(true);
  } else void input.lock(s.fullscreen);
}

function pause() {
  state = 'paused';
  input.touchActive = false;
  input.setTouchVisible(false);
  hud.scoreboard(null);
  menu.pause();
}

function toTitle() {
  state = 'title';
  hud.show(false);
  document.body.classList.add('on-title');
  if (document.fullscreenElement) void document.exitFullscreen();
  menu.title();
}

function endMatch() {
  state = 'results';
  input.touchActive = false;
  input.setTouchVisible(false);
  input.unlock();
  hud.scoreboard(null);
  sfx.matchEnd();
  menu.results({
    kills: score.kills, deaths: score.deaths, kd: score.kd.toFixed(2), acc: `${score.accuracy.toFixed(0)}%`,
    hs: `${score.hsPercent.toFixed(0)}%`, knives: score.knives, best: score.bestStreak, map: arena.name,
  });
}

input.onUnlock = () => state === 'playing' && pause();
input.onLockFail = () => state === 'playing' && pause();
menu.onPlay = play;
menu.onResume = play;
menu.onQuit = toTitle;
menu.onChange = (k) => {
  apply();
  if (k === 'renderScale') resize();
};
player.onNoise = (p, r) => bots.noise(p, r);

function handleShots(dt: number) {
  const shots = arsenal.update(dt, input, player, [...arena.meshes, ...bots.hitboxes]);
  let gunfire = false;
  for (const sh of shots) {
    if (!sh.knife) {
      gunfire = true;
      score.shot(sh.ownerId !== null, sh.part === 'head');
    }
    if (sh.ownerId === null) continue;
    const bot = bots.list[sh.ownerId];
    const back = !!sh.knife && bots.backstab(sh.ownerId, player.feet);
    const dmg = sh.damage * (back ? 2 : 1);
    if (sh.knife) sfx.knifeHit(back);
    else sfx.hit(sh.part === 'head');
    if (!bots.damage(sh.ownerId, dmg, player.feet)) {
      hud.hitmarker(sh.part === 'head' ? 'head' : 'body');
      continue;
    }
    score.kill();
    hud.hitmarker('kill');
    sfx.kill(sh.part === 'head', score.streak);
    let tag = sh.part === 'head' ? 'HEADSHOT' : sh.weapon.toUpperCase();
    if (sh.knife) {
      score.knives++;
      tag = back ? 'BACKSTAB' : 'KNIFE';
      // Knife kills heal: a reason to take the risky melee route.
      player.health = Math.min(150, player.health + 50);
      hud.showBanner(back ? 'ASSASSINATION' : 'KNIFE KILL', '+50 HP');
    } else if (score.streak >= 3) hud.showBanner(`${score.streak} KILL STREAK`, '', 1);
    hud.kill(`YOU ▸ ${bot.name}`, tag);
  }
  if (gunfire) bots.noise(player.feet, 40);
}

function handleBotHits(dt: number) {
  for (const hit of bots.update(dt, player, camera)) {
    if (!player.alive) break;
    sfx.hurt();
    hud.hurt();
    if (!player.damage(hit.damage)) continue;
    const bot = bots.list[hit.id];
    bot.kills++;
    killer = bot.name;
    score.death();
    sfx.death();
    deadT = 2.5;
    hud.kill(`${bot.name} ▸ YOU`, hit.head ? 'HEADSHOT' : 'VANDAL');
  }
}

function tick(dt: number) {
  const gun = arsenal.gun;
  player.speedScale = arsenal.runScale;
  player.sensScale = gun?.ads ? s.adsMult : 1;
  player.update(dt, input);
  if (!player.alive) {
    hud.deathScreen(`<small>ELIMINATED BY</small><b>${killer}</b><small>Respawning in ${Math.ceil(deadT)}…</small>`);
    if ((deadT -= dt) <= 0) {
      spawnPlayer();
      hud.deathScreen(null);
      sfx.respawn();
    }
  }
  handleShots(dt);
  handleBotHits(dt);
  physics.step(dt);
  player.syncCamera();
  bots.sync();
  fx.update(dt);

  const fov = FOV / arsenal.zoom;
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 18);
    camera.updateProjectionMatrix();
  }
  if (player.alive && player.health < 50 && (heartT -= dt) <= 0) {
    heartT = 0.9;
    sfx.heartbeat();
  }
  if (timeLeft !== null) {
    const before = Math.ceil(timeLeft);
    timeLeft -= dt;
    if (Math.ceil(timeLeft) !== before && before <= 10 && before > 0) sfx.tick();
    if (timeLeft <= 0) return endMatch();
  }

  // Convert spread degrees to on-screen px for crosshair error lines.
  const pxPerDeg = innerHeight / 2 / Math.tan(((camera.fov / 2) * Math.PI) / 180) * (Math.PI / 180);
  const sp = arsenal.spreadParts(player);
  hud.update({
    hp: player.health, weapon: arsenal.name, slot: arsenal.slot, reloading: !!gun?.reloading,
    ammo: gun ? `${gun.ammo} / ${gun.spec.mag}` : '—', kills: score.kills, deaths: score.deaths, streak: score.streak,
    time: timeLeft, fps: s.showFps ? Math.round(fps) : null, moveErr: sp.move * pxPerDeg, fireErr: sp.fire * pxPerDeg,
    xh: s.xh, ads: !!gun?.ads,
  }, dt);
  hud.scoreboard(input.down('scoreboard')
    ? [{ name: 'YOU', k: score.kills, d: score.deaths, me: true }, ...bots.list.map((b) => ({ name: b.name, k: b.kills, d: b.deaths }))]
    : null);
}

let last = 0;
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
  last = now;
  if (dt > 0) fps += (1 / dt - fps) * 0.05;
  if (state === 'title') {
    title.update(dt);
    renderer.render(title.scene, title.camera);
  } else {
    if (state === 'playing') tick(dt);
    renderer.render(scene, camera);
  }
  input.endFrame();
});

addEventListener('resize', resize);
resize();
apply();
arena.build(null);
document.body.classList.add('on-title');
await menu.splash();
menu.title();

if (import.meta.env.DEV) {
  Object.assign(window, {
    __lofi: {
      player, bots, arsenal, arena, input, score, settings: s, camera,
      get state() {
        return state;
      },
      start() {
        newGame();
        state = 'playing';
        document.body.classList.remove('on-title');
        menu.hide();
        hud.show(true);
        input.touchActive = true;
      },
      endMatch,
    },
  });
}
