'use strict';
(() => {
// ============================================================ constants
const I = '#1f1b18', M = '#7a6f61', D = '#4a423a', L = '#c4b38f', W = '#f4ead4', P = '#e9dcc0', H = '#0e0c0a';
const COLS = 33, ROWS = 24, TW = 35, UNIT = 800 / 35, CW = 16, CH = 12;
// The game works in map coordinates where enemies walk left to right into the spine at x 33-35.
// On screen the whole board is mirrored, so the spine (the heart of the book) sits on the LEFT,
// where a book's binding is, and enemies come in from the right. sx() converts a map column to a screen column.
const sx = x => TW - x;
const WAVES = 6;                 // waves per page (placeholder until tuned)
const CH_PAGES = 5;              // pages per chapter; clearing the last one ends the run as a win
const CHAPTERS = 5;              // chapters in the book so far
const CH_INK = 1.8;              // ink drops are multiplied by this for each chapter past the first (compounding)
const CH_HP = 1.7;               // enemy health is multiplied by this for each chapter past the first
const FIRST_CLEAR = 60;
// each chapter after the first changes how its pages play
const TWISTS = {
  2: { key: 'blots', name: 'Blotted pages', desc: 'Ink blots cover clumps of ground near the path. Nothing can be built on them.' },
  3: { key: 'wells', name: 'Two wells', desc: 'Two ink blots spill enemies. Their paths join before the spine.' },
  4: { key: 'fade', name: 'Faded ink', desc: 'Smudged stretches of path are tunnels: enemies inside can\'t be targeted or hit.' },
  5: { key: 'running', name: 'Running ink', desc: 'While enemies are on the page, the spine slowly stains on its own.' }
};
const twistOf = ch => (TWISTS[ch] || {}).key || '';
const RUN_RATE = .0012;
const SLICK = 1.25;
const TRAIL_SPREAD = 2.4;         // seconds for a drop of the Smear's trail to spread to full size              // enemies on the Smear's trail move this much faster          // Running ink: spine stain per second while enemies are on the page          // one-time ink bonus for beating a chapter (times the chapter's multiplier)
const PAGE_CLEAN = 0.3;          // each new page removes 30% of the current stain
const BACK_URL = '../popup.html';
const HAND_MAX = 5;              // unplayed cards are kept; draws stop when the hand holds this many
const WHET_BONUS = 1.25;         // Whetstone: +25% damage for the tower on its tile
// each hit from a tower on a Poison tile adds a stack that deals POISON_SHARE of that hit's damage every second;
// stacks last POISON_TIME seconds, at most POISON_MAX at once. Scaling with the hit keeps poison useful as enemy health grows.
const POISON_SHARE = 0.2, POISON_MAX = 15, POISON_TIME = 3;
// Trap: a card placed on a path tile. On its own it does nothing: the modifier dropped on its tile (before or after)
// is what makes it work. Each enemy on a trap triggers it every TRAP_TICK seconds.
const TRAP_TICK = 1, TRAP_HIT = 5, TRAP_GRAB = .5;   // seconds between triggers per enemy (first one lands on contact); damage per trigger; Clockwork slow
// Flat numbers, so traps don't scale with enemy health on their own: the Traps & modifiers page of the Index makes them stronger.
const TRAP_DPS = 4;        // Poison: each stack deals this much per second, for POISON_TIME s (shares the 15-stack cap)
const TRAP_SPIKE = 5;      // Whetstone: extra damage per trigger (armor applies)
const TRAP_SLOW_CAP = .8;  // no trap slows more than this
const TRAP_MARK = .2, TRAP_MARK_TIME = 3;   // Spyglass: marked enemies take this much more damage from everything for a few seconds
const TRAP_EFFECT = {
  '':     `Plain: ${TRAP_HIT} damage to each enemy on it, once a second`,
  poison: `Poison: each trigger adds a poison stack (${TRAP_DPS} damage per second for ${POISON_TIME}s). Ignores armor.`,
  whet:   `Spikes: each trigger does ${TRAP_SPIKE} more damage`,
  spy:    `Marking: enemies that cross it take ${Math.round(TRAP_MARK * 100)}% more damage for ${TRAP_MARK_TIME}s`,
  gear:   'Grabbing: slows enemies on it by 50%'
};
const TRAP_DESC = `Goes on the path. Hits each enemy on it for ${TRAP_HIT} damage, once a second. Drop a modifier on it to add an effect.`;
const BASE_SPEED = 1.5;          // tiles per second for a normal enemy
const PELLET_FLIGHT = 2.2;       // shotgun pellets fly this many times the shotgun's range
const ARMOR_FLOOR = 0.15;        // armor never blocks more than 85% of a hit
const DPR = window.devicePixelRatio || 1;
const $ = id => document.getElementById(id);

// ============================================================ state
const S = { ink: 0, testAll: false, index: {}, seen: {}, chap: {} };  // permanent: ink drops, Index levels, enemies met, chapter records
let R = null;                          // current run (null when the book is closed or open at the Index)
let hubMode = false;                   // the Index is open as the main menu between runs
let map = null, E = [], FX = [], PROJ = [], FLAKES = [], STAINS = [], NEWE = [];
let queue = [], spawnN = 0, TRAIL = [], TRAIL_TILES = new Set(), spawnT = 0, T = 0, sel = null, hoverPt = null, pend = null, anim = false, menuTower = null;

// ============================================================ storage
const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
// The web version (index.html sets data-web) also keeps the save with the player's Claude account, so it survives
// Safari clearing site data and follows them between devices. localStorage stays as the quick, offline copy.
const WEB = document.documentElement.dataset.web === '1';
const BUILD = '2026.12.19-1';   // shown on the cover, so you can tell which version a phone is running
let cloud = null, cloudTimer = 0, cloudBusy = false, cloudPending = null;
const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
async function cloudInit() {
  try {
    if (!WEB || !window.claude || !window.claude.use) return null;
    const db = await within(window.claude.use('db'), 5000), user = db && await within(window.claude.use('user'), 3000);
    if (!db || !user) return null;
    const id = await within(user.id(), 3000);
    return id ? { doc: db.doc('data/users/' + id + '/save') } : null;
  } catch (e) { return null; }
}
async function loadSave() {
  try {
    if (hasChrome) { const r = await chrome.storage.local.get('tdSave'); return r.tdSave || null; }
    let local = null; try { local = JSON.parse(localStorage.getItem('tdSave') || 'null'); } catch (e) {}
    if (WEB) {
      cloud = await cloudInit();
      if (cloud) {
        const snap = await within(cloud.doc.get(), 6000);
        const remote = snap && snap.exists ? snap.data() : null;
        if (remote && (!local || (remote.savedAt || 0) > (local.savedAt || 0))) return JSON.parse(JSON.stringify(remote));   // the newer of the two copies wins
      }
    }
    return local;
  } catch (e) { return null; }
}
// one cloud write at a time, at most every couple of seconds; the latest save always goes out last
function cloudSave(data, now) {
  if (!cloud) return;
  cloudPending = data;
  if (cloudBusy) return;
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(async () => {
    if (!cloudPending) return;
    cloudBusy = true; const d = cloudPending; cloudPending = null;
    try { await cloud.doc.set(d); } catch (e) {}
    cloudBusy = false; if (cloudPending) cloudSave(cloudPending, true);
  }, now ? 0 : 2000);
}
function save() {
  const run = !R ? null : {
    ch: R.ch, st: R.st, result: R.result, mapGen: R.mapGen, mapSeed: R.mapSeed, seed: R.seed, page: R.page, wave: R.wave, gold: R.gold, stain: R.stain,
    deck: R.deck, hand: R.hand, merged: R.merged, shopAdd: R.shopAdd, mods: R.mods, traps: R.traps,
    phase: R.phase === 'wave' ? 'build' : R.phase,
    towers: R.towers.map(t => ({ uid: t.uid, x: t.x, y: t.y, rank: t.rank, target: t.target }))
  };
  const data = JSON.parse(JSON.stringify({ ink: S.ink, testAll: S.testAll, index: S.index, seen: S.seen, chap: S.chap, tierv: S.tierv, run, savedAt: Date.now() }));
  try { if (hasChrome) chrome.storage.local.set({ tdSave: data }); else localStorage.setItem('tdSave', JSON.stringify(data)); } catch (e) {}
  if (WEB) cloudSave(data, save.flush);
}

// ============================================================ map generation
const mul = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function buildTiles(path, noEnd) {
  const ctr = ([x, y]) => [x * 2 + 1, y * 2 + 1], tiles = new Set(), add = (x, y) => tiles.add(x + ',' + y);
  const c0 = ctr(path[0]);   // the path starts at an ink blot on the page, so there's no stub to the page edge
  for (let i = 0; i < path.length; i++) {
    const a = ctr(path[i]); add(a[0], a[1]);
    if (i) { const b = ctr(path[i - 1]); add((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
  }
  const cl = ctr(path[path.length - 1]); if (!noEnd) add(32, cl[1]);
  let pinch = 0;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (tiles.has(x + ',' + y)) continue;
    if ((tiles.has((x - 1) + ',' + y) && tiles.has((x + 1) + ',' + y)) || (tiles.has(x + ',' + (y - 1)) && tiles.has(x + ',' + (y + 1)))) pinch++;
  }
  return { tiles, pinch, c0, cl, ctr };
}
// track length grows over the first pages: few towers early, so early tracks are short.
// [min, max] path cells (each cell is 2 tiles) and the cap on 1-tile pinch points, by page.
const TRACK_BY_PAGE = [[22, 26, 12], [28, 32, 16], [34, 38, 20], [40, 48, 26]];
// Path rules, so every stretch of path has buildable ground on both sides:
//  - the path never uses the top or bottom row of cells (it stays at least 3 tiles from those edges)
//  - enemies pour out of an ink blot a few cells in from the right edge (not the edge itself), so even short
//    early tracks have room to fold back; the path never uses the edge column and ends when it reaches the spine
//  - it never runs straight for more than MAX_RUN cells (2 tiles each), so it can't just cross the page
// Several valid paths are generated per page and the one with the most tiles in reach of two stretches of path (and the most turns) is kept.
const MAX_RUN = 3, MAP_TRIES = 14;
function genMap(seed, page = 4, twist = '') {
  const [mn, mx, cap] = TRACK_BY_PAGE[Math.min(page, TRACK_BY_PAGE.length) - 1], rng = mul(seed * 7 + 2);
  let found = null, best = -1, got = 0;
  for (let at = 0; at < 160 && got < MAP_TRIES; at++) {
    const path = [[1 + Math.floor(rng() * 4), 2 + Math.floor(rng() * (CH - 4))]], vis = new Set([path[0] + '']);
    let it = 0;
    const run = () => {   // how many moves in a row the path has made in its current direction
      let n = 0; const L = path.length;
      if (L < 2) return 0;
      const dx = path[L - 1][0] - path[L - 2][0], dy = path[L - 1][1] - path[L - 2][1];
      for (let i = L - 1; i > 0 && path[i][0] - path[i - 1][0] === dx && path[i][1] - path[i - 1][1] === dy; i--) n++;
      return n;
    };
    const dfs = () => {
      if (++it > 30000) return false;
      const [x, y] = path[path.length - 1];
      if (x === CW - 1 && path.length >= mn) return true;
      if (path.length >= mx || path.length + (CW - 1 - x) > mx) return false;
      const L = path.length, ldx = L > 1 ? x - path[L - 2][0] : 1, ldy = L > 1 ? y - path[L - 2][1] : 0, r = run();
      const dirs = [[1, 0], [0, 1], [0, -1], [-1, 0]];   // shuffled with the seeded rng (a random sort comparator isn't guaranteed to be repeatable)
      for (let i = 3; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [dirs[i], dirs[j]] = [dirs[j], dirs[i]]; }
      for (const [dx, dy] of dirs) {
        const n = [x + dx, y + dy];
        if (n[0] < 1 || n[1] < 1 || n[0] >= CW || n[1] >= CH - 1 || vis.has(n + '')) continue;
        if (n[0] === CW - 1 && path.length + 1 < mn) continue;
        if (dx === ldx && dy === ldy && r >= MAX_RUN) continue;
        path.push(n); vis.add(n + '');
        if (dfs()) return true;
        path.pop(); vis.delete(n + '');
      }
      return false;
    };
    if (!dfs()) continue;
    const b = buildTiles(path); if (b.pinch > cap) continue;
    got++;
    // score: how many open tiles sit within reach of two different stretches of the path (good tower spots),
    // plus turns, so winding paths that fold back on themselves beat straight lines and plain staircases
    const cells = path.map(q => b.ctr(q));
    let multi = 0;   // whole-number distances below, so the choice never depends on float rounding
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (b.tiles.has(x + ',' + y)) continue;
      let lo = 1e9, hi = -1;
      cells.forEach(([cx, cy], i) => { if ((cx - x) * (cx - x) + (cy - y) * (cy - y) <= 9) { lo = Math.min(lo, i); hi = Math.max(hi, i); } });
      if (hi - lo >= 5) multi++;
    }
    let turns = 0;
    for (let i = 2; i < path.length; i++) if ((path[i][0] - path[i - 1][0]) !== (path[i - 1][0] - path[i - 2][0])) turns++;
    const midY = path.reduce((t, q) => t + q[1], 0) / path.length, off = Math.abs(midY - (CH - 1) / 2);   // keep the path centred on the page
    const score = multi + turns * 2 - b.pinch - off * 8 + rng() * 3;
    if (score > best) { best = score; found = { path, ...b }; }
  }
  if (!found) return genMap(seed + 1, page, twist);
  const gen = { path: found.path };
  if (twist === 'wells') {
    const w = wellPath(seed, found.path);
    if (!w) return genMap(seed + 1, page, twist);
    Object.assign(gen, w);
  }
  return finishMap(seed, gen, twist, page);
}
// Two wells: a second, shorter path from another ink blot that joins the main path part-way along.
// It never runs alongside the main path; the only contact is the single step where it joins.
function wellPath(seed, main) {
  const rng = mul(seed * 13 + 5), idx = new Map(main.map((c, i) => [c + '', i]));
  const lo = 3, hi = main.length - 5;
  for (let at = 0; at < 80; at++) {
    const st = [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * (CH - 2))];
    if (idx.has(st + '') || Math.abs(st[0] - main[0][0]) + Math.abs(st[1] - main[0][1]) < 5) continue;
    const touches = c => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [c[0] + dx, c[1] + dy]).filter(n => idx.has(n + ''));
    if (touches(st).length) continue;
    const p2 = [st], vis = new Set([st + '']); let merge = -1, it = 0;
    const dfs = () => {
      if (++it > 8000) return false;
      const [x, y] = p2[p2.length - 1];
      if (p2.length > 14) return false;
      const dirs = [[1, 0], [0, 1], [0, -1], [-1, 0]];
      for (let i = 3; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [dirs[i], dirs[j]] = [dirs[j], dirs[i]]; }
      for (const [dx, dy] of dirs) {
        const n = [x + dx, y + dy];
        if (n[0] < 1 || n[1] < 1 || n[0] >= CW - 1 || n[1] >= CH - 1 || vis.has(n + '') || idx.has(n + '')) continue;
        const t = touches(n);
        if (t.length) {   // stepping next to the main path: only allowed as the last step before joining it
          const j = idx.get(t[0] + '');
          if (t.length === 1 && p2.length + 1 >= 6 && j >= lo && j <= hi) { p2.push(n); merge = j; return true; }
          continue;
        }
        p2.push(n); vis.add(n + '');
        if (dfs()) return true;
        p2.pop(); vis.delete(n + '');
      }
      return false;
    };
    if (dfs()) return { path2: p2, merge };
  }
  return null;
}
// everything about a page except the path itself comes from the path and the seed,
// so a saved run stores its path and the page is rebuilt exactly, even if the generator changes later
function finishMap(seed, gen, twist = '', page = 1) {
  if (Array.isArray(gen)) gen = { path: gen };   // saves from before twists stored only the path
  const path = gen.path, { tiles, c0, cl, ctr } = buildTiles(path), r2 = mul(seed + 99);
  let c2 = null;
  if (gen.path2) {   // second well: its branch tiles join the main path's tiles
    const b2 = buildTiles([...gen.path2, path[gen.merge]], true);
    b2.tiles.forEach(t => tiles.add(t)); c2 = ctr(gen.path2[0]);
  }
  const near = (x, y) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (tiles.has((x + dx) + ',' + (y + dy))) return true; return false; };
  const deco = [], blocked = new Set(), stains = [], blots = [];
  for (let i = 0; i < 14; i++) stains.push([1 + r2() * 30, r2() * ROWS, 1 + r2() * 3, .6 + r2() * 2, r2() * 3]);
  for (const c of [c0, c2]) if (c) {   // nothing can be built on an ink blot that enemies pour out of
    const bx = c[0] + .5, by = c[1] + .5;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS - 1; x++) if (!tiles.has(x + ',' + y) && (x + .5 - bx) ** 2 + (y + .5 - by) ** 2 < 2.56) blocked.add(x + ',' + y);
  }
  if (twist === 'blots') {
    // Blotted pages: clumps of ink 2-3 tiles off the path, right where towers would want to go
    const r3 = mul(seed + 313), cand = [];
    const pathTiles = [...tiles].map(t => t.split(',').map(Number));
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
      if (tiles.has(x + ',' + y) || blocked.has(x + ',' + y)) continue;
      let dmin = 1e9; for (const [px, py] of pathTiles) dmin = Math.min(dmin, (px - x) ** 2 + (py - y) ** 2);
      if (dmin >= 6 && dmin <= 12) cand.push([x, y]);   // 2.5-3.5 tiles from the path
    }
    const want = 4 + Math.min(3, Math.floor(page / 2));
    for (let k = 0; k < 200 && blots.length < want && cand.length; k++) {
      const [x, y] = cand[Math.floor(r3() * cand.length)];
      if (blots.some(b => (b[0] - x) ** 2 + (b[1] - y) ** 2 < 25)) continue;
      const r = 1.1 + r3() * .5; blots.push([x + .5, y + .5, r, r3() * 6]);
      for (let yy = y - 3; yy <= y + 3; yy++) for (let xx = x - 3; xx <= x + 3; xx++)
        if (xx >= 0 && yy >= 0 && xx < COLS - 1 && yy < ROWS && !tiles.has(xx + ',' + yy) && (xx - x) ** 2 + (yy - y) ** 2 <= r * r) blocked.add(xx + ',' + yy);
    }
  }
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS - 1; x++) {
    if (near(x, y) || blocked.has(x + ',' + y)) continue;
    const v = r2();
    if (v < .14) { deco.push([x, y, v < .05 ? 0 : v < .12 ? 1 : 2]); blocked.add(x + ',' + y); }
  }
  // routes enemies walk: the main path, and for Two wells the branch that joins it
  const route = cells => {
    const pts = [...cells.map(p => { const q = ctr(p); return [q[0] + .5, q[1] + .5]; }), [33, cl[1] + .5]], cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, cum, len: cum[cum.length - 1] };
  };
  const routes = [route(path)];
  if (gen.path2) routes.push(route([...gen.path2, ...path.slice(gen.merge)]));
  const m = { tiles, blocked, deco, stains, blots, routes, pts: routes[0].pts, cum: routes[0].cum, len: routes[0].len, seed, gen, tunnels: [] };
  if (twist === 'fade') {
    // Faded ink: smudged stretches of the main path (not the first or last few tiles) where enemies go underground
    const r4 = mul(seed + 717), n = 1 + (page >= 3 ? 1 : 0) + (page >= 5 ? 1 : 0), L = m.len;
    for (let k = 0; k < 60 && m.tunnels.length < n; k++) {
      const len = 4 + r4() * 3, s0 = 6 + r4() * (L - 13 - len);
      if (s0 < 6 || m.tunnels.some(([a, b]) => s0 < b + 4 && s0 + len > a - 4)) continue;
      m.tunnels.push([s0, s0 + len]);
    }
    m.tunnels.sort((a, b) => a[0] - b[0]);
  }
  return m;
}
function posAt(s, r = 0) {
  const m = map.routes ? (map.routes[r] || map.routes[0]) : map;
  if (s <= 0) return m.pts[0];
  for (let i = 1; i < m.pts.length; i++) if (s <= m.cum[i]) {
    const f = (s - m.cum[i - 1]) / (m.cum[i] - m.cum[i - 1]), a = m.pts[i - 1], b = m.pts[i];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }
  return m.pts[m.pts.length - 1];
}

// ============================================================ drawing helpers
function ell(c, x, y, rx, ry, col) { c.fillStyle = col; c.beginPath(); c.ellipse(x, y, Math.max(rx, .01), Math.max(ry, .01), 0, 0, 7); c.fill(); }
function tri(c, a, b, d, col) { c.fillStyle = col; c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.lineTo(d[0], d[1]); c.fill(); }
function rrect(c, x, y, w, h, r) { c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); }
// a wobbling ink blob; h1/h2 set how many lumps it has, sk makes it lopsided
function vblob(c, cx, cy, rx, ry, ph, amp, h1 = 3, h2 = 7, sk = 0) {
  const n = 36, p = [];
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, l = 1 + amp * Math.sin(h1 * a + ph) + amp * .6 * Math.sin(h2 * a - ph * 1.3) + sk * Math.sin(a + 1.2); p.push([cx + Math.cos(a) * rx * l, cy + Math.sin(a) * ry * l]); }
  const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  c.beginPath(); const s0 = m(p[n - 1], p[0]); c.moveTo(s0[0], s0[1]);
  for (let i = 0; i < n; i++) { const q = m(p[i], p[(i + 1) % n]); c.quadraticCurveTo(p[i][0], p[i][1], q[0], q[1]); }
  c.closePath();
}
function inkBody(c, cx, cy, rx, ry, ph, amp, h1, h2, sk) {
  c.fillStyle = I; c.globalAlpha = .18; vblob(c, cx, cy, rx * 1.11, ry * 1.12, ph, amp, h1, h2, sk); c.fill(); c.globalAlpha = 1;
  vblob(c, cx, cy, rx, ry, ph, amp, h1, h2, sk); c.fill();
}
function drip(c, x, y, len) { c.fillStyle = I; c.fillRect(x, y, 1.6, Math.max(len, .2)); c.beginPath(); c.arc(x + .8, y + len, 1.1, 0, 7); c.fill(); }
function maw(c, cx, cy, w, h) {
  c.save(); c.beginPath(); c.ellipse(cx, cy, w, h, 0, 0, 7); c.fillStyle = D; c.fill(); c.clip();
  for (let x = cx - w + .6; x < cx + w; x += 1.3) { tri(c, [x - .5, cy - h - .1], [x + .5, cy - h - .1], [x, cy - h + 1.5], W); tri(c, [x + .15, cy + h + .2], [x + 1.15, cy + h + .2], [x + .65, cy + h - 1.3], W); }
  c.restore();
}
function flash(c, x, y, s) {
  c.fillStyle = W; c.strokeStyle = I; c.lineWidth = .35; c.beginPath();
  for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2 - Math.PI / 2, r = i % 2 ? s * .45 : s; c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  c.closePath(); c.fill(); c.stroke();
}
function cap(c, r) { ell(c, 0, 0, r, r, I); ell(c, 0, 0, r - 1, r - 1, W); ell(c, 0, 0, 1.1, 1.1, I); }
function pips(c, n) {
  for (let i = 0; i < n; i++) {
    const x = 5 + i * 3.6, y = 22;
    c.fillStyle = W; c.strokeStyle = I; c.lineWidth = .55; c.beginPath();
    c.moveTo(x, y - 1.6); c.lineTo(x + 1.6, y); c.lineTo(x, y + 1.6); c.lineTo(x - 1.6, y); c.closePath(); c.fill(); c.stroke();
  }
}

// ------------------------------------------------------------ tower art (24-unit box)
function fort(c) {
  c.fillStyle = I; rrect(c, 2, 2, 20, 20, 1); c.fill();
  c.fillStyle = M; c.fillRect(3, 3, 18, 18);
  c.fillStyle = D; c.fillRect(18, 8, 3, 13); c.fillRect(15, 18, 6, 3);
  c.fillStyle = I;
  [[9, 3, 1, 3], [14, 3, 1, 3], [9, 18, 1, 3], [14, 18, 1, 3], [3, 9, 3, 1], [3, 14, 3, 1], [18, 9, 3, 1], [18, 14, 3, 1]].forEach(r => c.fillRect(r[0], r[1], r[2], r[3]));
  c.fillRect(6, 6, 12, 12); c.fillStyle = L; c.fillRect(7, 7, 10, 10);
}
function drawTurret(c, branch, a, fl, side, rank) {
  fort(c);
  c.save(); c.translate(12, 12); c.rotate(a);
  if (branch === 'tower') {
    // the plain starting tower: a short, stubby barrel
    c.fillStyle = I; rrect(c, -2, -8.5, 4, 7, .6); c.fill();
    c.fillStyle = W; c.fillRect(-1, -7.3, 2, 5);
    if (fl) flash(c, 0, -10, 1.8);
    cap(c, 4);
  } else if (branch === 'rifle') {
    // the rifle: a long thin barrel with a scope
    c.fillStyle = I; rrect(c, -1.6, -13, 3.2, 12, .5); c.fill();
    c.fillStyle = W; c.fillRect(-.6, -11.8, 1.2, 9.5);
    c.fillStyle = I; rrect(c, 1.2, -6.5, 2.4, 5, .8); c.fill(); ell(c, 2.4, -6.5, 1.2, .6, M);
    c.fillStyle = I; c.fillRect(-2.4, -13.4, 4.8, 1.4);
    if (fl) flash(c, 0, -15, 2);
    cap(c, 4);
  } else if (branch === 'shotgun') {
    c.fillStyle = I; rrect(c, -3, -9, 6, 8, .8); c.fill();
    c.fillStyle = W; c.fillRect(-2, -8, 4, 6);
    c.fillStyle = I; c.beginPath(); c.moveTo(-3, -8.6); c.lineTo(3, -8.6); c.lineTo(5.2, -12.8); c.lineTo(-5.2, -12.8); c.closePath(); c.fill();
    [-2.6, 0, 2.6].forEach(x => ell(c, x, -12, .6, .45, M));
    if (fl) flash(c, 0, -14, 3);
    cap(c, 4.6);
  } else if (branch === 'quill') {
    // the Quill: a long nib on a feather shaft, like a pen aimed at the page
    c.fillStyle = I; c.beginPath(); c.moveTo(-1.4, -2); c.lineTo(1.4, -2); c.lineTo(.4, -17); c.lineTo(-.4, -17); c.closePath(); c.fill();
    c.fillStyle = W; c.fillRect(-.25, -15, .5, 9);
    c.fillStyle = I; c.beginPath(); c.moveTo(0, -1); c.quadraticCurveTo(-5.2, -3, -4, -10); c.quadraticCurveTo(-1.5, -7, 0, -4); c.fill();
    c.beginPath(); c.moveTo(0, -1); c.quadraticCurveTo(4.6, -2.6, 3.2, -8.6); c.quadraticCurveTo(1.2, -6.5, 0, -4); c.fill();
    c.strokeStyle = W; c.lineWidth = .35; c.beginPath(); for (let i = 0; i < 4; i++) { c.moveTo(-.4, -2.4 - i * 1.6); c.lineTo(-2.8 + i * .3, -3.8 - i * 1.6); c.moveTo(.4, -2.4 - i * 1.6); c.lineTo(2.4 - i * .3, -3.6 - i * 1.5); } c.stroke();
    if (fl) flash(c, 0, -18.5, 1.6);
    cap(c, 4);
  } else if (branch === 'mg') {
    c.fillStyle = I; rrect(c, -4, -12.8, 3, 11.5, .6); c.fill(); rrect(c, 1, -12.8, 3, 11.5, .6); c.fill();
    c.fillStyle = W; c.fillRect(-3, -11.3, 1, 8.5); c.fillRect(2, -11.3, 1, 8.5);
    c.fillStyle = I; c.fillRect(-4.6, -8, 9.2, 1.7);
    ell(c, 5.3, 2.2, 2.6, 2.6, I); ell(c, 5.3, 2.2, 1.7, 1.7, M);
    if (fl) flash(c, side ? -2.5 : 2.5, -14, 1.6);
    cap(c, 4.6);
  } else {
    c.fillStyle = I; rrect(c, -2, -11.5, 4, 10, .6); c.fill();
    c.fillStyle = W; c.fillRect(-1, -10, 2, 7.5);
    c.fillStyle = I; rrect(c, -3, -12, 6, 2, .5); c.fill();
    if (fl) flash(c, 0, -13.8, 2.2);
    cap(c, 4);
  }
  c.restore();
  if (rank) pips(c, rank);
}
function roundBase(c) {
  ell(c, 12, 12, 11.6, 11.6, I); ell(c, 12.6, 12.6, 10.4, 10.4, D); ell(c, 11.7, 11.7, 10, 10, M);
  for (let k = 0; k < 8; k++) { const r = k * Math.PI / 4; ell(c, 12 + Math.cos(r) * 8.5, 12 + Math.sin(r) * 8.5, 1, 1, D); }
  ell(c, 12, 12, 6.6, 6.6, I); ell(c, 12, 12, 5.6, 5.6, L);
}
// rec: recoil 0..1, pulse: seconds since the last shockwave pulse
function drawCannon(c, branch, a, fl, rec, pulse, rank) {
  if (branch === 'shock') {
    const sq = pulse < .06 ? .72 : pulse < .14 ? .9 : 1;
    roundBase(c);
    for (let k = 0; k < 8; k++) { c.save(); c.translate(12, 12); c.rotate(k * Math.PI / 4 + Math.PI / 8); c.fillStyle = D; c.fillRect(-.6, -10.4, 1.2, 2.6); c.restore(); }
    ell(c, 12, 12, 4.4 * sq, 4.4 * sq, I); ell(c, 12, 12, 3.4 * sq, 3.4 * sq, W);
    for (let k = 0; k < 6; k++) { const an = k * Math.PI / 3; ell(c, 12 + Math.cos(an) * 2.2 * sq, 12 + Math.sin(an) * 2.2 * sq, .4, .4, I); }
  } else if (branch === 'mortar') {
    roundBase(c);
    c.save(); c.translate(12, 12); c.rotate(a);
    c.strokeStyle = I; c.lineWidth = 1.3; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-5.5, 4); c.lineTo(-3, -1.5); c.moveTo(5.5, 4); c.lineTo(3, -1.5); c.stroke();
    ell(c, 0, 3.5, 4.5, 2, I); ell(c, 0, 3.3, 3.5, 1.3, D);
    ell(c, 0, -3 + rec, 6.3, 6.3, I); ell(c, 0, -3 + rec, 5, 5, M);
    c.strokeStyle = L; c.lineWidth = .7; c.beginPath(); c.arc(0, -3 + rec, 4.2, Math.PI * 1.05, Math.PI * 1.55); c.stroke();
    ell(c, 0, -3 + rec, 3.4, 3.4, H);
    if (fl) { c.globalAlpha = .7; c.strokeStyle = M; c.lineWidth = .8; c.beginPath(); c.arc(0, -3, 5, 0, 7); c.stroke(); c.globalAlpha = 1; }
    c.restore();
  } else {
    roundBase(c);
    c.save(); c.translate(12, 12); c.rotate(a);
    c.save(); c.translate(0, rec * 1.8);
    c.fillStyle = I; rrect(c, -5, -11, 10, 10.5, 1.2); c.fill();
    c.fillStyle = W; rrect(c, -3, -9.3, 6, 7.5, .8); c.fill();
    c.fillStyle = I; c.fillRect(-5, -7, 10, 1.8); rrect(c, -6, -12, 12, 3, 1); c.fill();
    ell(c, 0, -10.5, 3, .8, D);
    if (fl) flash(c, 0, -13.8, 3.2);
    c.restore();
    cap(c, 4.6);
    c.restore();
  }
  if (rank) pips(c, rank);
}
// the Ink Well: a pot and quill; the ripple shows its slowing area
// kind: 'inkwell' | 'deep' (bigger, darker pot overflowing) | 'burn' (flames from the mouth, no quill)
// Stitcher: an ink pot with a spool of thread on top and a needle stuck through it; each pulse sends out a ring of stitches
function drawStitcher(c, t = 0, pulse = 9, rank = 0) {
  if (pulse < .5) { const q = pulse / .5; c.strokeStyle = I; c.globalAlpha = 1 - q; c.lineWidth = .6; c.setLineDash([1.2, .8]); c.beginPath(); c.arc(12, 13, 6 + q * 8, 0, 7); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; }
  ell(c, 12, 17.5, 8.5, 5.2, I); ell(c, 12, 16.8, 7.5, 4.3, M);
  c.fillStyle = I; rrect(c, 6.5, 6.5, 11, 8.5, 1.6); c.fill();
  c.fillStyle = W; for (let i = 0; i < 4; i++) c.fillRect(7.3, 7.6 + i * 1.8, 9.4, .7);   // wound thread
  c.fillStyle = I; rrect(c, 5.6, 5.6, 12.8, 1.8, .6); c.fill(); rrect(c, 5.6, 14.2, 12.8, 1.8, .6); c.fill();
  c.save(); c.translate(12, 9); c.rotate(-.5 + Math.sin(t * 1.5) * .06);   // the needle, nudged by the thread
  c.fillStyle = I; c.beginPath(); c.moveTo(-.7, 4); c.lineTo(.7, 4); c.lineTo(.25, -10); c.lineTo(-.25, -10); c.closePath(); c.fill();
  ell(c, 0, 2.6, .35, .9, W);
  c.strokeStyle = I; c.lineWidth = .45; c.beginPath(); c.moveTo(0, 2.6); c.quadraticCurveTo(3.5, 4, 5, 8); c.stroke();
  c.restore();
  for (let i = 0; i < rank; i++) ell(c, 8 + i * 4, 21.6, .9, .9, I);
}
function drawInkwell(c, t, rank, kind = 'inkwell') {
  const deep = kind === 'deep', burn = kind === 'burn', r = (t * .6) % 1;
  c.strokeStyle = M; c.globalAlpha = (1 - r) * .75; c.lineWidth = .6; c.setLineDash(burn ? [.9, .6] : []);
  c.beginPath(); c.ellipse(12, 17, 8 + r * 4, (8 + r * 4) * .42, 0, 0, 7); c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
  if (deep) { c.globalAlpha = .85; ell(c, 12, 19.6, 11, 2.6, I); c.globalAlpha = 1; }
  ell(c, 12, 16, deep ? 9.6 : 9, deep ? 6.4 : 6, I); ell(c, 12, 15.3, deep ? 8.6 : 8, deep ? 5.4 : 5, deep ? D : M); ell(c, 8.5, 14, 2.4, 1.4, deep ? M : L);
  c.fillStyle = I; rrect(c, deep ? 6.5 : 7, 5.5, deep ? 11 : 10, 8.5, 1.6); c.fill();
  c.fillStyle = M; rrect(c, deep ? 7.5 : 8, 6.5, deep ? 9 : 8, 6.5, 1); c.fill();
  ell(c, 12, 6.2, deep ? 5.6 : 5, deep ? 2.2 : 2, I); ell(c, 12, 6.2, deep ? 4.2 : 3.6, deep ? 1.4 : 1.2, deep ? H : D);
  if (deep) { drip(c, 6.8, 7, 3.5 + Math.sin(t * 1.6) * 1.5); drip(c, 15.8, 7.5, 4.5 + Math.cos(t * 1.3) * 1.6); drip(c, 10.6, 8, 2 + Math.sin(t * 2.2 + 1)); }
  if (burn) {
    for (let i = 0; i < 4; i++) { const e = (t * .7 + i * .25) % 1; c.globalAlpha = 1 - e; ell(c, 12 + Math.sin(i * 3.1 + t * 2) * 3, 4 - e * 8, .45, .45, i % 2 ? I : M); }
    c.globalAlpha = 1;
    [[9.8, 1.5, 5, 0], [12, 2.2, 7.5, 1.7], [14.2, 1.5, 5, 3.3]].forEach(([x, w, h, ph]) => {
      const hh = h + Math.sin(t * 7 + ph) * 1.4, tx = x + Math.sin(t * 6 + ph) * .8;
      c.fillStyle = W; c.strokeStyle = I; c.lineWidth = .45; c.beginPath(); c.moveTo(x - w, 6.6); c.quadraticCurveTo(x - w * 1.2, 6.6 - hh * .5, tx, 6.6 - hh); c.quadraticCurveTo(x + w * 1.2, 6.6 - hh * .5, x + w, 6.6); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = L; c.beginPath(); c.moveTo(x - w * .45, 6.6); c.quadraticCurveTo(x - w * .5, 6.6 - hh * .3, tx * .3 + x * .7, 6.6 - hh * .55); c.quadraticCurveTo(x + w * .5, 6.6 - hh * .3, x + w * .45, 6.6); c.closePath(); c.fill();
    });
  } else {
    ell(c, 10.8 + Math.sin(t * 2) * .5, 5.9, .8, .3, W);
    c.strokeStyle = I; c.lineWidth = .9; c.lineCap = 'round'; c.beginPath(); c.moveTo(12.8, 6.1); c.lineTo(21.5, -.8); c.stroke();
    c.fillStyle = W; c.beginPath(); c.moveTo(15.3, 4.1); c.quadraticCurveTo(15.5, .2, 22, -1.1); c.quadraticCurveTo(20.8, 3.5, 15.3, 4.1); c.fill(); c.lineWidth = .4; c.stroke();
  }
  if (rank) pips(c, rank);
}
// modifier icons
function drawWhet(c) {
  c.save(); c.translate(12, 13); c.rotate(-.5);
  c.fillStyle = I; rrect(c, -8, -4, 16, 8, 2); c.fill();
  c.fillStyle = M; rrect(c, -7, -3, 14, 6, 1.5); c.fill();
  c.strokeStyle = L; c.lineWidth = .6; c.beginPath();
  for (let i = -5; i < 6; i += 2.5) { c.moveTo(i, -2.5); c.lineTo(i + 1.5, 2.5); }
  c.stroke(); c.restore();
}
function drawPoison(c) {
  ell(c, 12, 15, 6.5, 6.5, I); c.fillStyle = I; c.fillRect(10, 4, 4, 6);
  ell(c, 12, 15, 5.2, 5.2, M); ell(c, 12, 16.5, 4.5, 3, D); ell(c, 10, 12.5, 1.4, 1, L);
  c.fillStyle = I; c.fillRect(9, 3, 6, 2);
  ell(c, 14, 17, .9, .9, M); ell(c, 10.5, 18, .6, .6, M);
}
// Trap: a toothed iron ring around a pool of sticky ink
function drawTrap(c, t = 0) {
  c.fillStyle = I; c.beginPath();
  for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, r = i % 2 ? 7.4 : 9.6; c.lineTo(12 + Math.cos(a) * r, 12 + Math.sin(a) * r); }
  c.closePath(); c.fill();
  ell(c, 12, 12, 6.2, 6.2, M); ell(c, 12, 12, 5, 5, I);
  const b = (t * .7) % 1; c.globalAlpha = .5 * (1 - b); c.strokeStyle = W; c.lineWidth = .5; c.beginPath(); c.arc(12, 12, 1 + b * 3.5, 0, 7); c.stroke(); c.globalAlpha = 1;
}
function drawSpy(c) {
  // a brass spyglass, drawn in ink
  c.save(); c.translate(12, 13); c.rotate(-.45);
  c.fillStyle = I; rrect(c, -9, -2.6, 7, 5.2, 1); c.fill(); rrect(c, -2.5, -3.2, 6.5, 6.4, 1); c.fill(); rrect(c, 3.5, -4, 6, 8, 1.2); c.fill();
  c.fillStyle = M; rrect(c, -8.2, -1.8, 5.4, 3.6, .8); c.fill(); rrect(c, -1.7, -2.4, 4.9, 4.8, .8); c.fill(); rrect(c, 4.3, -3.2, 4.4, 6.4, 1); c.fill();
  c.fillStyle = L; c.fillRect(-1.7, -2.4, 4.9, 1.2); c.fillRect(4.3, -3.2, 4.4, 1.4);
  ell(c, 9.6, 0, 1, 3.6, W); c.restore();
}
function drawGear(c) {
  // a clockwork cog
  c.save(); c.translate(12, 13);
  c.fillStyle = I;
  for (let i = 0; i < 8; i++) { c.save(); c.rotate(i * Math.PI / 4); rrect(c, -1.6, -9, 3.2, 4, .6); c.fill(); c.restore(); }
  ell(c, 0, 0, 6.8, 6.8, I); ell(c, 0, 0, 5.6, 5.6, M); ell(c, -1.2, -1.2, 3, 3, L); ell(c, 0, 0, 2.2, 2.2, I); ell(c, 0, 0, 1, 1, W);
  c.restore();
}
const MOD_ICON = { whet: drawWhet, poison: drawPoison, spy: drawSpy, gear: drawGear };

// ------------------------------------------------------------ enemy art (24-unit box, body centred near 12,15)
// Seep: same face on every variant, different silhouette. [x, y, base length] per drip.
const SEEP_VARIANTS = [
  { rx: 8, ry: 7.5, amp: .14, h1: 3, h2: 7, sk: 0, cy: 14, drips: [[5.2, 17, 2.5], [15.2, 18, 2.5], [10.2, 19.5, 1.2]] },
  { rx: 9.2, ry: 6.4, amp: .16, h1: 2, h2: 5, sk: 0, cy: 15, drips: [[3.6, 17.5, 2], [8.4, 19.6, 1.4], [13.4, 19.8, 2.2], [18, 17.8, 1.6]] },
  { rx: 6.9, ry: 8.6, amp: .17, h1: 4, h2: 9, sk: 0, cy: 13.4, drips: [[7.4, 19, 3.2], [14, 19.8, 2.4]] },
  { rx: 8.4, ry: 7.1, amp: .2, h1: 3, h2: 5, sk: .14, cy: 14.2, drips: [[4.8, 17.6, 1.8], [10.6, 20, 2.6], [16.2, 18.4, 1.6]] }
];
// Three candidate looks for the Smear: big ink slugs facing +x (forward). Picked one becomes drawSmear.
// A: Slug — long tapered body, ridged back, two eye stalks
function smearSlug(c, t) {
  const w = x => 6.2 * Math.pow(Math.sin(Math.PI * Math.min(.999, Math.max(.001, x / 24)) ), .7);
  c.fillStyle = I; c.globalAlpha = .2; c.beginPath();
  for (let x = 0; x <= 24; x += .5) c.lineTo(x, 14.4 - w(x) * 1.12 - (x > 15 ? (x - 15) * .12 : 0));
  for (let x = 24; x >= 0; x -= .5) c.lineTo(x, 15.6 + w(x) * .55); c.fill(); c.globalAlpha = 1;
  c.beginPath();
  for (let x = 0; x <= 24; x += .5) { const ripple = Math.sin(x * 1.3 - t * 3) * .35 * (x / 24); c.lineTo(x, 14.4 - w(x) - (x > 15 ? (x - 15) * .12 : 0) + ripple); }
  for (let x = 24; x >= 0; x -= .5) c.lineTo(x, 15.4 + w(x) * .45); c.fill();
  c.strokeStyle = W; c.globalAlpha = .28; c.lineWidth = .5; c.beginPath();
  for (let x = 3; x <= 19; x += .5) c.lineTo(x, 14.4 - w(x) * .72 + Math.sin(x * 1.3 - t * 3) * .3); c.stroke();
  for (let k = 0; k < 5; k++) { const x = 5 + k * 3; c.beginPath(); c.arc(x, 14.6 - w(x) * .3, .7, 0, 7); c.stroke(); }
  c.globalAlpha = 1;
  dripsAnim(c, [[4, 18, 1.6], [9, 19.5, 2.2], [14, 20, 1.6], [18.5, 19.2, 2]], t);
  const sw = Math.sin(t * 2) * .6;
  c.strokeStyle = I; c.lineWidth = .9; c.lineCap = 'round';
  c.beginPath(); c.moveTo(19.6, 10); c.quadraticCurveTo(20.6, 6.5, 22.2 + sw, 4.4); c.moveTo(17.8, 10.2); c.quadraticCurveTo(17.6, 6.8, 18.6 - sw, 4.6); c.stroke();
  for (const [x, y] of [[22.2 + sw, 4.4], [18.6 - sw, 4.6]]) { ell(c, x, y, 1.35, 1.35, I); ell(c, x, y, .9, .9, W); ell(c, x + .3, y + .1, .42, .42, I); }
  c.strokeStyle = W; c.globalAlpha = .7; c.lineWidth = .4; c.beginPath(); c.moveTo(20.6, 15.2); c.quadraticCurveTo(22.4, 15.8, 23.4, 14.9); c.stroke(); c.globalAlpha = 1;
}
// B: Tar mound — a low bubbling dome with a row of eyes and a dripping skirt
function smearMound(c, t) {
  inkBody(c, 3.6, 18.2, 4.4, 2.6, t * .8, .12, 2, 5, 0);
  inkBody(c, 12.5, 15.6, 11, 6.6, t * .9, .07, 3, 6, .06);
  dripsAnim(c, [[2.6, 19.6, 1.6], [6.6, 20.8, 2.6], [11, 21.4, 1.8], [15.4, 21.2, 2.8], [19.6, 20.2, 2]], t);
  for (let k = 0; k < 6; k++) {   // bubbles rising and popping on its back
    const ph = (t * .6 + k * .37) % 1, x = 6 + k * 2.6, y = 11.4 + Math.sin(k * 2.3) * 1.4, r = .3 + ph * 1.1;
    c.strokeStyle = W; c.lineWidth = .4; c.globalAlpha = .55 * (1 - ph); c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke();
  }
  c.globalAlpha = 1;
  [[17.2, 13.4, 1.1], [19.8, 13, 1.25], [22, 14.2, .9]].forEach(([x, y, r], i) => { const bl = Math.sin(t * 1.4 + i * 2) > .94 ? .2 : 1; ell(c, x, y, r, r * bl, W); ell(c, x + .3, y + .1, r * .45, r * .45 * bl, I); });
  c.strokeStyle = W; c.globalAlpha = .6; c.lineWidth = .45; c.beginPath(); c.moveTo(17.4, 17.4); c.quadraticCurveTo(20, 18.6, 22.8, 17); c.stroke(); c.globalAlpha = 1;
}
// C: Ink tongue — a flat spreading smear with a raised front hump, an upright toothed mouth and a cluster of small eyes
function smearTongue(c, t) {
  c.strokeStyle = I; c.lineCap = 'round';
  for (let k = 0; k < 5; k++) { c.globalAlpha = .45; c.lineWidth = .7 + (k % 2) * .5; const y = 16.2 + k * 1.1; c.beginPath(); c.moveTo(-1 - k * .8 + Math.sin(t + k) * .4, y); c.lineTo(8, y - .3); c.stroke(); }
  c.globalAlpha = 1;
  inkBody(c, 10.5, 18, 10.5, 3.6, t * .9, .1, 3, 7, 0);
  inkBody(c, 17.6, 13.6, 5.8, 6.6, t * 1.1, .08, 2, 5, .1);
  dripsAnim(c, [[6, 20, 1.4], [12, 20.8, 2], [16.8, 19.6, 1.6]], t);
  maw(c, 21.2, 14.2, 1.5, 3.4);
  [[15.2, 10.2, .75], [17, 9.2, .95], [18.8, 9.8, .7], [15.8, 12.2, .55], [19.6, 11.4, .5], [17.4, 11.2, .45]].forEach(([x, y, r], i) => { const bl = Math.sin(t * 1.7 + i * 1.9) > .93 ? .2 : 1; ell(c, x, y, r, r * bl, W); ell(c, x + .2, y + .1, r * .45, r * .45 * bl, I); });
}
// A + C: the Ink tongue body (streaks, flat smear, raised hump, upright mouth) with the Slug's two eye stalks
function smearHybrid(c, t) {
  c.strokeStyle = I; c.lineCap = 'round';
  for (let k = 0; k < 5; k++) { c.globalAlpha = .45; c.lineWidth = .7 + (k % 2) * .5; const y = 16.2 + k * 1.1; c.beginPath(); c.moveTo(-1 - k * .8 + Math.sin(t + k) * .4, y); c.lineTo(8, y - .3); c.stroke(); }
  c.globalAlpha = 1;
  inkBody(c, 10.5, 18, 10.5, 3.6, t * .9, .1, 3, 7, 0);
  inkBody(c, 17.6, 13.6, 5.8, 6.6, t * 1.1, .08, 2, 5, .1);
  dripsAnim(c, [[6, 20, 1.4], [12, 20.8, 2], [16.8, 19.6, 1.6]], t);
  maw(c, 21.2, 14.6, 1.5, 3.2);
  const sw = Math.sin(t * 2) * .6;
  c.strokeStyle = I; c.lineWidth = .95; c.lineCap = 'round';
  c.beginPath(); c.moveTo(18.6, 8.4); c.quadraticCurveTo(19.8, 4.8, 21.6 + sw, 2.6); c.moveTo(16.6, 8.6); c.quadraticCurveTo(16.2, 5, 17.4 - sw, 2.8); c.stroke();
  smearEyes(c, t, [[21.6 + sw, 2.6, 1.45], [17.4 - sw, 2.8, 1.05]], smearEyeStyle);
}
// eye styles being tried for the Smear (less cartoonish than a big white eye with a round pupil)
let smearEyeStyle = 'hollow';
function smearEyes(c, t, eyes, style) {
  eyes.forEach(([x, y, r], i) => {
    const look = Math.sin(t * .7 + i * 2.4) * .25;   // the eyes wander a little, not in sync
    if (style === 'lids') {
      // pinprick pupils under a heavy drooping lid, uneven sizes
      ell(c, x, y, r, r * .95, I); ell(c, x, y + .1, r * .72, r * .62, W); ell(c, x + .25 + look, y + .2, r * .13, r * .13, I);
      c.fillStyle = I; c.beginPath(); c.ellipse(x, y - r * .25, r * 1.02, r * .62, -.12, Math.PI, 0); c.lineTo(x + r, y + r * .05); c.quadraticCurveTo(x, y - r * .2 + Math.sin(t * .9 + i) * .08, x - r, y - r * .05); c.fill();
    } else if (style === 'slit') {
      // irregular eyeball with a thin vertical slit and veins
      c.fillStyle = I; c.beginPath(); c.ellipse(x, y, r * 1.08, r * .98, .3, 0, 7); c.fill();
      c.fillStyle = W; c.beginPath(); for (let k = 0; k <= 16; k++) { const a = k / 16 * Math.PI * 2, rr = r * (.8 + .08 * Math.sin(a * 3 + i)); k ? c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * .9) : c.moveTo(x + rr, y); } c.fill();
      c.strokeStyle = I; c.lineWidth = .1; c.beginPath(); for (let k = 0; k < 5; k++) { const a = k * 1.3 + i; c.moveTo(x + Math.cos(a) * r * .78, y + Math.sin(a) * r * .7); c.quadraticCurveTo(x + Math.cos(a + .3) * r * .5, y + Math.sin(a + .3) * r * .4, x + Math.cos(a - .2) * r * .35, y + Math.sin(a - .2) * r * .3); } c.stroke();
      c.fillStyle = I; c.beginPath(); c.ellipse(x + .2 + look, y, r * .12, r * .55, 0, 0, 7); c.fill();
    } else {
      // hollow: black sockets with a tiny pale pupil, weeping ink down the stalk
      ell(c, x, y, r * 1.05, r * 1.05, I); ell(c, x, y, r * .7, r * .7, H);
      ell(c, x + .2 + look, y + .1, r * .18, r * .18, W);
      c.fillStyle = I; c.fillRect(x - r * .45, y + r * .6, .32, 1 + Math.sin(t * 1.6 + i) * .4); c.beginPath(); c.arc(x - r * .45 + .16, y + r * .6 + 1 + Math.sin(t * 1.6 + i) * .4, .28, 0, 7); c.fill();
    }
  });
}
const SMEAR_LOOKS = { slug: smearSlug, mound: smearMound, tongue: smearTongue, hybrid: smearHybrid };
// The Smear: the Ink tongue body with eye stalks ending in hollow, weeping sockets (chosen from the mockups)
function drawSmear(c, t) { smearHybrid(c, t); }
// The Splat (chapter II boss): a squat sack of ink with a puckered spout on top that it fires globs from.
// It swells just before it spits (charge 0..1) and has the Smear's hollow weeping eyes low on its front.
function drawSplat(c, t, vi, charge = 0) {
  const sw = 1 + charge * .18, bob = Math.sin(t * 2.2) * .5;
  c.save(); c.translate(12, 19); c.scale(sw, 1 / Math.sqrt(sw)); c.translate(-12, -19);
  c.fillStyle = I; c.globalAlpha = .3; c.beginPath(); c.ellipse(12, 21.4, 10.5, 2, 0, 0, 7); c.fill(); c.globalAlpha = 1;
  inkBody(c, 12, 15 + bob * .3, 9.2, 7.4 - bob * .2, t * 1.2, .12, 3, 5, 0);
  // the spout: a short leaning tube ending in a pale puckered ring
  c.strokeStyle = I; c.lineCap = 'round'; c.lineWidth = 4.2;
  c.beginPath(); c.moveTo(13.5, 9.5 + bob * .3); c.quadraticCurveTo(15.5, 5.5, 18.2, 4 - charge); c.stroke();
  c.fillStyle = I; c.beginPath(); c.ellipse(18.6, 3.6 - charge, 2.6 + charge, 1.5 + charge * .6, -.5, 0, 7); c.fill();
  c.fillStyle = D; c.beginPath(); c.ellipse(18.7, 3.5 - charge, 1.3 + charge * .8, .7 + charge * .4, -.5, 0, 7); c.fill();
  c.restore();
  dripsAnim(c, [[5.5, 19.6, 1.6], [10.5, 21, 2.2], [17.5, 20, 1.4]], t);
  smearEyes(c, t, [[16.6, 15.4, 1.35], [12.8, 15.8, 1.05]], 'hollow');
}
// The Twins (chapter III): a pair of tall leaning teardrops, each with one big hollow eye and a frayed thread hanging
// from its side, the two halves of one stitch. vi 0 and 1 lean opposite ways so the pair mirror each other.
function drawTwin(c, t, vi = 0) {
  const L = vi ? -1 : 1, sway = Math.sin(t * 1.6 + vi * 1.5);
  c.fillStyle = I; c.globalAlpha = .3; c.beginPath(); c.ellipse(12, 21.3, 6.5, 1.4, 0, 0, 7); c.fill(); c.globalAlpha = 1;
  c.save(); c.translate(12, 21); c.rotate((.1 + sway * .04) * L); c.translate(-12, -21);
  inkBody(c, 12, 15.5, 6, 5.8, t, .1, 2, 4, 0);
  c.fillStyle = I; c.beginPath(); c.moveTo(6.6, 14); c.bezierCurveTo(7.5, 7, 10 + L * 2, 2 + sway * .4, 12 + L * 3.4, .6 + sway * .4);
  c.bezierCurveTo(13 + L * 1.5, 5, 17.6, 8, 17.4, 14); c.closePath(); c.fill();
  c.restore();
  dripsAnim(c, [[8, 19.6, 1.6], [14.6, 20, 2.6]], t);
  smearEyes(c, t, [[12 + L * .8, 12.2, 2.3]], 'slit');
  c.strokeStyle = W; c.lineWidth = .6; c.setLineDash([1.2, .7]); c.beginPath();
  c.moveTo(12 + L * 5.6, 14.5); c.quadraticCurveTo(12 + L * 8.6, 16 + sway * .4, 12 + L * 8, 20.5); c.stroke(); c.setLineDash([]);
}
// The Burrower (chapter IV): a low, humped ink worm with a toothed maw at the front, digging claws and a cluster
// of slit eyes. Underground it shows only as a moving mound of torn paper (drawn in render).
function drawBurrower(c, t) {
  const w = Math.sin(t * 3);
  c.fillStyle = I; c.globalAlpha = .3; c.beginPath(); c.ellipse(12, 21.2, 11, 1.6, 0, 0, 7); c.fill(); c.globalAlpha = 1;
  inkBody(c, 4.6, 17.4 + w * .3, 3.8, 3.1, t, .12, 3, 5, 0);
  inkBody(c, 9.2, 16.2 - w * .3, 4.6, 4.1, t + 1, .12, 3, 5, 0);
  inkBody(c, 15, 15.2 + w * .2, 5.6, 5.3, t + 2, .1, 3, 5, 0);
  c.strokeStyle = M; c.lineWidth = .5; c.lineCap = 'round';
  for (const [x, y, r] of [[4.6, 17.2, 2.6], [9.2, 15.8, 3.3], [14.4, 14.6, 4.2]]) { c.beginPath(); c.arc(x, y + 1.4, r, Math.PI * 1.15, Math.PI * 1.85); c.stroke(); }
  c.strokeStyle = I; c.lineWidth = 1.1;
  for (const [x, d] of [[13.4, 0], [17.4, 1]]) { const k = Math.sin(t * 6 + d * 2) * .6; c.beginPath(); c.moveTo(x, 19); c.lineTo(x + 1.2 + k, 21.2); c.lineTo(x + 2.4 + k, 20.6); c.stroke(); }
  maw(c, 19.6, 16.6, 2.2, 1.5);
  smearEyes(c, t, [[16.4, 11.4, 1.05], [18.6, 12.2, .8], [14.6, 12.4, .7]], 'slit');
}
// The Bleed (chapter V): a tall hunched blob split by pale cracks that pour ink. As it loses health it spills puddles
// that crawl back up as Seeps.
function drawBleed(c, t, vi = 0, hurt = 0) {
  const b = Math.sin(t * 1.3) * .4;
  c.fillStyle = I; c.globalAlpha = .35; c.beginPath(); c.ellipse(12, 21.2, 9.5 + hurt * 2, 1.8 + hurt * .5, 0, 0, 7); c.fill(); c.globalAlpha = 1;
  inkBody(c, 12, 13.6 + b * .2, 7.6, 8.2 - b * .2, t * .9, .13, 3, 5, .15);
  const cracks = [[[8, 9], [9.6, 11], [8.6, 13], [10, 15.5]], [[15.5, 8], [14.4, 10.4], [16, 12.6]], [[13, 16], [14.6, 17.2], [13.8, 19]]];
  c.strokeStyle = W; c.lineWidth = .55; c.lineJoin = 'round';
  cracks.slice(0, 1 + Math.min(2, Math.floor(hurt * 3))).forEach(pts => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); });
  dripsAnim(c, [[7.8, 19.8, 2 + hurt * 3], [11.6, 21, 2.6 + hurt * 4], [15.6, 20, 1.8 + hurt * 3]], t);
  maw(c, 12.6, 15.4, 2.6, 1.1);
  smearEyes(c, t, [[10.2, 10.8, 1.5], [14.4, 10.2, 1.2]], 'lids');
}
const dripsAnim = (c, list, t) => list.forEach(([x, y, len], i) => drip(c, x, y, len + Math.sin(t * (1.7 + i * .4) + i * 1.3) * Math.min(1.5, len * .6)));
function drawSeep(c, t, vi = 0) {
  const v = SEEP_VARIANTS[vi] || SEEP_VARIANTS[0], ph = t * 1.6, cy = v.cy;
  inkBody(c, 12, cy, v.rx, v.ry, ph, v.amp, v.h1, v.h2, v.sk);
  dripsAnim(c, v.drips, t);
  ell(c, 8.5, cy - 3.5, 2.3, 2.6, W); ell(c, 8.9, cy - 3, 1.1, 1.3, '#d9ccb0');
  ell(c, 16.4, cy - 4.4, .75, .85, W); ell(c, 17.5, cy - 3.1, .5, .6, W);
  maw(c, 12.5, cy + 1.6, 4.3, 2.1);
}
// Leech: a small lamprey-mouthed slug with a whipping tail; variants change body and tail
const LEECH_VARIANTS = [
  { rx: 6, ry: 5.2, h1: 3, tail: 1 }, { rx: 6.8, ry: 4.6, h1: 2, tail: 1.3 }, { rx: 5.4, ry: 5.8, h1: 4, tail: .8 }, { rx: 6.2, ry: 5, h1: 5, tail: 1.6 }
];
function drawLeech(c, t, vi = 0) {
  const v = LEECH_VARIANTS[vi] || LEECH_VARIANTS[0], ph = t * 3;
  c.strokeStyle = I; c.lineWidth = 2.6; c.lineCap = 'round';
  c.beginPath(); c.moveTo(15, 15); c.quadraticCurveTo(18.5, 15 + Math.sin(t * 6) * 3 * v.tail, 21 + v.tail, 16 + Math.sin(t * 6 + 1) * 1.5); c.stroke();
  inkBody(c, 11, 15, v.rx, v.ry, ph, .16, v.h1, 7, 0);
  ell(c, 8.6, 15, 2.8, 2.6, D);
  for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2 + t * .5; tri(c, [8.6 + Math.cos(a - .2) * 2.7, 15 + Math.sin(a - .2) * 2.5], [8.6 + Math.cos(a + .2) * 2.7, 15 + Math.sin(a + .2) * 2.5], [8.6 + Math.cos(a) * 1.6, 15 + Math.sin(a) * 1.5], W); }
  ell(c, 8.6, 15, 1.1, 1, H);
}
// Mass: a large heaving lump covered in eyes; splits into Leeches when it dies
const MASS_VARIANTS = [
  { rx: 10, ry: 8.5, h1: 3, h2: 7, sk: 0 }, { rx: 10.8, ry: 7.6, h1: 2, h2: 6, sk: .1 }, { rx: 9.2, ry: 9.2, h1: 4, h2: 8, sk: 0 }, { rx: 10.2, ry: 8.2, h1: 5, h2: 3, sk: .16 }
];
const MASS_EYES = [[7, 10, 1.6], [12, 7.8, 1.1], [16, 11, 2], [9, 15, 1], [15, 16, 1.3], [18.4, 8.6, .9], [5.4, 14, .9], [13, 12.4, .7]];
function drawMass(c, t, vi = 0) {
  const v = MASS_VARIANTS[vi] || MASS_VARIANTS[0], ph = t * 1.2;
  inkBody(c, 12, 14, v.rx, v.ry, ph, .18, v.h1, v.h2, v.sk);
  dripsAnim(c, [[4, 18, 3], [11, 20.5, 2], [17, 19, 2.5]], t);
  MASS_EYES.forEach(([x, y, r], i) => { const blink = Math.sin(t * .9 + i * 7.3) > .95 ? .12 : 1; ell(c, x, y + 1, r, r * 1.1 * blink, W); });
  c.strokeStyle = D; c.lineWidth = .7; c.beginPath(); c.moveTo(8.5, 18.5); c.lineTo(10.5, 17.5); c.lineTo(12.5, 18.6); c.lineTo(14.5, 17.4); c.lineTo(16.5, 18.6); c.stroke();
}
// Scrawl: a fast, twitchy tangle of scribbled ink with spikes; the scribble re-draws itself ~10 times a second.
// Variants change how dense and spiky the tangle is.
const SCRAWL_VARIANTS = [{ n: 24, spikes: 9, r: 4.6, core: 3.8 }, { n: 30, spikes: 6, r: 5.2, core: 3.4 }, { n: 18, spikes: 12, r: 4, core: 4.2 }, { n: 26, spikes: 8, r: 5.6, core: 3 }];
function drawScrawl(c, t, vi = 0) {
  const v = SCRAWL_VARIANTS[vi] || SCRAWL_VARIANTS[0], st = Math.floor(t * 10);
  const R2 = i => { const x = Math.sin(i * 12.9898 + st * 78.233 + vi * 4.1) * 43758.5453; return x - Math.floor(x); };
  c.strokeStyle = D; c.globalAlpha = .5; c.lineWidth = .6; c.beginPath(); c.moveTo(.5, 16); c.lineTo(3, 15.5); c.moveTo(0, 19); c.lineTo(2.5, 19); c.moveTo(1, 12.5); c.lineTo(3, 12.8); c.stroke(); c.globalAlpha = 1;
  c.strokeStyle = I; c.lineWidth = .8; c.lineJoin = 'round'; c.beginPath();
  for (let i = 0; i < v.n; i++) { const a = i * 2.4 + R2(i) * .6, r = 3 + R2(i + 50) * v.r, x = 12 + Math.cos(a) * r, y = 14 + Math.sin(a) * r; i ? c.lineTo(x, y) : c.moveTo(x, y); }
  c.stroke();
  c.lineWidth = .6; c.beginPath();
  for (let i = 0; i < v.spikes; i++) { const a = i * (Math.PI * 2 / v.spikes) + R2(i + 100) * .4, r2 = 8.5 + R2(i + 200) * 2.2; c.moveTo(12 + Math.cos(a) * 4, 14 + Math.sin(a) * 4); c.lineTo(12 + Math.cos(a) * r2, 14 + Math.sin(a) * r2); }
  c.stroke();
  vblob(c, 12, 14, v.core, v.core, t * 3, .2); c.fillStyle = I; c.fill();
  [[10.6, 13], [13.4, 12.6], [12.2, 15], [14.2, 15.2], [10.4, 15.6]].forEach(([x, y], i) => { if (R2(i + 300) > .2) ell(c, x, y, .45, .45, W); });
}
// Scribbler family: a tight ball of looping pencil scribble around an ink core, with two staring eyes.
// The big one splits into three Scribbles, and each Scribble into three Scrawlings.
function drawScribble(c, t, vi = 0, dense = 1) {
  const rot = t * .9;
  c.strokeStyle = I; c.lineWidth = .55; c.lineJoin = 'round'; c.beginPath();
  const n = Math.round(70 * dense);
  for (let i = 0; i <= n; i++) {
    const u = i / n * Math.PI * 2 * (4 + vi), r = 5.2 + 2.6 * Math.sin(u * 1.37 + vi) + .8 * Math.sin(u * 3.1 + t * 2);
    const x = 12 + Math.cos(u + rot) * r, y = 14 + Math.sin(u * 1.06 + rot) * r * .92;
    i ? c.lineTo(x, y) : c.moveTo(x, y);
  }
  c.stroke();
  vblob(c, 12, 14, 4.2, 4, t * 2, .15); c.fillStyle = I; c.fill();
  ell(c, 10.4, 13.4, 1.25, 1.35, W); ell(c, 13.8, 13.2, 1.1, 1.2, W);
  ell(c, 10.6, 13.7, .5, .55, I); ell(c, 13.9, 13.5, .45, .5, I);
}
// each break: a third of the health (so every generation adds up to the same total), smaller, faster, and less spine damage.
// Gen 4 copies are tiny and fragile, but 81 of them reaching the spine stains about 65% of it.
const SCRIB_GENS = [
  { size: 1.45, sp: .7,  stain: .15,  gold: 8, ink: 3, dense: 1.3 },
  { size: 1.12, sp: .85, stain: .06,  gold: 3, ink: 1, dense: 1 },
  { size: .88,  sp: 1,   stain: .03,  gold: 2, ink: 0, dense: .8 },
  { size: .68,  sp: 1.2, stain: .015, gold: 1, ink: 0, dense: .6 },
  { size: .52,  sp: 1.4, stain: .008, gold: 0, ink: 0, dense: .45 }
];
// vi carries the generation as well as the look: gen * 3 + variant
const drawScribblerG = (c, t, vi = 0) => drawScribble(c, t, vi % 3, SCRIB_GENS[Math.floor(vi / 3)].dense);
// Ooze: a tall, glossy, constantly dripping blob with a vertical toothed maw; it heals unless burning
const OOZE_VARIANTS = [{ rx: 7, ry: 8.5, h1: 3, h2: 7 }, { rx: 7.8, ry: 7.6, h1: 2, h2: 5 }, { rx: 6.2, ry: 9.2, h1: 4, h2: 9 }, { rx: 7.4, ry: 8.2, h1: 5, h2: 3 }];
function drawOoze(c, t, vi = 0) {
  const v = OOZE_VARIANTS[vi] || OOZE_VARIANTS[0], ph = t * 1.2;
  inkBody(c, 12, 12, v.rx, v.ry, ph, .1, v.h1, v.h2, 0);
  c.save(); c.beginPath(); c.ellipse(12, 14, 1.9, 4.3, 0, 0, 7); c.fillStyle = D; c.fill(); c.clip();
  for (let y = 10.3; y < 18; y += 1.4) { tri(c, [10, y - .45], [10, y + .45], [11.7, y], W); tri(c, [14, y + .25], [14, y + 1.15], [12.3, y + .7], W); }
  c.restore();
  ell(c, 9, 7, 1.1, 1.4, W); ell(c, 15, 7.5, 1.1, 1.4, W);
  c.strokeStyle = W; c.globalAlpha = .55; c.lineWidth = .5; c.beginPath(); c.arc(10, 10, 4.2, Math.PI * 1.1, Math.PI * 1.4); c.stroke(); c.globalAlpha = 1;
  dripsAnim(c, [[6, 16, 4], [10, 19.5, 2], [15, 17, 4], [18, 14, 3]], t);
}
// Husk Knight: a hollow helmet and shield pouring sludge; variants change the helmet's crest
function drawKnight(c, t, vi = 0) {
  const o = Math.sin(t * 3) * .5, ph = t * 1.6;
  inkBody(c, 11, 18, 7.5, 5, ph, .2, 3, 7, 0);
  c.fillStyle = I;
  if (vi === 0) { c.beginPath(); c.moveTo(10, 3 + o); c.lineTo(12, 3 + o); c.lineTo(11.2, -.5 + o); c.fill(); }
  else if (vi === 1) { c.beginPath(); c.moveTo(6, 4 + o); c.quadraticCurveTo(3.5, 1 + o, 3.8, -1 + o); c.lineTo(7.4, 3 + o); c.fill(); c.beginPath(); c.moveTo(16, 4 + o); c.quadraticCurveTo(18.5, 1 + o, 18.2, -1 + o); c.lineTo(14.6, 3 + o); c.fill(); }
  else if (vi === 2) { rrect(c, 7, .6 + o, 8, 2.4, 1); c.fill(); }
  else { c.beginPath(); c.moveTo(5, 4 + o); c.lineTo(11, -1.5 + o); c.lineTo(17, 4 + o); c.fill(); }
  rrect(c, 5, 2 + o, 12, 11, 2.2); c.fill();
  c.fillStyle = M; rrect(c, 6, 3 + o, 10, 9, 1.6); c.fill();
  c.fillStyle = L; c.globalAlpha = .8; c.fillRect(6.6, 3.6 + o, 1.3, 7.8); c.globalAlpha = 1;
  c.fillStyle = I; rrect(c, 6, 6 + o, 10, 2.6, 1); c.fill();
  ell(c, 9, 7.3 + o, .55, .55, W); ell(c, 13, 7.3 + o, .55, .55, W);
  drip(c, 8.2, 8.4 + o, 2.6 + Math.sin(t * 2) * 1.2); drip(c, 12.2, 8.4 + o, 2 + Math.cos(t * 2.3));
  c.fillStyle = I; rrect(c, 15, 12 + o, 7, 9, 1.8); c.fill();
  c.fillStyle = M; rrect(c, 16, 13 + o, 5, 7, 1.2); c.fill();
  drip(c, 17.2, 12.6 + o, 3 + Math.sin(t * 1.8) * 1.2);
}

// ============================================================ enemy types
// hp is a multiple of the wave's base health; sp a multiple of BASE_SPEED; stain = spine damage if it gets through
const ET = {
  seep:   { name: 'Seep',        hp: 1,    sp: 1,    stain: .08, gold: 3, armor: 0, size: 1,    draw: drawSeep,   nv: 4 },
  leech:  { name: 'Leech',       hp: .32,  sp: 1.3,  stain: .03, gold: 1, armor: 0, size: .6,   draw: drawLeech,  nv: 4 },
  mass:   { name: 'Mass',        hp: 2.8,  sp: .75,  stain: .12, gold: 6, armor: 0, size: 1.4,  draw: drawMass,   nv: 4, split: 3 },
  knight: { name: 'Husk Knight', hp: 2.4,  sp: .85,  stain: .12, gold: 7, armor: 6, size: 1.12, draw: drawKnight, nv: 4 },
  scrawl: { name: 'Scrawl',      hp: .6,   sp: 1.9,  stain: .06, gold: 3, armor: 0, size: .95,  draw: drawScrawl, nv: 4 },
  ooze:   { name: 'Ooze',        hp: 1.6,  sp: .9,   stain: .1,  gold: 5, armor: 0, size: 1.05, draw: drawOoze,   nv: 4, regen: .06 },
  // mini-boss: breaks into 3 smaller copies, 4 times over (1 > 3 > 9 > 27 > 81). See SCRIB_GENS.
  scribbler: { name: 'Scribbler', hp: 3,    sp: .7,   stain: .15, gold: 8, armor: 0, size: 1.45, draw: drawScribblerG, nv: 3, gens: 4, ink: 3 },
  // boss: the last wave of every chapter. A slow tank: leaves a slick trail and smudges modifiers beside the path
  smear:  { name: 'The Smear',   hp: 30,   sp: .38,  stain: .6,  gold: 60, armor: 0, size: 2.2,  draw: drawSmear,  nv: 1, boss: true, ink: 25 },
  // chapter II boss: lobs ink globs that jam a tower for a moment. Less health than the Smear; it wins by shutting towers off
  // chapter III: two at once, one from each blot; kill one and the other must die within TWIN_WINDOW or it revives its twin
  twin:   { name: 'The Twins',   hp: 16,   sp: .44,  stain: .4,  gold: 40, armor: 0, size: 1.8,  draw: drawTwin,   nv: 2, boss: true, ink: 15 },
  // chapter IV: dives underground (can't be hit) and stuns towers near the hole when it surfaces
  burrow: { name: 'The Burrower', hp: 30,  sp: .4,   stain: .6,  gold: 60, armor: 0, size: 2.2,  draw: drawBurrower, nv: 1, boss: true, ink: 25 },
  // chapter V: every 10% of health it loses spills a puddle that spawns Seeps
  bleed:  { name: 'The Bleed',   hp: 34,   sp: .34,  stain: .7,  gold: 60, armor: 0, size: 2.3,  draw: (c, t, vi) => drawBleed(c, t, vi), nv: 1, boss: true, ink: 25 },
  splat:  { name: 'The Splat',   hp: 24,   sp: .46,  stain: .5,  gold: 60, armor: 0, size: 2.1,  draw: (c, t, vi) => drawSplat(c, t, vi), nv: 1, boss: true, ink: 25 }
};
const isBossWave = () => R.page >= CH_PAGES && R.wave === WAVES;
// which boss ends each chapter
const CH_BOSS = ['smear', 'splat', 'twin', 'burrow', 'bleed'];
const bossType = (ch = R.ch) => CH_BOSS[ch - 1] || 'smear';
const BOSS_WARN = {
  smear: 'The Smear comes next wave: it smudges modifiers within a tile of the path, and its trail speeds enemies up.',
  splat: 'The Splat comes next wave: it spits ink on your towers, and a splattered tower stops for a moment.',
  twin: 'The Twins come next wave, one from each blot: kill both close together, or the survivor brings the other back.',
  burrow: 'The Burrower comes next wave: it tunnels where you can\'t hit it, and stuns towers near where it comes up.',
  bleed: 'The Bleed comes next wave: every wound spills a puddle that crawls back up as Seeps.'
};
const TWIN_WINDOW = 6, TWIN_REVIVES = 2;    // seconds to finish the second Twin; most revives per pair
const DIG_UP = 4, DIG_DOWN = 2.4, DIG_SPEED = 1.5, DIG_STUN = 1, DIG_RANGE = 1.8;   // Burrower: seconds above / below ground, speed underground, stun on surfacing and its reach
const BLEED_SEEPS = 3, BLEED_GAP = .5;      // Bleed: Seeps per puddle, seconds between them
const SPLAT_EVERY = 3.2, SPLAT_RANGE = 5, SPLAT_JAM = 1.6, SPLAT_FLY = .7;   // seconds between globs, tiles of reach, seconds a tower is jammed, glob flight time
const SMUDGE_REACH = 1.6;        // modifiers whose tile centre is this close to the Smear (each axis) get smudged
const baseHp = () => 18 * Math.pow(1.18, R.wave - 1) * Math.pow(1.35, R.page - 1) * Math.pow(CH_HP, R.ch - 1);
// how deep into the book this page is: sets enemy speed and which enemy types can appear
const depth = () => R.page + (R.ch - 1) * CH_PAGES;
const inkMult = (ch = R.ch) => Math.pow(CH_INK, ch - 1);
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
// one of the three copies a Scribbler breaks into
function scribChild(e, i) {
  const gen = (e.gen || 0) + 1, g = SCRIB_GENS[gen], c = makeEnemy('scribbler', Math.max(0, e.s - .15 - i * .3), e.u, e.r);
  c.gen = gen; c.max = c.hp = e.max / 3; c.sz = g.size * (.94 + Math.random() * .12); c.sp = e.sp / SCRIB_GENS[gen - 1].sp * g.sp;
  c.stain = g.stain; c.gold = g.gold; c.ink = g.ink; c.vi = gen * 3 + Math.floor(Math.random() * 3);
  return c;
}
function makeEnemy(type, s, u, r = 0) {
  if (!S.seen[type]) { S.seen[type] = 1; }   // the Enemies codex fills in as you meet each type
  const t = ET[type], hp = u * t.hp;
  return { type, s, r, hp, max: hp, u, armor: t.armor, alive: true, sp: BASE_SPEED * t.sp * (1 + .03 * (depth() - 1)), ph: Math.random() * 6,
    p: posAt(s, r), psn: [], vi: Math.floor(Math.random() * t.nv), sz: t.size * (.91 + Math.random() * .18), flip: Math.random() < .5 };
}
// which enemies a wave sends; new types appear on later pages (or right away with the testing switch)
function waveList(page, wave) {
  const all = S.testAll, list = [], seeps = 5 + wave * 2;
  for (let i = 0; i < Math.ceil(seeps / 2); i++) list.push(['seep', .75]);
  if ((page >= 2 || all) && wave % 2 === 0) for (let i = 0; i < 6 + wave; i++) list.push(['leech', .22]);
  if ((page >= 3 || all) && wave >= 2) for (let i = 0; i < Math.floor(wave / 2); i++) list.push(['mass', 1.4]);
  if ((page >= 4 || all) && wave >= 3) for (let i = 0; i < Math.floor((wave - 1) / 2); i++) list.push(['knight', 1.2]);
  if ((page >= 2 || all) && wave % 2 === 1 && wave >= 3) for (let i = 0; i < 2 + wave; i++) list.push(['scrawl', .5]);
  if ((page >= 5 || all) && wave >= 2) for (let i = 0; i < Math.floor(wave / 2); i++) list.push(['ooze', 1.1]);
  if ((page >= CH_PAGES + 1 || all) && wave >= 4) for (let i = 0; i < (wave >= 6 ? 2 : 1); i++) list.push(['scribbler', 2.2]);   // from Chapter II
  for (let i = 0; i < Math.floor(seeps / 2); i++) list.push(['seep', .75]);
  return list;
}

// ============================================================ cards and towers
// One tower card with one upgrade tree. tier sets branch costs; max = highest level at that stage.
// soon: shown in the shop but not buildable yet.
const TREE = {
  tower:   { name: 'Tower',       tier: 1, max: 3, kids: ['rifle', 'inkwell', 'cannon'] },
  rifle:   { name: 'Rifle',       tier: 2, max: 3, kids: ['shotgun', 'mg', 'quill'] },
  inkwell: { name: 'Ink Well',    tier: 2, max: 3, kids: ['deep', 'burn', 'stitch'] },
  cannon:  { name: 'Cannon',      tier: 2, max: 3, kids: ['mortar', 'shock'] },
  shotgun: { name: 'Shotgun',     tier: 3, max: 5, kids: [] },
  mg:      { name: 'Machine Gun', tier: 3, max: 5, kids: [] },
  deep:    { name: 'Deep Ink',    tier: 3, max: 5, kids: [] },
  burn:    { name: 'Burning Ink', tier: 3, max: 5, kids: [] },
  mortar:  { name: 'Mortar',      tier: 3, max: 5, kids: [] },
  shock:   { name: 'Shockwave',   tier: 3, max: 5, kids: [] },
  quill:   { name: 'Quill',       tier: 3, max: 5, kids: [] },   // Rifle line sniper: longest range, slow heavy shots
  stitch:  { name: 'Stitcher',    tier: 3, max: 5, kids: [] }    // Ink line: a pulse that stitches nearby enemies so damage spreads between them
};
// Specials: two passives per specialist tower. Each is unlocked once in the Index (a feature node on that tower's
// branch), then learned by a tower card with gold between pages, up to 3 levels. Levels are kept on the card (card.sp).
const SPECIALS = {
  shotgun: [{ id: 'slug', name: 'Slugs', desc: l => `Every 4th shot is one heavy slug: ${Math.round((.6 + .2 * l) * 100)}% of a full blast, through up to 3 enemies in a line` },
            { id: 'knock', name: 'Buckshot', desc: l => `Pellets knock enemies back ${(.12 * l).toFixed(2)} tiles (not bosses)` }],
  mg:      [{ id: 'inkr', name: 'Ink rounds', desc: l => `Hits slow enemies by ${10 + 5 * (l - 1)}% for 1 second` },
            { id: 'hot', name: 'Hot barrel', desc: l => `Fire rate climbs ${5 * l}% for each second of steady fire, up to 3 seconds` }],
  quill:   [{ id: 'rico', name: 'Ricochet', desc: l => `Shots bounce to a second enemy within 2.5 tiles for ${20 + 10 * l}% damage` },
            { id: 'exec', name: 'Signature', desc: l => `Finishes off any non-boss enemy it hits that is left below ${4 + 4 * l}% health` }],
  deep:    [{ id: 'drown', name: 'Drowning', desc: l => `Enemies in the pool for over 2 seconds take ${3 * l}% of a Seep's health per second` },
            { id: 'under', name: 'Undertow', desc: l => `Every 6 seconds the pool drags enemies in it back ${(.2 + .2 * l).toFixed(1)} tiles (not bosses)` }],
  burn:    [{ id: 'spread', name: 'Spreading flames', desc: l => `Burning enemies set others within 0.8 tiles alight for ${.5 + .5 * l}s` },
            { id: 'flash', name: 'Flashpoint', desc: l => `A kill in the pool bursts into flame: ${Math.round((.5 + .5 * l) * 100)}% of the pool's fire per second to enemies within 1 tile` }],
  stitch:  [{ id: 'unravel', name: 'Unravel', desc: l => `When a stitched enemy dies, the rest of its stitch take ${2 + 3 * l}% of its maximum health` },
            { id: 'weave', name: 'Tight weave', desc: l => `Stitches last ${l}s longer and hold ${2 * l} more enemies` }],
  mortar:  [{ id: 'napalm', name: 'Napalm', desc: l => `Shells leave a burning patch for 2s: ${5 + 5 * l}% of the shell's damage per second` },
            { id: 'scatter', name: 'Scatter shot', desc: l => `Every 3rd shell throws 3 bomblets at ${20 + 10 * l}% damage` }],
  shock:   [{ id: 'reson', name: 'Resonance', desc: l => `Each pulse in a row does ${5 * l}% more, stacking up to 3 times` },
            { id: 'tremor', name: 'Tremor', desc: l => `Every 4th pulse stuns enemies for ${(.1 + .2 * l).toFixed(1)}s (not bosses)` }]
};
const SP_COST = [60, 90, 130], SP_MAX = 3;
const SP_LINE = { shotgun: 'rifle', mg: 'rifle', quill: 'rifle', deep: 'ink', burn: 'ink', stitch: 'ink', mortar: 'cannon', shock: 'cannon' };
function applySpecials(card, st) {
  const sp = card.sp || {}, L = id => sp[id] || 0;
  if (L('slug')) { st.slugEvery = 4; st.slugMul = .6 + .2 * L('slug'); }
  if (L('knock')) st.knock = .12 * L('knock');
  if (L('inkr')) st.inkSlow = .1 + .05 * (L('inkr') - 1);
  if (L('hot')) st.hot = .05 * L('hot');
  if (L('rico')) st.rico = .2 + .1 * L('rico');
  if (L('exec')) st.exec = .04 + .04 * L('exec');
  if (L('drown')) st.drown = .03 * L('drown');
  if (L('under')) st.undertow = .2 + .2 * L('under');
  if (L('spread')) st.spreadT = .5 + .5 * L('spread');
  if (L('flash')) st.flash = .5 + .5 * L('flash');
  if (L('unravel')) st.unravel = .02 + .03 * L('unravel');
  if (L('weave') && st.stitch) { st.stitchTime += L('weave'); st.stitchMax += 2 * L('weave'); }
  if (L('napalm')) st.napalm = .05 + .05 * L('napalm');
  if (L('scatter')) st.scatter = .2 + .1 * L('scatter');
  if (L('reson')) st.reson = .05 * L('reson');
  if (L('tremor')) st.tremor = .1 + .2 * L('tremor');
  return st;
}
const spLabel = card => (SPECIALS[card.branch] || []).filter(x => (card.sp || {})[x.id]).map(x => `${x.name} ${ROMAN[card.sp[x.id]]}`).join(', ');
const BRANCH_COST = { 2: 60, 3: 90 };          // gold to move into a stage of this tier
const LEVEL_COST = { 1: 25, 2: 30, 3: 40 };    // gold per level, times the current level
const CANNON_LINE = new Set(['cannon', 'mortar', 'shock']);
const INK_LINE = new Set(['inkwell', 'deep', 'burn']);
const FIRE_GRACE = .5;           // enemies keep burning this long after leaving a Burning Ink pool
const MOD_NAMES = { whet: 'Whetstone', poison: 'Poison', spy: 'Spyglass', gear: 'Clockwork' };
const RANGE_BONUS = 1.25, SPEED_BONUS = 1.25;
const MOD_DESC = {
  whet: '+25% damage for the tower on this tile',
  poison: `Each hit adds poison: ${Math.round(POISON_SHARE * 100)}% of the hit's damage per second for ${POISON_TIME}s, up to ${POISON_MAX} stacks. Ignores armor.`,
  spy: '+25% range for the tower on this tile (not the Shockwave)',
  gear: '+25% attack speed for the tower on this tile'
};
for (const k in MOD_DESC) MOD_DESC[k] += ' · On a trap: ' + TRAP_EFFECT[k].split(':')[0];
const uid = () => 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
const newCard = () => ({ uid: uid(), fam: 'tower', branch: 'tower', lvl: 1 });
const newMod = kind => ({ uid: uid(), fam: 'mod', kind });
const newTrap = () => ({ uid: uid(), fam: 'trap', kind: 'trap' });
// the modifier on a trap's tile, if any (smudged ones do nothing)
const trapMods = tp => modsAt(tp.x, tp.y).map(m => m.kind);
const trapMod = tp => trapMods(tp)[0] || '';
const cardOf = id => R.deck.find(c => c.uid === id);
const isTower = c => c && c.fam !== 'mod' && c.fam !== 'trap';
const cardName = c => c.fam === 'mod' ? MOD_NAMES[c.kind] : c.fam === 'trap' ? 'Trap' : TREE[c.branch].name;
// cards saved before the single tree had separate Turret and Cannon families
function migrateCard(c) {
  if (c.fam === 'turret') { c.fam = 'tower'; if (c.branch === 'base') c.branch = 'rifle'; }
  else if (c.fam === 'cannon') { c.fam = 'tower'; if (c.branch === 'base') c.branch = 'cannon'; }
  else if (!c.fam) { c.fam = 'tower'; c.branch = 'tower'; }
  if (c.fam === 'tower' && !TREE[c.branch]) c.branch = 'tower';
}
// a tile (tower, open ground or trap) holds up to 2 modifiers, the same kind or different; with 2, each works at MOD_PAIR strength
// (so two of the same give 1.5x one modifier's bonus).
// A smudged modifier does nothing (it still takes up its slot).
const MOD_MAX = 2, MOD_PAIR = 3 / 4;
const modsAt = (x, y) => R.mods.filter(m => m.x === x && m.y === y && !m.smudged).map(m => cardOf(m.uid)).filter(Boolean);
const modStrength = list => list.length > 1 ? MOD_PAIR : 1;
function modAt(x, y) { return modsAt(x, y)[0] || null; }
// ============================================================ the Index (permanent upgrades bought with ink drops)
// sec: which page it's listed on. req: what must be true first, as strings:
//   '@rifle'      = that tower stage is unlocked
//   'mg_rate:5'   = that upgrade is at least that level (a milestone)
//   'u_spy'       = that one-time purchase is owned
// cost: price of the first level; each further level costs 'grow' times more.
// pct: true = percentage upgrade (+5% at level 1, then +3% more per level); otherwise 'per' per level.
// comp: true = compounding percentage (each level multiplies by COMP), used for power stats so they keep pace with
// enemy health, which multiplies every page and chapter.
const INDEX = [
  // cards (one-time)
  // plain Tower: its three stats unlock the three second-stage towers
  { id: 't_rate', sec: 'tower', name: 'Tower fire rate', max: 25, cost: 10, grow: 1.4, pct: true, comp: true, req: [], desc: v => `+${pct(v)} fire rate for plain Towers` },
  { id: 't_dmg',  sec: 'tower', name: 'Tower damage',    max: 25, cost: 10, grow: 1.4, pct: true, comp: true, req: [], desc: v => `+${pct(v)} damage for plain Towers` },
  { id: 't_rng',  sec: 'tower', name: 'Tower range',     max: 15, cost: 10, grow: 1.4, pct: true, req: [], desc: v => `+${pct(v)} range for plain Towers` },
  { id: 'f_crit', sec: 'tower', name: 'Critical hits',   max: 10, cost: 40, grow: 1.4, per: .1, feat: true, req: ['t_dmg:10'], desc: (v, l) => `Every 6th shot from a plain Tower does ${(2 + .1 * (l - 1)).toFixed(1)}× damage` },
  // Rifle line (Rifle, Shotgun, Machine Gun)
  { id: 'r_dmg',   sec: 'rifle', name: 'Rifle line damage',     max: 25, cost: 10, grow: 1.4, pct: true, comp: true, req: ['@rifle'],   desc: v => `+${pct(v)} damage for Rifles, Shotguns and Machine Guns` },
  { id: 'r_rate',  sec: 'rifle', name: 'Rifle line fire rate',  max: 25, cost: 12, grow: 1.4, pct: true, comp: true, req: ['@rifle'],   desc: v => `+${pct(v)} fire rate for the Rifle line` },
  { id: 'f_pierce', sec: 'rifle', name: 'Piercing rounds',      max: 10, cost: 50, grow: 1.4, per: 1, feat: true, req: ['r_dmg:10'], desc: (v, l) => `Rifle and Machine Gun shots pierce ${pierceAt(l)} enem${pierceAt(l) === 1 ? 'y' : 'ies'} behind the target` },
  { id: 'sg_pel',  sec: 'rifle', name: 'Shotgun: extra pellet', max: 3,  cost: 40, grow: 2,    per: 1,    req: ['@shotgun'], desc: v => `+${v} pellet${v === 1 ? '' : 's'} per Shotgun blast` },
  { id: 'sg_fly',  sec: 'rifle', name: 'Shotgun: pellet flight', max: 15, cost: 25, grow: 1.4, pct: true, req: ['@shotgun'], desc: v => `Pellets fly ${pct(v)} farther` },
  { id: 'mg_rate', sec: 'rifle', name: 'Machine Gun: spin-up',  max: 25, cost: 18, grow: 1.4, pct: true, comp: true, req: ['@mg'],      desc: v => `+${pct(v)} fire rate for Machine Guns` },
  { id: 'q_dmg',   sec: 'rifle', name: 'Quill: heavier nib',    max: 25, cost: 22, grow: 1.4, pct: true, comp: true, req: ['@quill'], desc: v => `+${pct(v)} damage for Quills` },
  { id: 'q_rate',  sec: 'rifle', name: 'Quill: faster reload',  max: 15, cost: 26, grow: 1.4, pct: true, comp: true, req: ['@quill'], desc: v => `+${pct(v)} fire rate for Quills` },
  { id: 'f_mark',  sec: 'rifle', name: "Calligrapher's mark",   max: 10, cost: 55, grow: 1.4, per: 1, feat: true, req: ['q_dmg:10'], desc: (v, l) => `Every 3rd Quill shot marks its target: marked enemies take ${15 + 3 * (l - 1)}% more damage from everything for 4s` },
  { id: 'f_fount', sec: 'rifle', name: 'Fountain pen',          max: 10, cost: 55, grow: 1.4, per: 1, feat: true, req: ['q_rate:10'], desc: (v, l) => `Each Quill shot in a row at the same target does ${10 + 2 * (l - 1)}% more, up to 5 in a row` },
  { id: 'f_dbl',   sec: 'rifle', name: 'Double shot',           max: 15, cost: 45, grow: 1.4, pct: true, feat: true, req: ['mg_rate:5'], desc: v => `${pct(v)} chance for a Machine Gun to fire twice at once` },
  // Ink Well line
  { id: 'i_slow',  sec: 'ink', name: 'Ink line slow',        max: 25, cost: 10, grow: 1.4, pct: true, req: ['@inkwell'], desc: v => `Slow is ${pct(v)} stronger for every Ink Well stage` },
  { id: 'i_grow',  sec: 'ink', name: 'Ink line spreading',   max: 15, cost: 14, grow: 1.4, pct: true, req: ['@inkwell'], desc: v => `Pools spread ${pct(v)} more per kill` },
  { id: 'f_sticky', sec: 'ink', name: 'Sticky ink',          max: 10, cost: 45, grow: 1.4, per: .1, feat: true, req: ['i_slow:10'], desc: (v, l) => `Slow lingers ${(.5 + .1 * (l - 1)).toFixed(1)}s after an enemy leaves a pool` },
  { id: 'f_corr',  sec: 'ink', name: 'Corrosive ink',        max: 10, cost: 90, grow: 1.4, pct: true, feat: true, req: ['i_slow:20'], desc: v => `Slowed enemies take ${pct(v)} more damage from every tower` },
  { id: 'd_size',  sec: 'ink', name: 'Deep Ink: wider pool', max: 15, cost: 25, grow: 1.4, pct: true, req: ['@deep'], desc: v => `+${pct(v)} Deep Ink pool size` },
  { id: 'st_share', sec: 'ink', name: 'Stitcher: stronger thread', max: 25, cost: 20, grow: 1.4, pct: true, req: ['@stitch'], desc: v => `${pct(v)} more damage passes along stitches` },
  { id: 'st_rate',  sec: 'ink', name: 'Stitcher: faster pulse',    max: 15, cost: 24, grow: 1.4, pct: true, comp: true, req: ['@stitch'], desc: v => `Stitchers pulse ${pct(v)} more often` },
  { id: 'f_binder', sec: 'ink', name: 'Binder',   max: 10, cost: 60, grow: 1.4, per: 1, feat: true, req: ['st_share:10'], desc: (v, l) => `Stitched enemies are slowed ${(4 + .5 * (l - 1)).toFixed(1)}% more for each other enemy in their stitch (up to 40%)` },
  { id: 'f_bookmark', sec: 'ink', name: 'Bookmark', max: 10, cost: 70, grow: 1.4, per: 1, feat: true, req: ['st_rate:5'], desc: (v, l) => `A Stitcher's first pulse each wave pins what it stitches in place for ${(1 + .15 * (l - 1)).toFixed(2)}s` },
  { id: 'b_fire',  sec: 'ink', name: 'Burning Ink: hotter',  max: 25, cost: 20, grow: 1.4, pct: true, comp: true, req: ['@burn'], desc: v => `+${pct(v)} fire damage` },
  // Cannon line
  { id: 'c_dmg',    sec: 'cannon', name: 'Cannon line damage',     max: 25, cost: 12, grow: 1.4, pct: true, comp: true, req: ['@cannon'], desc: v => `+${pct(v)} damage for Cannons, Mortars and Shockwaves` },
  { id: 'c_splash', sec: 'cannon', name: 'Cannon line blast size', max: 15, cost: 16, grow: 1.4, pct: true, req: ['@cannon'], desc: v => `+${pct(v)} splash radius` },
  { id: 'f_shaped', sec: 'cannon', name: 'Shaped charges',  max: 10, cost: 45, grow: 1.4, per: .04, feat: true, req: ['c_dmg:10'], desc: (v, l) => `Blast edges do ${Math.round((.6 + .04 * l) * 100)}% damage (normally 60%)` },
  { id: 'f_cluster', sec: 'cannon', name: 'Cluster shells', max: 10, cost: 90, grow: 1.4, per: .05, feat: true, req: ['c_dmg:20'], desc: (v, l) => `Every shell sets off a second blast at ${Math.round((.3 + .05 * (l - 1)) * 100)}% strength` },
  { id: 'm_rate',   sec: 'cannon', name: 'Mortar: faster reload',   max: 15, cost: 28, grow: 1.4, pct: true, comp: true, req: ['@mortar'], desc: v => `+${pct(v)} Mortar fire rate` },
  { id: 's_rate',   sec: 'cannon', name: 'Shockwave: faster pulse', max: 15, cost: 28, grow: 1.4, pct: true, comp: true, req: ['@shock'],  desc: v => `+${pct(v)} Shockwave pulse rate` },
  { id: 's_dmg',    sec: 'cannon', name: 'Shockwave: heavier pulse', max: 25, cost: 25, grow: 1.4, pct: true, comp: true, req: ['@shock'], desc: v => `+${pct(v)} Shockwave damage` },
  { id: 'f_stun',   sec: 'cannon', name: 'Stunning pulse',  max: 10, cost: 40, grow: 1.4, per: .03, feat: true, req: ['s_dmg:5'],  desc: (v, l) => `Shockwave pulses slow enemies ${Math.round((.15 + .03 * (l - 1)) * 100)}% for 0.6s` },
  { id: 'f_after',  sec: 'cannon', name: 'Aftershock',      max: 15, cost: 60, grow: 1.4, per: .05, feat: true, req: ['s_dmg:10'], desc: (v, l) => `A second pulse follows each Shockwave pulse at ${Math.round((.3 + .05 * (l - 1)) * 100)}% strength` },
  // run perks
  { id: 'deck_plus',  sec: 'run', name: 'Extra starting Tower', max: 3, cost: 50, grow: 2.5, per: 1,  req: [], desc: v => `Start each book with ${v} extra Tower card${v === 1 ? '' : 's'}` },
  // traps: like the tower lines, their two stats unlock the modifiers (see MOD_UNLOCK); each modifier then has a strength upgrade
  { id: 'tr_dmg',   sec: 'mods', name: 'Trap damage',        max: 25, cost: 10, grow: 1.4, pct: true, comp: true, req: [], desc: v => `+${pct(v)} damage for every trap's hit` },
  { id: 'tr_rate',  sec: 'mods', name: 'Trap speed',         max: 15, cost: 12, grow: 1.4, pct: true, comp: true, req: [], desc: v => `Traps trigger ${pct(v)} more often` },
  { id: 'm_whet',   sec: 'mods', name: 'Whetstone strength', max: 25, cost: 12, grow: 1.4, pct: true, comp: true, req: ['@whet'],   desc: v => `Whetstone bonuses and trap spikes are ${pct(v)} stronger` },
  { id: 'm_poison', sec: 'mods', name: 'Poison strength',    max: 25, cost: 12, grow: 1.4, pct: true, comp: true, req: ['@poison'], desc: v => `Poison from towers and traps does ${pct(v)} more damage` },
  { id: 'm_spy',    sec: 'mods', name: 'Spyglass strength',  max: 15, cost: 15, grow: 1.4, pct: true, req: ['@spy'],  desc: v => `Spyglass range bonus and trap marks are ${pct(v)} stronger` },
  { id: 'm_gear',   sec: 'mods', name: 'Clockwork strength', max: 15, cost: 15, grow: 1.4, pct: true, req: ['@gear'], desc: v => `Clockwork speed bonus and trap slows are ${pct(v)} stronger` },
  { id: 'redraw',     sec: 'run', name: 'Redraw',               max: 1, cost: 60,            per: 1,  req: [], desc: () => 'Once per page, redraw your whole hand' },
  { id: 'gold_start', sec: 'run', name: 'Starting gold',        max: 5, cost: 20, grow: 1.6, per: 15, req: [], desc: v => `Start each book with ${v} gold` },
  { id: 'ink_gain',   sec: 'run', name: 'Ink drop gathering',   max: 10, cost: 20, grow: 1.4, pct: true, req: [], desc: v => `+${pct(v)} ink drops` },
  { id: 'ward',       sec: 'run', name: 'Spine ward',           max: 10, cost: 25, grow: 1.4, pct: true, req: [], desc: v => `Stains on the spine are ${pct(v)} smaller` }
];
// which trap upgrade level unlocks each modifier card
const MOD_UNLOCK = { whet: ['tr_dmg', 5], gear: ['tr_rate', 5], poison: ['tr_dmg', 10], spy: ['tr_rate', 10] };   // ends of Tier I and Tier II
const modUnlocked = k => !!MOD_UNLOCK[k] && lvlOf(MOD_UNLOCK[k][0]) >= MOD_UNLOCK[k][1];
// which upgrade level unlocks each tower stage (the plain Tower is always unlocked)
const STAGE_UNLOCK = {
  rifle: ['t_rate', 5], cannon: ['t_dmg', 5], inkwell: ['t_rng', 5],   // end of Tier I
  shotgun: ['r_dmg', 5], mg: ['r_rate', 5],
  deep: ['i_slow', 5], burn: ['i_grow', 5],
  mortar: ['c_dmg', 5], shock: ['c_splash', 5],
  quill: ['r_dmg', 10], stitch: ['i_slow', 10]   // end of Tier II
};
// one Index node per special, branching off the end of a tier of that tower's own stats: unlocks it for every card of that tower
const SP_GATE = { slug: 'sg_fly:5', knock: 'sg_fly:10', inkr: 'mg_rate:5', hot: 'mg_rate:10', rico: 'q_dmg:5', exec: 'q_rate:5',
  drown: 'd_size:5', under: 'd_size:10', spread: 'b_fire:5', flash: 'b_fire:10', unravel: 'st_share:5', weave: 'st_rate:5',
  napalm: 'm_rate:5', scatter: 'm_rate:10', reson: 's_dmg:5', tremor: 's_rate:5' };
for (const [br, list] of Object.entries(SPECIALS)) for (const x of list)
  INDEX.push({ id: 'sp_' + x.id, sec: SP_LINE[br], name: `${TREE[br].name}: ${x.name}`, max: 1, cost: 80, feat: true, req: [SP_GATE[x.id]], desc: () => `${TREE[br].name} cards can learn ${x.name} between pages (3 levels, bought with gold). ${x.desc(1)} at level I.` });
const IDX = Object.fromEntries(INDEX.map(n => [n.id, n]));
// Tiers: every stat upgrade with 10+ levels is split into tiers of 5 levels (I-V). Each tier is its own node on the
// tree, and each level is worth more the deeper the tier: compounding stats x1.02 a level in Tier I up to x1.10 in
// Tier V (about 4.25x after all 25); flat stats +2% up to +6% a level. Tier III and up also needs the matching tier
// below it in a partner stat, which links the branches into a web. S.index still holds one total level per stat.
const TIER = 5, TIER_COMP = [.02, .04, .06, .08, .10], TIER_LIN = [.02, .03, .04, .05, .06], TIER_COST = [10, 40, 150, 600, 2500];
INDEX.forEach(n => { if (n.pct && !n.feat && n.sec !== 'run' && n.max >= 10) n.tiers = Math.ceil(n.max / TIER); });
const TIER_PARTNER = {
  t_dmg: 't_rate', t_rate: 't_dmg', t_rng: 't_dmg', r_dmg: 'r_rate', r_rate: 'r_dmg', mg_rate: 'r_rate', sg_fly: 'r_dmg',
  i_slow: 'i_grow', i_grow: 'i_slow', d_size: 'i_slow', b_fire: 'i_slow', c_dmg: 'c_splash', c_splash: 'c_dmg', m_rate: 'c_dmg',
  s_rate: 's_dmg', s_dmg: 's_rate', q_dmg: 'q_rate', q_rate: 'q_dmg', st_share: 'st_rate', st_rate: 'st_share', tr_dmg: 'tr_rate', tr_rate: 'tr_dmg', m_whet: 'm_poison', m_poison: 'm_whet', m_spy: 'm_gear', m_gear: 'm_spy'
};
const tierOf = lv => Math.floor(lv / TIER) + 1;   // the tier the next level belongs to
// can the next level of a tiered stat be bought (apart from ink)? previous tiers are full by construction; Tier III+ needs its partner
function tierOk(n, lv = lvlOf(n.id)) {
  const k = tierOf(lv), pid = TIER_PARTNER[n.id];
  if (k < 3 || !pid || !IDX[pid]) return true;
  return lvlOf(pid) >= Math.min(IDX[pid].max, (k - 1) * TIER);
}
const pct = v => `${Math.round(v * 100)}%`;
const lvlOf = id => (S.index && S.index[id]) || 0;
const PCT_FIRST = .05, PCT_STEP = .03;   // percentage upgrades: +5% at level 1, +3% more each level after
const COMP = 1.06;   // compounding upgrades: x1.06 per level (level 10 = +79%, level 25 = +329%)
function tierValue(n, lv) {   // tiered stats: product (compounding) or sum (flat) of each level's tier rate
  let v = n.comp ? 1 : 0;
  for (let i = 0; i < lv; i++) { const k = Math.min(4, Math.floor(i / TIER)); if (n.comp) v *= 1 + TIER_COMP[k]; else v += TIER_LIN[k]; }
  return n.comp ? v - 1 : v;
}
const valueAt = (n, lv) => n.tiers ? tierValue(n, lv) : n.comp ? (lv > 0 ? Math.pow(COMP, lv) - 1 : 0) : n.pct ? (lv > 0 ? PCT_FIRST + PCT_STEP * (lv - 1) : 0) : lv * (n.per || 0);
const bonus = id => valueAt(IDX[id], lvlOf(id));
const nodeCost = n => { const lv = lvlOf(n.id); if (n.tiers) return Math.round(n.cost / 10 * TIER_COST[Math.min(4, tierOf(lv) - 1)] * Math.pow(1.1, lv % TIER)); return Math.round(n.cost * Math.pow(n.grow || 1, lv)); };
const pierceAt = l => 1 + Math.floor(l / 5);   // Piercing rounds: 1 enemy, 2 at level 5, 3 at level 10
const unlocked = key => key === 'tower' || (STAGE_UNLOCK[key] && lvlOf(STAGE_UNLOCK[key][0]) >= STAGE_UNLOCK[key][1]) || modUnlocked(key);
function reqOk(r) {
  if (r[0] === '@') return unlocked(r.slice(1));
  const [id, l] = r.split(':');
  return lvlOf(id) >= (l ? +l : 1);
}
const reqMet = n => n.req.every(reqOk) && (!n.tiers || tierOk(n));
function reqText(r) {
  if (r[0] === '@') { const k = r.slice(1); return `unlock the ${TREE[k] ? TREE[k].name : MOD_NAMES[k]}`; }
  const [id, l] = r.split(':');
  return `${IDX[id].name} level ${l || 1}`;
}
// what each upgrade unlocks at which level, for the Index page
function unlocksFrom(id) {
  const out = [];
  Object.entries(STAGE_UNLOCK).forEach(([k, [nid, l]]) => { if (nid === id) out.push([l, `unlocks the ${TREE[k].name}`]); });
  Object.entries(MOD_UNLOCK).forEach(([k, [nid, l]]) => { if (nid === id) out.push([l, `unlocks the ${MOD_NAMES[k]} card`]); });
  INDEX.forEach(n => n.req.forEach(r => { const [rid, l] = r.split(':'); if (rid === id && l) out.push([+l, `unlocks ${n.name}`]); }));
  return out.sort((a, b) => a[0] - b[0]);
}
const RIFLE_LINE = new Set(['rifle', 'shotgun', 'mg', 'quill']);
// feature upgrades unlocked at milestones
function applyFeatures(key, st) {
  const L = lvlOf;
  if (key === 'tower' && L('f_crit')) { st.crit = 6; st.critMult = 2 + .1 * (L('f_crit') - 1); }
  if ((key === 'rifle' || key === 'mg') && L('f_pierce')) st.pierce = pierceAt(L('f_pierce'));
  if (key === 'mg' && L('f_dbl')) st.dbl = bonus('f_dbl');
  if (INK_LINE.has(key)) {
    if (L('f_sticky')) st.linger = .5 + .1 * (L('f_sticky') - 1);
    if (L('f_corr')) st.vuln = bonus('f_corr');
  }
  if (key === 'cannon' || key === 'mortar') {
    if (L('f_shaped')) st.edge = .6 + .04 * L('f_shaped');
    if (L('f_cluster')) st.after = .3 + .05 * (L('f_cluster') - 1);
  }
  if (key === 'quill') {
    if (L('f_mark')) { st.mark = .15 + .03 * (L('f_mark') - 1); st.markEvery = 3; }
    if (L('f_fount')) st.fount = .1 + .02 * (L('f_fount') - 1);
  }
  if (key === 'stitch') {
    if (L('f_binder')) st.binder = .04 + .005 * (L('f_binder') - 1);
    if (L('f_bookmark')) st.pin = 1 + .15 * (L('f_bookmark') - 1);
  }
  if (key === 'shock') {
    if (L('f_stun')) st.shockSlow = [.15 + .03 * (L('f_stun') - 1), .6];
    if (L('f_after')) st.after = .3 + .05 * (L('f_after') - 1);
  }
}
function applyIndex(key, st) {
  applyFeatures(key, st);
  if (key === 'tower') { st.dmg *= 1 + bonus('t_dmg'); st.range *= 1 + bonus('t_rng'); st.rate *= 1 + bonus('t_rate'); }
  if (RIFLE_LINE.has(key)) { st.dmg *= 1 + bonus('r_dmg'); st.rate *= 1 + bonus('r_rate'); }
  if (key === 'shotgun') { st.pellets += bonus('sg_pel'); st.flight = 1 + bonus('sg_fly'); }
  if (key === 'quill') { st.dmg *= 1 + bonus('q_dmg'); st.rate *= 1 + bonus('q_rate'); }
  if (key === 'stitch') { st.stitch *= 1 + bonus('st_share'); st.rate *= 1 + bonus('st_rate'); }
  if (key === 'mg') st.rate *= 1 + bonus('mg_rate');
  if (INK_LINE.has(key)) { st.slow = Math.min(.75, st.slow * (1 + bonus('i_slow'))); st.grow *= 1 + bonus('i_grow'); }
  if (key === 'deep') st.range *= 1 + bonus('d_size');
  if (key === 'burn') st.fire *= 1 + bonus('b_fire');
  if (CANNON_LINE.has(key)) { st.dmg *= 1 + bonus('c_dmg'); if (st.splash) st.splash *= 1 + bonus('c_splash'); }
  if (key === 'mortar') st.rate *= 1 + bonus('m_rate');
  if (key === 'shock') { st.rate *= 1 + bonus('s_rate'); st.dmg *= 1 + bonus('s_dmg'); }
  st.range = Math.round(st.range * 100) / 100;
  return st;
}
// saves from before this change bought stages with one-time unlocks; give the matching upgrade levels instead
function migrateIndex() {
  if (!S.tierv) {   // once: convert old per-level values into tier levels worth at least the same, and keep anything already unlocked
    const oldVal = (n, lv) => n.comp ? (lv > 0 ? Math.pow(1.06, lv) - 1 : 0) : (lv > 0 ? .05 + .03 * (lv - 1) : 0);
    const compNodes = ['t_rate', 't_dmg', 'r_dmg', 'r_rate', 'mg_rate', 'b_fire', 'c_dmg', 'm_rate', 's_rate', 's_dmg', 'm_whet', 'm_poison', 'tr_dmg', 'tr_rate'];
    INDEX.filter(n => n.tiers).forEach(n => {
      const lv = lvlOf(n.id); if (!lv) return;
      const want = oldVal({ comp: compNodes.includes(n.id) }, lv);
      let L = lv; while (L < n.max && tierValue(n, L) < want - 1e-9) L++;
      S.index[n.id] = L;
    });
    // old unlock points (level 3 for stages and Whetstone/Clockwork, 5 for Poison/Spyglass) move to the ends of tiers
    [['t_rate', 3, 5], ['t_dmg', 3, 5], ['t_rng', 3, 5]].forEach(([id, a, b]) => { if (lvlOf(id) >= a) S.index[id] = Math.max(lvlOf(id), b); });
    [['tr_dmg', 5, 10], ['tr_rate', 5, 10], ['tr_dmg', 3, 5], ['tr_rate', 3, 5]].forEach(([id, a, b]) => { if (lvlOf(id) >= a) S.index[id] = Math.max(lvlOf(id), b); });
    S.tierv = 1;
  }
  // the one-time Spyglass and Clockwork card purchases became trap-speed milestones
  if (S.index.u_spy) { S.index.tr_rate = Math.max(lvlOf('tr_rate'), MOD_UNLOCK.spy[1]); delete S.index.u_spy; }
  if (S.index.u_gear) { S.index.tr_rate = Math.max(lvlOf('tr_rate'), MOD_UNLOCK.gear[1]); delete S.index.u_gear; }
  const old = { u_rifle: 'rifle', u_inkwell: 'inkwell', u_cannon: 'cannon', u_shotgun: 'shotgun', u_mg: 'mg', u_deep: 'deep', u_burn: 'burn', u_mortar: 'mortar', u_shock: 'shock' };
  Object.entries(old).forEach(([u, k]) => {
    if (S.index[u]) { const [id, l] = STAGE_UNLOCK[k]; S.index[id] = Math.max(lvlOf(id), l); delete S.index[u]; }
  });
}
// every ink drop earned in a run is multiplied by the chapter's multiplier and the Index ink bonus
function gainInk(n) { const v = n * inkMult() * (1 + bonus('ink_gain')); S.ink += v; if (R && R.st) R.st.ink += v; return v; }
const newStats = () => ({ kills: {}, dmg: {}, ink: 0, gold: 0, leaks: 0, peak: 0, t: 0, waves: 0 });

// rank (from merging) multiplies damage, or slow strength for the Ink Well
function stats(card, rank) { return applySpecials(card, applyIndex(card.branch, baseStats(card, rank))); }
function baseStats(card, rank) {
  const r = 1 + .2 * (rank || 0), l = card.lvl - 1;
  switch (card.branch) {
    case 'rifle':   return { dmg: 14 * (1 + .15 * l) * r, rate: 1.6, range: 3.6 };
    case 'shotgun': return { dmg: 4.5 * (1 + .12 * l) * r, rate: 1, range: 2.6, pellets: 6 + Math.floor(l / 2), spread: .55 + .05 * l };
    case 'mg':      return { dmg: 4 * (1 + .12 * l) * r, rate: 6.5 + .5 * l, range: 3.2 };
    // Ink Well line: slow, plus 'grow' = how much the area spreads per kill inside it (area tops out at double)
    case 'inkwell': return { dmg: 0, rate: 0, range: 1.6, slow: Math.min(.6, (.3 + .05 * l) * (1 + .25 * (rank || 0))), grow: .15 };
    case 'deep':    return { dmg: 0, rate: 0, range: 1.9, slow: Math.min(.7, (.45 + .05 * l) * (1 + .2 * (rank || 0))), grow: .2 };
    case 'burn':    return { dmg: 0, rate: 0, range: 1.7, slow: .3, fire: 6 * (1 + .15 * l) * r, grow: .15 };
    case 'cannon':  return { dmg: 40 * (1 + .15 * l) * r, rate: .5, range: 3, splash: .9 };
    case 'mortar':  return { dmg: 55 * (1 + .12 * l) * r, rate: .35, range: 5.5, min: 1.5, splash: 1.3 + .05 * l, lob: true };
    case 'shock':   return { dmg: 14 * (1 + .12 * l) * r, rate: .8, range: 1.5, shock: true };
    case 'quill':   return { dmg: 55 * (1 + .15 * l) * r, rate: .45, range: 6.5 };
    // Stitcher: no damage of its own. Each pulse stitches up to 8 nearby enemies; damage to one passes 'stitch' of itself to each of the others
    case 'stitch':  return { dmg: 0, rate: 1 / 3, range: 2.2, stitch: (.35 + .03 * l) * (1 + .1 * (rank || 0)), stitchTime: 4, stitchMax: 8, stitchSlow: .12 };
    default:        return { dmg: 8 * (1 + .15 * l) * r, rate: 1.5, range: 2.5 };   // plain Tower
  }
}
// stats for a tower on the map, including its tile's modifier
function towerStats(tw) {
  const card = cardOf(tw.uid), st = stats(card, tw.rank), mods = modsAt(tw.x, tw.y), f = modStrength(mods), n = k => mods.filter(m => m.kind === k).length * f;
  st.dmg *= 1 + (WHET_BONUS - 1) * n('whet') * (1 + bonus('m_whet'));
  if (!st.shock) st.range = Math.round(st.range * (1 + (RANGE_BONUS - 1) * n('spy') * (1 + bonus('m_spy'))) * 100) / 100;   // Shockwave always covers its 8 neighbours
  st.rate *= 1 + (SPEED_BONUS - 1) * n('gear') * (1 + bonus('m_gear'));
  st.poison = n('poison') * (1 + bonus('m_poison'));   // poison strength multiplier (0 = none)
  st.src = card.branch;   // for the damage stats
  return st;
}
function cardDesc(card) {
  if (card.fam === 'mod') return MOD_DESC[card.kind];
  if (card.fam === 'trap') return TRAP_DESC;
  const s = stats(card, 0), d = Math.round(s.dmg * 10) / 10, per = Math.round(10 / s.rate) / 10;
  if (s.fire) return `Slows ${Math.round(s.slow * 100)}% and burns for ${Math.round(s.fire * 10) / 10} dmg/s within ${s.range} tiles · fire ignores armor, stops healing`;
  if (s.slow) return `Slows enemies within ${s.range} tiles by ${Math.round(s.slow * 100)}% · area grows with kills`;
  if (s.pellets) return `${s.pellets} pellets × ${d} dmg · ${Math.round(s.rate * 10) / 10} shot/s · aims within ${s.range}, pellets fly ${(s.range * PELLET_FLIGHT * (s.flight || 1)).toFixed(1)}`;
  if (s.shock) return `${d} dmg to everything on the 8 tiles around it · every ${per}s`;
  if (s.stitch) return `Every ${per}s stitches up to ${s.stitchMax} enemies within ${s.range} tiles for ${s.stitchTime}s: ${Math.round(s.stitch * 100)}% of damage to one passes to each of the others`;
  if (s.lob) return `${d} dmg splash · every ${per}s · range ${s.min}–${s.range}`;
  if (s.splash) return `${d} dmg splash · every ${per}s · range ${s.range}`;
  return `${d} dmg · ${Math.round(s.rate * 100) / 100} shots/s · range ${s.range}`;
}
function upgrades(card) {
  const o = [];
  if (card.fam === 'mod' || card.fam === 'trap') return o;
  const node = TREE[card.branch];
  if (card.lvl < node.max) o.push({ label: `Level ${card.lvl + 1}`, cost: LEVEL_COST[node.tier] * card.lvl, act: () => { card.lvl++; } });
  (SPECIALS[card.branch] || []).forEach(x => {   // specials this tower can learn
    const lv = (card.sp || {})[x.id] || 0;
    if (!lvlOf('sp_' + x.id)) o.push({ label: `${x.name} · unlock it in the Index`, cost: 0, soon: true });
    else if (lv < SP_MAX) o.push({ label: `${x.name} ${ROMAN[lv + 1]}: ${x.desc(lv + 1)}`, cost: SP_COST[lv], act: () => { card.sp = { ...(card.sp || {}), [x.id]: lv + 1 }; } });
  });
  node.kids.forEach(k => {
    const kid = TREE[k];
    const locked = !unlocked(k);
    o.push({ label: locked ? `${kid.name} · ${IDX[STAGE_UNLOCK[k][0]].name} level ${STAGE_UNLOCK[k][1]} in the Index` : `Become ${kid.name}`, cost: BRANCH_COST[kid.tier], soon: locked, act: () => { card.branch = k; card.lvl = 1; } });
  });
  return o;
}
// the draw pool: every deck card not in hand, not merged, and not on the map as a tower or modifier
function pool() { const out = new Set([...R.hand, ...R.merged, ...R.towers.map(t => t.uid), ...R.mods.map(m => m.uid), ...(R.traps || []).map(t => t.uid)]); return R.deck.filter(c => !out.has(c.uid)); }
function draw(n, opening) {
  let got = 0;
  for (let i = 0; i < n; i++) {
    if (R.hand.length >= HAND_MAX) break;
    let p = pool(); if (!p.length) break;
    if (opening && i === 0 && p.some(isTower)) p = p.filter(isTower);   // the opening hand always gets a tower
    R.hand.push(p[Math.floor(Math.random() * p.length)].uid); got++;
  }
  return got;
}

// ============================================================ run flow
// mid-run = a chapter is being played; the Index can only be read then, not bought from
// cards can be played while building and during a wave
const canPlay = () => !!R && (R.phase === 'build' || R.phase === 'wave');
const inRun = () => !!R && (R.phase === 'build' || R.phase === 'wave' || R.phase === 'shop');
function newRun(ch) {
  hubMode = false;
  ch = ch || (R && R.ch) || 1;
  const deck = [newCard(), newCard(), newCard(), newTrap()];   // modifiers are unlocked through the trap upgrades
  for (let i = 0; i < lvlOf('deck_plus'); i++) deck.push(newCard());          // Index: extra starting Towers
  R = { ch, st: newStats(), result: null, seed: Math.floor(Math.random() * 99999), page: 1, wave: 1, gold: bonus('gold_start'), stain: 0,
    deck, hand: [], towers: [], mods: [], traps: [], merged: [], phase: 'build', shopAdd: false, redrawUsed: false };
  setMap(); draw(3, true); hideOverlays(); ui(); save();
  hint(TWISTS[ch] ? `Chapter ${ROMAN[ch]} · ${TWISTS[ch].name}: ${TWISTS[ch].desc}` : `Chapter ${ROMAN[ch]} · ink drops ×${fmtMult(ch)} · place a tower, then tap the ink hole to start`, 4500);
}
function setMap() {
  closeTowerMenu();
  // a resumed run rebuilds its saved page; a new page is generated (and its path kept for saving)
  if (!R.mapGen && R.mapPath) R.mapGen = { path: R.mapPath };   // saves from before twists
  const tw = twistOf(R.ch);
  map = R.mapGen && R.mapSeed === R.seed ? finishMap(R.seed, R.mapGen, tw, R.page) : genMap(R.seed, R.page, tw);
  if ($('board')) setZoom(1, 0, 0);   // every new page starts unzoomed
  R.mapGen = map.gen; R.mapSeed = R.seed; delete R.mapPath; TRAIL = []; TRAIL_TILES = new Set(); drawMap($('map'), map, true); placeGate(); E = []; FX = []; PROJ = []; FLAKES = []; STAINS = []; NEWE = []; queue = []; }
function startWave() {
  if (R.phase !== 'build' || anim) return;
  R.autoAt = 0;
  sel = null; hint(null); toggleDrawer(false);
  R.phase = 'wave'; queue = waveList(depth(), R.wave); spawnT = 0; spawnN = 0; STITCHES = []; PATCHES = []; BLEEDS = [];
  if (isBossWave()) queue.splice(Math.floor(queue.length / 2), 0, [bossType(), 3]);   // the boss arrives mid-wave with its escort
  ui();
}
function endWave() {
  E = []; PROJ = []; queue = []; R.wave++; R.st.waves++;
  if (R.wave > WAVES) {
    R.gold += 20; R.st.gold += 20; gainInk(5);
    if (R.page >= CH_PAGES) { chapterDone(); return; }
    R.phase = 'shop'; R.shopAdd = false; openShop();
  }
  else {
    R.phase = 'build';
    const left = pool().length, wanted = Math.min(2, left), got = draw(2);
    let msg;
    if (!left) msg = 'Wave cleared. Your deck is empty, so no cards were drawn. Add cards between pages.';
    else if (got < wanted) msg = `Wave cleared. Hand is full (${HAND_MAX}), so you drew ${got}.`;
    else msg = `Wave cleared. You drew ${got} card${got === 1 ? '' : 's'}.`;
    hint(isBossWave() ? `${msg} ${BOSS_WARN[bossType()]}` : msg, isBossWave() ? 6000 : 2800);
    if (S.auto) R.autoAt = T + (isBossWave() ? AUTO_BOSS : AUTO_DELAY);
  }
  ui(); save();
}
function lose() {
  if (R.phase !== 'lost') {
    R.phase = 'lost';
    const rec = S.chap[R.ch] || (S.chap[R.ch] = {}), prev = rec.far || 0;
    rec.far = Math.max(prev, R.page);
    R.result = { won: false, farBest: R.page > prev && !rec.clears };
  }
  E = []; PROJ = []; queue = []; NEWE = []; BLEEDS = []; sel = null; hint(null);
  closeTowerMenu(); toggleDrawer(false); ui(); save();
  inkFlood(closeBook);
}
// losing: ink pours out of the spine where the path meets it and covers the page
function inkFlood(done) {
  anim = true;
  const cv = $('flood'), w = 800, h = 600; cv.width = w * DPR; cv.height = h * DPR; cv.style.display = 'block';
  const c = cv.getContext('2d'); c.setTransform(DPR, 0, 0, DPR, 0, 0);
  const end = map && map.pts ? map.pts[map.pts.length - 1] : [COLS, ROWS / 2];
  const ox = UNIT, oy = 52 + end[1] * UNIT, maxR = Math.hypot(800, 600) + 60, dur = 1700, t0 = performance.now();
  const lobes = Array.from({ length: 7 }, () => [2 + Math.floor(Math.random() * 6), Math.random() * 7, .05 + Math.random() * .08]);
  const drips = Array.from({ length: 26 }, () => ({ a: Math.random() * 7, lead: .05 + Math.random() * .25, r: 4 + Math.random() * 14 }));
  const step = now => {
    const k = Math.min(1, (now - t0) / dur), e = k * k * (3 - 2 * k), R0 = e * maxR;
    c.clearRect(0, 0, w, h); c.fillStyle = I;
    c.beginPath();
    for (let i = 0; i <= 96; i++) {   // a wobbling, lobed edge so it reads as spilled ink, not a circle
      const a = i / 96 * Math.PI * 2;
      let f = 1; for (const [n, ph, amp] of lobes) f += amp * Math.sin(n * a + ph + k * 2);
      const r = R0 * f, x = ox + Math.cos(a) * r, y = oy + Math.sin(a) * r;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.fill();
    for (const d of drips) {   // splatter landing just ahead of the edge
      const r = R0 * (1 + d.lead); if (r < 20) continue;
      c.beginPath(); c.arc(ox + Math.cos(d.a) * r, oy + Math.sin(d.a) * r, d.r * Math.min(1, R0 / 200), 0, 7); c.fill();
    }
    if (k < 1) requestAnimationFrame(step); else setTimeout(done, 250);
  };
  requestAnimationFrame(step);
}
// after a loss the book shuts; the cover says what the run earned
function closeBook() {
  const c = $('cover'), cb = $('coverBook');
  coverArt(); coverNote(); c.style.display = 'block';
  cb.getAnimations().forEach(a => a.cancel());
  cb.animate([{ transform: 'rotateY(-110deg)', opacity: 0 }, { transform: 'rotateY(-100deg)', opacity: 1, offset: .15 }, { transform: 'rotateY(0deg)' }],
    { duration: 900, easing: 'cubic-bezier(.4,0,.5,1)' }).onfinish = () => {
    openHub(); $('flood').style.display = 'none'; $('riffle').style.display = 'none'; $('riffle').innerHTML = ''; anim = false;
  };
}
// the last page of a chapter is cleared: the run ends as a win
function chapterDone() {
  R.phase = 'done'; E = []; PROJ = []; queue = [];
  const rec = S.chap[R.ch] || (S.chap[R.ch] = {}), first = !rec.clears;
  const bonusInk = first ? gainInk(FIRST_CLEAR) : 0;
  const bestStain = rec.best === undefined || R.stain < rec.best - 1e-9, fastest = !rec.fast || R.st.t < rec.fast;
  rec.clears = (rec.clears || 0) + 1; rec.far = CH_PAGES;
  if (bestStain) rec.best = R.stain;
  if (fastest) rec.fast = R.st.t;
  R.result = { won: true, first, bonusInk, bestStain: bestStain && !first, fastest: fastest && !first, unlocked: first && R.ch < CHAPTERS ? R.ch + 1 : 0 };
  closeTowerMenu(); toggleDrawer(false); showResult(); ui(); save();
}

// ============================================================ combat
// armor subtracts a flat amount from each hit; poison (pierce) ignores it
function damage(e, d, pierce, src) {
  if (!e.alive) return;
  if (e.under && src !== 'poison' && src !== 'burn' && src !== 'trap') return;   // underground: only poison and fire already on it keep working
  if (e.vuln && e.slow > 0) d *= 1 + e.vuln;
  if (e.markUntil > T) d *= 1 + (e.markAmt || TRAP_MARK);   // marked by a Spyglass trap
  if (e.qmarkUntil > T) d *= 1 + e.qmark;                    // Calligrapher's mark from a Quill
  const before = e.hp;
  e.hp -= pierce ? d : Math.max(d - e.armor, d * ARMOR_FLOOR);
  const dealt = before - Math.max(0, e.hp);
  if (src && R.st) R.st.dmg[src] = (R.st.dmg[src] || 0) + dealt;   // only damage that landed counts
  // stitched: part of what landed passes along the thread to every other enemy in the stitch (never passed on twice)
  const g = e.stitch;
  if (g && g.until > T && dealt > 0 && !damage.passing) {
    damage.passing = true;
    for (const m of g.members) if (m !== e && m.alive) damage(m, dealt * g.share, true, 'stitch');
    damage.passing = false;
  }
  if (e.hp <= 0) kill(e);
}
function kill(e) {
  if (e.dead) return;
  e.dead = true; e.alive = false;   // marked first, so chain effects (Flashpoint, Unravel) can't come back to it
  const t = ET[e.type];
  // a kill inside an Ink Well pool spreads that pool
  for (const w of inkWells()) if (Math.hypot(e.p[0] - w.x, e.p[1] - w.y) <= w.r) {
    w.tw.grow = Math.min(w.st.poolMax || 1, (w.tw.grow || 0) + w.st.grow);
    if (w.st.flash && w.st.fire) {   // Flashpoint: the kill bursts into flame
      for (const o of E) if (o !== e && o.alive && !o.under && Math.hypot(o.p[0] - e.p[0], o.p[1] - e.p[1]) <= 1) damage(o, w.st.fire * w.st.flash, true, 'burn');
      FX.push({ k: 'blast', x: e.p[0], y: e.p[1], r: 1, life: .3, max: .3 });
    }
  }
  const sg = e.stitch;
  if (sg && sg.unravel && sg.until > T) { e.stitch = null; for (const m of sg.members) if (m !== e && m.alive) damage(m, e.max * sg.unravel, true, 'stitch'); }   // Unravel
  const gold = e.gold ?? t.gold; e.alive = false; R.gold += gold; gainInk(e.ink ?? (t.ink || 1));
  if (R.st) { R.st.gold += gold; R.st.kills[e.type] = (R.st.kills[e.type] || 0) + 1; }
  const n = Math.round(6 * e.sz);
  for (let i = 0; i < n; i++) { const a = Math.random() * 7; FLAKES.push({ x: e.p[0], y: e.p[1], vx: Math.cos(a) * 1.2, vy: Math.sin(a) * 1.2 - 1, life: .9, max: .9 }); }
  STAINS.push({ x: e.p[0], y: e.p[1] + .15, r: .45 * e.sz + Math.random() * .2, life: 8, max: 8 });
  if (t.split) for (let i = 0; i < t.split; i++) NEWE.push(makeEnemy(t.into || 'leech', Math.max(0, e.s - .3 - i * .35), e.u, e.r));
  if (t.gens && (e.gen || 0) < t.gens) for (let i = 0; i < 3; i++) NEWE.push(scribChild(e, i));
  if (e.type === 'twin') {
    e.reviveAt = 0;
    const o = e.twin;
    if (o && o.alive && e.pair.revives < TWIN_REVIVES) { o.reviveAt = T + TWIN_WINDOW; o.reviveOf = e; hint(`One Twin down: finish the other within ${TWIN_WINDOW} seconds or it brings its twin back`, 2600); }
  }
  if (t.boss) {   // a big splash where it dies
    FX.push({ k: 'blast', x: e.p[0], y: e.p[1], r: 2.2, life: .6, max: .6 });
    STAINS.push({ x: e.p[0], y: e.p[1] + .2, r: 1.6, life: 14, max: 14 });
    if (e.type !== 'twin' || !E.some(o => o.alive && o.type === 'twin')) hint(`${t.name} ${e.type === 'twin' ? 'are' : 'is'} gone!`, 2200);
  }
  ui();
}
// one hit: damage, plus a poison stack from a Poison tile
function hit(e, st, dmg) {
  if (!e.alive) return;
  if (st.inkSlow) { e.slowUntil = Math.max(e.slowUntil || 0, T + 1); e.lingerAmt = Math.max(e.slowUntil > T ? e.lingerAmt || 0 : 0, st.inkSlow); }   // Ink rounds
  const d = dmg === undefined ? st.dmg : dmg;
  if (st.poison) { if (e.psn.length >= POISON_MAX) e.psn.shift(); e.psn.push({ t: T + POISON_TIME, d: d * POISON_SHARE * st.poison }); }
  damage(e, d, false, st.src);
}
const radius = e => .32 * e.sz;
function explode(x, y, st) {
  for (const e of E) {
    if (!e.alive || e.under) continue;
    const d = Math.hypot(e.p[0] - x, e.p[1] - y);
    if (d <= st.splash + radius(e) * .5) hit(e, st, d <= .35 ? st.dmg : st.dmg * (st.edge || .6));
  }
  if (st.napalm) PATCHES.push({ x, y, r: st.splash * .8, until: T + 2, dps: st.dmg * st.napalm, src: st.src });   // Napalm
  if (st.after) PROJ.push({ k: 'after', x1: x, y1: y, t: 0, dur: .25, st: { ...st, dmg: st.dmg * st.after, after: 0 } });
  FX.push({ k: 'blast', x, y, r: st.splash, life: .35, max: .35 });
  for (let i = 0; i < 8; i++) { const a = Math.random() * 7, v = 1 + Math.random() * 2; FLAKES.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: .5, max: .5, ink: true }); }
}
// targeting priorities: the highest-scoring enemy in range is chosen
// how far an enemy still has to go: compares enemies on different routes fairly
const togo = e => (map.routes[e.r || 0] || map.routes[0]).len - e.s;
// underground in a Faded ink tunnel: can't be targeted or hit
const inTunnel = (s, r) => !r && map.tunnels.some(([a, b]) => s >= a && s <= b);
const TARGETS = {
  first:  { name: 'First',     tip: 'closest to the spine', score: e => -togo(e) },
  last:   { name: 'Last',      tip: 'furthest from the spine', score: e => togo(e) },
  strong: { name: 'Strongest', tip: 'most health left', score: e => e.hp },
  weak:   { name: 'Weakest',   tip: 'least health left', score: e => -e.hp },
  close:  { name: 'Closest',   tip: 'nearest this tower', score: (e, d) => -d }
};
function pickTarget(tw, st, cx, cy) {
  const rule = TARGETS[tw.target] || TARGETS.first;
  let best = null, bestScore = -Infinity;
  for (const e of E) {
    if (!e.alive || e.under) continue;
    const d = Math.hypot(e.p[0] - cx, e.p[1] - cy);
    if (d > st.range || (st.min && d < st.min)) continue;
    const sc = rule.score(e, d);
    if (sc > bestScore) { bestScore = sc; best = e; }
  }
  return best;
}
function shockPulse(tw, st, cx, cy, stun = 0) {
  for (const e of E) if (e.alive && !e.under && inShockBox(e, tw)) {
    hit(e, st);
    if (stun && !ET[e.type].boss) e.pinUntil = Math.max(e.pinUntil || 0, T + stun);   // Tremor
    if (st.shockSlow) { e.slowUntil = Math.max(e.slowUntil || 0, T + st.shockSlow[1]); e.lingerAmt = Math.max(e.lingerAmt || 0, st.shockSlow[0]); }
  }
  FX.push({ k: 'ring', x: cx, y: cy, life: .45, max: .45 });
}
const inShockBox = (e, tw) => Math.abs(e.p[0] - (tw.x + .5)) <= 1.5 && Math.abs(e.p[1] - (tw.y + .5)) <= 1.5;
function fire(tw, st, tgt, cx, cy) {
  tw.flash = .06; tw.side ^= 1; tw.rec = 1;
  // critical hits: every Nth shot does extra damage (milestones)
  tw.shots = (tw.shots || 0) + 1;
  if (st.crit && tw.shots % st.crit === 0) { st = { ...st, dmg: st.dmg * st.critMult }; FX.push({ k: 'crit', x: tgt.p[0], y: tgt.p[1], life: .35, max: .35 }); }
  const bx = cx + Math.sin(tw.a) * .5, by = cy - Math.cos(tw.a) * .5;
  if (st.pellets && st.slugEvery && tw.shots % st.slugEvery === 0) {
    // Slugs: one heavy shot straight through the target and up to 2 enemies just behind it
    const sl = { ...st, dmg: st.dmg * st.pellets * st.slugMul }, line = [tgt, ...E.filter(e => e.alive && !e.under && e !== tgt && togo(e) > togo(tgt) && Math.hypot(e.p[0] - tgt.p[0], e.p[1] - tgt.p[1]) <= 1.2).sort((a, b) => togo(a) - togo(b)).slice(0, 2)];
    line.forEach(e => hit(e, sl));
    FX.push({ k: 'line', x1: bx, y1: by, x2: line[line.length - 1].p[0], y2: line[line.length - 1].p[1], life: .12, max: .12 });
  } else if (st.pellets) {
    // pellets aim at the target but keep flying past it until they hit something or run out
    for (let k = 0; k < st.pellets; k++) {
      const ang = tw.a + (k / (st.pellets - 1) - .5) * st.spread + (Math.random() - .5) * .05, sp = 16;
      PROJ.push({ k: 'pellet', x: bx, y: by, vx: Math.sin(ang) * sp, vy: -Math.cos(ang) * sp, left: st.range * PELLET_FLIGHT * (st.flight || 1), st });
    }
  } else if (st.splash) {
    // shells lead their target: aim where it will be when the shell lands
    const dur = st.lob ? 1.1 : Math.hypot(tgt.p[0] - cx, tgt.p[1] - cy) / 9, aim = posAt(tgt.s + tgt.sp * (1 - (tgt.slow || 0)) * dur, tgt.r);
    PROJ.push({ k: st.lob ? 'mortar' : 'shell', x0: bx, y0: by, x1: aim[0], y1: aim[1], t: 0, dur: Math.max(.08, dur), st });
    if (st.scatter && tw.shots % 3 === 0) {   // Scatter shot: 3 bomblets at the next enemies outside the main blast
      const far = E.filter(e => e.alive && !e.under && e !== tgt && Math.hypot(e.p[0] - aim[0], e.p[1] - aim[1]) > st.splash * .8).sort((a, b) => togo(a) - togo(b)).slice(0, 3);
      for (let k = 0; k < 3; k++) {
        const e = far[k], ang = Math.random() * 7;
        const at = e ? posAt(e.s + e.sp * (1 - (e.slow || 0)) * (dur + .1 + k * .08), e.r) : [aim[0] + Math.cos(ang) * 1.2, aim[1] + Math.sin(ang) * 1.2];
        PROJ.push({ k: 'mortar', x0: bx, y0: by, x1: at[0], y1: at[1], t: 0, dur: Math.max(.08, dur) + .1 + k * .08, st: { ...st, dmg: st.dmg * st.scatter, splash: st.splash * .6, scatter: 0, napalm: 0, after: 0 } });
      }
    }
  } else {
    let end = tgt;
    if (st.fount !== undefined || st.mark) {   // Quill: Fountain pen streaks and Calligrapher's marks
      tw.streak = tgt === tw.lastTgt ? Math.min(5, (tw.streak || 0) + 1) : 0; tw.lastTgt = tgt;
      if (st.fount) st = { ...st, dmg: st.dmg * (1 + st.fount * tw.streak) };
      if (st.mark && tw.shots % st.markEvery === 0) { tgt.qmarkUntil = T + 4; tgt.qmark = Math.max(tgt.qmarkUntil > T ? tgt.qmark || 0 : 0, st.mark); FX.push({ k: 'crit', x: tgt.p[0], y: tgt.p[1], life: .4, max: .4 }); }
    }
    hit(tgt, st);
    if (st.rico) {   // Ricochet: bounce to the nearest other enemy
      const o = E.filter(e => e.alive && !e.under && e !== tgt && Math.hypot(e.p[0] - tgt.p[0], e.p[1] - tgt.p[1]) <= 2.5).sort((a, b) => Math.hypot(a.p[0] - tgt.p[0], a.p[1] - tgt.p[1]) - Math.hypot(b.p[0] - tgt.p[0], b.p[1] - tgt.p[1]))[0];
      if (o) { hit(o, st, st.dmg * st.rico); FX.push({ k: 'line', x1: tgt.p[0], y1: tgt.p[1], x2: o.p[0], y2: o.p[1], life: .08, max: .08 }); if (st.exec && o.alive && !ET[o.type].boss && o.hp / o.max < st.exec) damage(o, o.hp + 1, true, st.src); }
    }
    if (st.exec && tgt.alive && !ET[tgt.type].boss && tgt.hp / tgt.max < st.exec) damage(tgt, tgt.hp + 1, true, st.src);   // Signature
    // pierce: the shot carries on into the nearest enemies just behind the target
    if (st.pierce) {
      const behind = E.filter(e => e.alive && !e.under && e !== tgt && togo(e) > togo(tgt) && Math.hypot(e.p[0] - tgt.p[0], e.p[1] - tgt.p[1]) <= 1)
        .sort((a, b) => togo(a) - togo(b)).slice(0, st.pierce);
      behind.forEach(e => { hit(e, st); end = e; });
    }
    FX.push({ k: 'line', x1: bx, y1: by, x2: end.p[0], y2: end.p[1], life: .06, max: .06 });
  }
}
function updateProjectiles(dt) {
  for (const p of PROJ) {
    if (p.k === 'pellet') {
      const steps = 3;
      for (let i = 0; i < steps && !p.done; i++) {
        const sx = p.vx * dt / steps, sy = p.vy * dt / steps;
        p.x += sx; p.y += sy; p.left -= Math.hypot(sx, sy);
        for (const e of E) if (e.alive && !e.under && Math.hypot(e.p[0] - p.x, e.p[1] - p.y) <= radius(e)) { hit(e, p.st); if (p.st.knock && e.alive && !ET[e.type].boss) { e.s = Math.max(0, e.s - p.st.knock / p.st.pellets * 2); e.p = posAt(e.s, e.r); } p.done = true; break; }
        if (p.left <= 0 || p.x < -1 || p.y < -1 || p.x > COLS || p.y > ROWS + 1) p.done = true;
      }
    } else {
      p.t += dt;
      if (p.t >= p.dur) { if (p.k === 'glob') globLand(p); else explode(p.x1, p.y1, p.st); p.done = true; }
    }
  }
  PROJ = PROJ.filter(p => !p.done);
}
// Stitcher pulse: the enemies caught become one stitch for a few seconds (an enemy is only ever in its newest stitch)
let STITCHES = [], PATCHES = [], BLEEDS = [];   // stitches; Napalm's burning patches
function stitchPulse(tw, st, near, cx, cy) {
  const g = { members: near, until: T + st.stitchTime, share: st.stitch, unravel: st.unravel || 0 };
  const pinNow = st.pin && tw.pinWave !== R.page * 100 + R.wave;
  if (pinNow) tw.pinWave = R.page * 100 + R.wave;
  const slow = Math.min(.4 + st.stitchSlow, st.stitchSlow + (st.binder || 0) * (near.length - 1));
  for (const e of near) {
    if (e.stitch && e.stitch !== g) e.stitch.members = e.stitch.members.filter(m => m !== e);
    e.stitch = g;
    e.slowUntil = Math.max(e.slowUntil || 0, g.until); e.lingerAmt = Math.max(e.slowUntil > T ? e.lingerAmt || 0 : 0, slow);
    if (pinNow) e.pinUntil = T + st.pin;
  }
  STITCHES.push(g);
  FX.push({ k: 'stitch', x: cx, y: cy, r: st.range, life: .45, max: .45 });
}
// every Ink Well-line tower with its current pool radius (base range, grown by kills up to double)
function inkWells() {
  const out = [];
  for (const tw of R.towers) {
    const c = cardOf(tw.uid);
    if (!c || !INK_LINE.has(c.branch)) continue;
    const st = towerStats(tw);
    out.push({ tw, st, x: tw.x + .5, y: tw.y + .5, r: st.range * (1 + Math.min(st.poolMax || 1, tw.grow || 0)) });
  }
  return out;
}
// the Burrower: up for DIG_UP seconds, then under for DIG_DOWN (untouchable, faster); surfacing stuns towers near it
// boss bar fill: all bosses on the page together (the Twins share one bar)
function bossFrac() { const bs = E.filter(e => e.alive && ET[e.type].boss); return bs.reduce((a, e) => a + Math.max(0, e.hp), 0) / (bs.reduce((a, e) => a + e.max, 0) || 1); }
function burrowStep(e, dt) {
  e.digT = (e.digT ?? DIG_UP) - dt;
  if (e.digT <= 0) {
    e.dig = !e.dig; e.digT = e.dig ? DIG_DOWN : DIG_UP;
    if (!e.dig) {
      for (const tw of R.towers) if (Math.hypot(tw.x + .5 - e.p[0], tw.y + .5 - e.p[1]) <= DIG_RANGE) { tw.jamUntil = Math.max(tw.jamUntil || 0, T + DIG_STUN); tw.jamKind = 'quake'; }
      FX.push({ k: 'blast', x: e.p[0], y: e.p[1], r: DIG_RANGE, life: .45, max: .45 });
      for (let i = 0; i < 10; i++) { const a = Math.random() * 7; FLAKES.push({ x: e.p[0], y: e.p[1], vx: Math.cos(a) * 1.6, vy: Math.sin(a) * 1.6 - 1.4, life: .7, max: .7 }); }
    }
  }
  if (e.dig) e.under = true;
}
// a Twin left alone brings its twin back at half health unless it dies within TWIN_WINDOW
function twinStep(e) {
  if (!e.reviveAt || T < e.reviveAt) return;
  const d = e.reviveOf, n = makeEnemy('twin', Math.max(0, d.s), e.u, d.r);
  n.hp = n.max * .5; n.vi = d.vi; n.twin = e; n.pair = e.pair; e.twin = n; e.reviveAt = 0; e.pair.revives++;
  NEWE.push(n); FX.push({ k: 'blast', x: n.p[0], y: n.p[1], r: 1.2, life: .4, max: .4 });
  hint('The Twin came back at half health', 2000);
}
// the Bleed spills a puddle for every 10% of its health lost; puddles crawl back up as Seeps
function bleedStep(e) {
  e.nextBleed ??= .9;
  while (e.hp / e.max <= e.nextBleed + 1e-9 && e.nextBleed > 0) {
    BLEEDS.push({ x: e.p[0] + (Math.random() - .5) * .6, y: e.p[1] + .2, s: Math.max(0, e.s - .2), r: e.r, left: BLEED_SEEPS, next: T + .4, born: T });
    e.nextBleed -= .1;
  }
}
// the Splat swells, then spits a glob at the strongest tower in reach that isn't already jammed
function splatStep(e, dt) {
  e.spitT = (e.spitT ?? SPLAT_EVERY * .6) - dt;
  e.charge = Math.max(0, Math.min(1, 1 - e.spitT / .6));
  if (e.spitT > 0) return;
  const tgt = R.towers.filter(tw => !(tw.jamUntil > T) && Math.hypot(tw.x + .5 - e.p[0], tw.y + .5 - e.p[1]) <= SPLAT_RANGE)
    .sort((a, b) => (b.rank - a.rank) || ((cardOf(b.uid) || {}).lvl - (cardOf(a.uid) || {}).lvl) || (Math.hypot(a.x - e.p[0], a.y - e.p[1]) - Math.hypot(b.x - e.p[0], b.y - e.p[1])))[0];
  if (!tgt) { e.spitT = .4; return; }   // nothing in reach: check again shortly
  e.spitT = SPLAT_EVERY;
  PROJ.push({ k: 'glob', x0: e.p[0], y0: e.p[1] - e.sz * .45, x1: tgt.x + .5, y1: tgt.y + .5, t: 0, dur: SPLAT_FLY, tw: tgt });
}
function globLand(p) {
  const tw = p.tw; if (!R.towers.includes(tw)) return;
  tw.jamUntil = T + SPLAT_JAM; tw.jamKind = 'ink';
  FX.push({ k: 'blast', x: p.x1, y: p.y1, r: .7, life: .3, max: .3 });
  if (!R.seenJam) { R.seenJam = true; hint('Splattered: that tower is stopped until the ink clears', 2200); }
}
// the Smear drags a wet trail behind it and smudges modifiers it passes
function smearStep(e) {
  const last = TRAIL[TRAIL.length - 1];
  if (!last || Math.hypot(last[0] - e.p[0], last[1] - e.p[1]) >= .25) {
    // each drop of the trail: uneven size, nudged sideways so it spills past the path edges; now and then a wide pool
    const pool = Math.random() < .1, r = pool ? .7 + Math.random() * .3 : .35 + Math.random() * .3;
    TRAIL.push([e.p[0] + (Math.random() - .5) * (pool ? .9 : .55), e.p[1] + (Math.random() - .5) * (pool ? .9 : .55), r, Math.random() * 3, pool, T]);
    TRAIL_TILES.add(Math.floor(e.p[0]) + ',' + Math.floor(e.p[1]));
  }
  for (const m of R.mods) {
    if (m.smudged || Math.abs(m.x + .5 - e.p[0]) > SMUDGE_REACH || Math.abs(m.y + .5 - e.p[1]) > SMUDGE_REACH) continue;
    m.smudged = true; const card = cardOf(m.uid);
    FX.push({ k: 'ring', x: m.x + .5, y: m.y + .5, life: .45, max: .45 });
    hint(`The Smear smudged a ${card ? MOD_NAMES[card.kind] : 'modifier'}: it no longer works`, 2200);
  }
}
function update(dt) {
  if (R.phase === 'wave') {
    R.st.t += dt;
    spawnT -= dt;
    if (queue.length && spawnT <= 0) {
      const [type, gap] = queue.shift(), r = map.routes.length > 1 && !ET[type].boss ? spawnN++ % map.routes.length : 0;   // Two wells: spawns alternate between blots
      if (type === 'twin') {   // the Twins: one from each blot (or one just behind the other on a single path), sharing a revive count
        const two = map.routes.length > 1, a = makeEnemy('twin', 0, baseHp(), 0), b = makeEnemy('twin', two ? 0 : -1.4, baseHp(), two ? 1 : 0), pair = { revives: 0 };
        a.vi = 0; b.vi = 1; a.twin = b; b.twin = a; a.pair = b.pair = pair; E.push(a, b);
      } else E.push(makeEnemy(type, 0, baseHp(), r));
      spawnT = gap;
    }
    // Ink Wells: every enemy in a pool is slowed (strongest pool wins, no stacking);
    // Burning Ink pools also set enemies on fire. Pools spread with kills and shrink back over time.
    const wells = inkWells();
    for (const w of wells) {
      w.tw.grow = Math.max(0, (w.tw.grow || 0) - .04 * dt);
      if (w.st.undertow && (w.tw.utT = (w.tw.utT || 0) + dt) >= 6) {   // Undertow: drag what's in the pool backwards
        w.tw.utT = 0;
        for (const e of E) if (e.alive && !e.under && !ET[e.type].boss && Math.hypot(e.p[0] - w.x, e.p[1] - w.y) <= w.r) { e.s = Math.max(0, e.s - w.st.undertow); e.p = posAt(e.s, e.r); }
        FX.push({ k: 'stitch', x: w.x, y: w.y, r: w.r, life: .5, max: .5 });
      }
    }
    for (const pt of PATCHES) for (const e of E) if (e.alive && !e.under && Math.hypot(e.p[0] - pt.x, e.p[1] - pt.y) <= pt.r) damage(e, pt.dps * dt, true, pt.src);   // Napalm patches
    PATCHES = PATCHES.filter(pt => pt.until > T);
    for (const e of E) {
      if (!e.alive) continue;
      let slow = 0, fire = 0, vuln = 0;
      if (!e.under) for (const w of wells) if (Math.hypot(e.p[0] - w.x, e.p[1] - w.y) <= w.r) {
        slow = Math.max(slow, w.st.slow); if (w.st.fire) { fire = Math.max(fire, w.st.fire); if (w.st.spreadT) e.spreadT = Math.max(e.spreadT || 0, w.st.spreadT); }
        if (w.st.drown) { e.drownT = (e.drownT || 0) + dt; if (e.drownT > 2) { damage(e, e.u * w.st.drown * dt, true, w.tw && cardOf(w.tw.uid) ? cardOf(w.tw.uid).branch : 'deep'); if (!e.alive) break; } }
        if (w.st.linger) { e.slowUntil = Math.max(e.slowUntil || 0, T + w.st.linger); e.lingerAmt = Math.max(e.lingerAmt || 0, w.st.slow); }
        if (w.st.vuln) vuln = Math.max(vuln, w.st.vuln);
      }
      if (!e.alive) continue;
      if (!slow && e.slowUntil > T) slow = e.lingerAmt || 0;   // lingering slow after leaving a pool, or from a Shockwave
      if (e.trapSlowUntil > T) slow = Math.max(slow, e.trapSlow);   // sticky ink from a trap (strongest slow wins)
      if (e.pinUntil > T) slow = 1;   // pinned by a Bookmark
      if (e.slowUntil <= T) e.lingerAmt = 0;
      e.slow = slow;
      e.vuln = (vuln || (e.vuln && e.slowUntil > T)) ? Math.max(vuln, e.vuln || 0) : 0;   // vulnerability lasts while slowed
      if (fire) { e.burnT = T + FIRE_GRACE; e.fire = fire; }
      const slick = e.type !== 'smear' && TRAIL_TILES.has(Math.floor(e.p[0]) + ',' + Math.floor(e.p[1])) ? SLICK : 1;   // the Smear's trail speeds enemies up
      e.s += e.sp * (1 - slow) * slick * (e.dig ? DIG_SPEED : 1) * dt; e.p = posAt(Math.max(0, e.s), e.r);
      e.under = inTunnel(e.s, e.r);
      if (e.type === 'burrow') burrowStep(e, dt);
      if (e.type === 'twin') twinStep(e);
      if (e.type === 'bleed') bleedStep(e);
      if (e.type === 'smear') smearStep(e);
      if (e.type === 'splat') splatStep(e, dt);
      if (R.traps.length && !e.under) {   // standing on a trap
        const tx = Math.floor(e.p[0]), ty = Math.floor(e.p[1]), tp = R.traps.find(t => t.x === tx && t.y === ty);
        if (tp) {
          const ks = trapMods(tp), f = ks.length > 1 ? MOD_PAIR : 1, n = k => ks.filter(x => x === k).length * f, has = k => ks.includes(k);
          if (has('gear')) { e.trapSlow = Math.min(TRAP_SLOW_CAP, TRAP_GRAB * n('gear') * (1 + bonus('m_gear'))); e.trapSlowUntil = T + .15; }
          if (T >= (e.trapCd || 0)) {
            e.trapCd = T + TRAP_TICK / (1 + bonus('tr_rate'));
            damage(e, TRAP_HIT * (1 + bonus('tr_dmg')), false, 'traphit'); if (!e.alive) continue;
            if (has('poison')) { if (e.psn.length >= POISON_MAX) e.psn.shift(); e.psn.push({ t: T + POISON_TIME, d: TRAP_DPS * n('poison') * (1 + bonus('m_poison')), src: 'trap' }); }
            if (has('spy')) { e.markUntil = T + TRAP_MARK_TIME; e.markAmt = TRAP_MARK * n('spy') * (1 + bonus('m_spy')); }
            if (has('whet')) { damage(e, TRAP_SPIKE * n('whet') * (1 + bonus('m_whet')), false, 'spike'); if (!e.alive) continue; }
          }
        }
      }
      const burning = e.burnT > T;
      if (burning && e.spreadT) {   // Spreading flames: one hop to anything close that isn't already burning
        for (const o of E) if (o !== e && o.alive && !o.under && !(o.burnT > T) && Math.hypot(o.p[0] - e.p[0], o.p[1] - e.p[1]) <= .8) { o.burnT = T + e.spreadT; o.fire = (e.fire || 0) * .7; }
      }
      if (burning) { damage(e, e.fire * dt, true, 'burn'); if (!e.alive) continue; }
      const regen = ET[e.type].regen;
      if (regen && !burning) e.hp = Math.min(e.max, e.hp + e.max * regen * dt);
      if (e.psn.length) {
        e.psn = e.psn.filter(p => p.t > T);
        if (e.psn.length) {
          let tower = 0, trap = 0; for (const p of e.psn) if (p.src === 'trap') trap += p.d; else tower += p.d;
          if (tower) damage(e, tower * dt, true, 'poison');
          if (trap && e.alive) damage(e, trap * dt, true, 'trap');
          if (!e.alive) continue;
        }
      }
      if (togo(e) <= 0) {
        e.alive = false; R.stain = Math.min(1, R.stain + (e.stain ?? ET[e.type].stain) * (1 - bonus('ward')));
        R.st.leaks++; R.st.peak = Math.max(R.st.peak, R.stain);
        if (R.stain >= 1 - 1e-6) { lose(); return; }
      }
    }
    for (const tw of R.towers) {
      const card = cardOf(tw.uid); if (!card) continue;
      const st = towerStats(tw), cx = tw.x + .5, cy = tw.y + .5;
      tw.cd -= dt; tw.flash = Math.max(0, tw.flash - dt); tw.rec = Math.max(0, tw.rec - dt * 3); tw.pulse += dt;
      if (st.slow) continue;
      if (tw.jamUntil > T) { tw.cd = Math.max(tw.cd, 0); continue; }   // splattered by the Splat: stopped until the ink clears   // Ink Wells don't shoot; their slow is applied above
      if (st.stitch) {   // Stitcher: pulses when at least two enemies are in reach
        if (tw.cd <= 0) {
          const near = E.filter(e => e.alive && !e.under && Math.hypot(e.p[0] - cx, e.p[1] - cy) <= st.range)
            .sort((a, b) => Math.hypot(a.p[0] - cx, a.p[1] - cy) - Math.hypot(b.p[0] - cx, b.p[1] - cy)).slice(0, st.stitchMax);
          if (near.length >= 2) { tw.cd = 1 / st.rate; tw.pulse = 0; stitchPulse(tw, st, near, cx, cy); }
        }
        continue;
      }
      if (st.shock) {
        // the shockwave doesn't aim: it pulses whenever something is on the tiles around it
        if (tw.cd <= 0 && E.some(e => e.alive && !e.under && inShockBox(e, tw))) {
          tw.cd = 1 / st.rate; tw.pulse = 0;
          tw.resN = st.reson && T - (tw.lastPulse ?? -9) <= 1 / st.rate + .4 ? Math.min(3, (tw.resN || 0) + 1) : 0; tw.lastPulse = T;   // Resonance
          tw.pulses = (tw.pulses || 0) + 1;
          shockPulse(tw, st.reson ? { ...st, dmg: st.dmg * (1 + st.reson * tw.resN) } : st, cx, cy, st.tremor && tw.pulses % 4 === 0 ? st.tremor : 0);
          if (st.after) { tw.afterT = T + .25; tw.afterSt = { ...st, dmg: st.dmg * st.after }; }
        }
        if (tw.afterT && T >= tw.afterT) { shockPulse(tw, tw.afterSt, cx, cy); tw.afterT = 0; }   // aftershock
        continue;
      }
      const tgt = pickTarget(tw, st, cx, cy);
      if (tgt) {
        const want = Math.atan2(tgt.p[0] - cx, -(tgt.p[1] - cy));
        let df = want - tw.a; df = Math.atan2(Math.sin(df), Math.cos(df));
        tw.a += df * Math.min(1, dt * (CANNON_LINE.has(card.branch) ? (st.lob ? 4 : 7) : 14));
        if (st.hot) tw.hotT = Math.min(3, (tw.hotT || 0) + dt);   // Hot barrel heats while it has a target
        if (tw.cd <= 0 && Math.abs(df) < (st.lob ? .8 : .4)) {
          tw.cd = 1 / (st.rate * (1 + (st.hot || 0) * (tw.hotT || 0))); fire(tw, st, tgt, cx, cy);
          if (st.dbl && Math.random() < st.dbl && tgt.alive) fire(tw, st, tgt, cx, cy);   // fires twice at once
        }
      } else { if (tw.cd < 0) tw.cd = 0; if (tw.hotT) tw.hotT = Math.max(0, tw.hotT - 2 * dt); }
    }
    // Running ink: the spine stains on its own while anything is on the page
    if (twistOf(R.ch) === 'running' && (E.length || queue.length)) {
      R.stain = Math.min(1, R.stain + RUN_RATE * (1 - bonus('ward')) * dt); R.st.peak = Math.max(R.st.peak, R.stain);
      if (R.stain >= 1 - 1e-6) { lose(); return; }
    }
    STITCHES = STITCHES.filter(g => g.until > T && g.members.some(m => m.alive));
    updateProjectiles(dt);
    for (const pd of BLEEDS) if (pd.left > 0 && T >= pd.next) {
      const sp = makeEnemy('seep', pd.s, baseHp(), pd.r); sp.gold = 1; sp.ink = 0; NEWE.push(sp); pd.left--; pd.next = T + BLEED_GAP;
    }
    BLEEDS = BLEEDS.filter(pd => pd.left > 0 || T < pd.next + 2);
    if (NEWE.length) { E.push(...NEWE); NEWE = []; }
    E = E.filter(e => e.alive);
    if (!queue.length && !E.length && !NEWE.length && !BLEEDS.some(pd => pd.left > 0)) endWave();
  }
  FX = FX.filter(f => (f.life -= dt) > 0);
  FLAKES = FLAKES.filter(f => { f.x += f.vx * dt; f.y += f.vy * dt; f.vy += .6 * dt; f.vx *= .97; return (f.life -= dt) > 0; });
  STAINS = STAINS.filter(s => (s.life -= dt) > 0);
}

// ============================================================ rendering
function drawMap(cv, m, spine) {
  const wU = spine ? TW : COLS;
  cv.width = Math.round(wU * UNIT * DPR); cv.height = Math.round(ROWS * UNIT * DPR);
  const c = cv.getContext('2d'), k = UNIT * DPR; c.setTransform(spine ? -k : k, 0, 0, k, spine ? cv.width : 0, 0);   // the full board is drawn mirrored
  c.fillStyle = P; c.fillRect(0, 0, wU, ROWS);
  c.fillStyle = '#d9c9a6'; c.fillRect(0, 0, .35, ROWS);
  c.fillStyle = D; c.globalAlpha = .08; for (let i = 0; i < 5; i++) c.fillRect(31.6 + i * .28, 0, 1.6 - i * .28, ROWS); c.globalAlpha = 1;
  if (spine) {
    c.fillStyle = '#3a312a'; c.fillRect(33, 0, 2, ROWS); c.fillStyle = '#2b2420'; c.fillRect(33, 0, .35, ROWS);
    c.strokeStyle = L; c.lineWidth = .12;
    for (let i = 0; i < 10; i++) { const sy = 1.2 + i * 2.4 - .4; c.beginPath(); c.moveTo(33.5, sy); c.lineTo(34.4, sy + .8); c.moveTo(34.4, sy); c.lineTo(33.5, sy + .8); c.stroke(); }
    c.fillStyle = M; c.fillRect(34.6, 0, .4, ROWS);
  }
  m.stains.forEach(s => { c.globalAlpha = .25; c.fillStyle = L; c.beginPath(); c.ellipse(s[0], s[1], s[2], s[3], s[4], 0, 7); c.fill(); });
  c.globalAlpha = .3; c.fillStyle = M; for (let y = 1; y < ROWS; y++) for (let x = 1; x < COLS; x++) c.fillRect(x - .04, y - .04, .08, .08); c.globalAlpha = 1;
  c.lineWidth = .1; c.strokeStyle = I; c.lineCap = 'round';
  m.deco.forEach(([x, y, t]) => {
    if (t === 0) { const cx = x + .5, by = y + .85; c.beginPath(); c.moveTo(cx - .6, by); c.lineTo(cx, y + .1); c.lineTo(cx + .6, by); c.stroke(); c.beginPath(); for (let h = 0; h < 3; h++) { c.moveTo(cx + .1 + h * .15, y + .4 + h * .15); c.lineTo(cx + .05 + h * .15, by); } c.stroke(); }
    else if (t === 1) { const cx = x + .5, cy = y + .4; c.beginPath(); c.arc(cx, cy, .32, 0, 7); c.stroke(); c.beginPath(); c.moveTo(cx, cy + .32); c.lineTo(cx, y + .9); c.stroke(); }
    else ell(c, x + .5, y + .6, .3, .2, D);
  });
  const routes = m.routes || [m];
  const st = (col, w, dash) => { c.strokeStyle = col; c.lineWidth = w; c.lineJoin = 'round'; c.setLineDash(dash || []); for (const r of routes) { c.beginPath(); r.pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke(); } c.setLineDash([]); };
  st(D, 1.1); st('#d8c9a6', .85); st(I, .1, [.4, .32]);
  // Blotted pages: irregular ink clumps with a few splatters
  (m.blots || []).forEach(([bx, by, br, rot], bi) => {
    c.fillStyle = I; c.globalAlpha = .18; c.beginPath(); c.ellipse(bx, by, br * 1.12, br * 1.05, rot, 0, 7); c.fill(); c.globalAlpha = .92;
    c.beginPath();
    for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI * 2, rr = br * (.95 + .1 * Math.sin(a * 3 + rot) + .06 * Math.sin(a * 5 + bi)); i ? c.lineTo(bx + Math.cos(a) * rr, by + Math.sin(a) * rr * .9) : c.moveTo(bx + rr, by); }
    c.fill();
    for (let i = 0; i < 5; i++) { const a = rot + i * 1.3, rr = br * (1.12 + (i % 3) * .12); c.beginPath(); c.arc(bx + Math.cos(a) * rr, by + Math.sin(a) * rr, .08 + (i % 2) * .09, 0, 7); c.fill(); }
    c.globalAlpha = 1;
  });
  // Faded ink: the tunnel stretches are rubbed over in graphite, with dark mouths at each end
  for (const [a, b] of (m.tunnels || [])) {
    const r0 = routes[0], at = s0 => { for (let i = 1; i < r0.pts.length; i++) if (s0 <= r0.cum[i]) { const f = (s0 - r0.cum[i - 1]) / (r0.cum[i] - r0.cum[i - 1]), p = r0.pts[i - 1], q = r0.pts[i]; return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; } return r0.pts[r0.pts.length - 1]; };
    const pts = []; for (let s0 = a; s0 <= b; s0 += .2) pts.push(at(s0));
    const line = (w, col, al) => { c.strokeStyle = col; c.globalAlpha = al; c.lineWidth = w; c.lineCap = 'round'; c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke(); };
    line(1.5, '#8f826d', .55); line(1.05, '#6f6352', .45);
    for (let k = 0; k < 5; k++) { c.globalAlpha = .25; c.lineWidth = .06; c.strokeStyle = I; c.beginPath(); pts.forEach((p, i) => { const o = (k - 2) * .16; i ? c.lineTo(p[0] + o, p[1] - o) : c.moveTo(p[0] + o, p[1] - o); }); c.stroke(); }
    c.globalAlpha = 1;
    for (const [p, q] of [[pts[0], pts[1]], [pts[pts.length - 1], pts[pts.length - 2]]]) {
      const ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
      c.fillStyle = I; c.beginPath(); c.ellipse(p[0], p[1], .3, .62, ang, 0, 7); c.fill();
    }
  }
  routes.forEach((r, ri) => {   // the ink blot(s) enemies pour out of
    const [ex, ey] = r.pts[0];
    c.fillStyle = I; c.globalAlpha = .2; c.beginPath(); c.ellipse(ex, ey, 1.9, 1.7, 0, 0, 7); c.fill(); c.globalAlpha = 1;
    c.beginPath(); c.ellipse(ex, ey, 1.25, 1.15, 0, 0, 7); c.fill();
    for (let i = 0; i < 6; i++) { const a = i * 1.07 + m.seed % 7 + ri * 2, rr = 1.25 + (i % 3) * .3; c.beginPath(); c.arc(ex + Math.cos(a) * rr, ey + Math.sin(a) * rr, .12 + (i % 2) * .1, 0, 7); c.fill(); }
  });
  if (spine) { const xy = m.pts[m.pts.length - 1][1]; c.fillStyle = W; c.globalAlpha = .9; c.beginPath(); c.ellipse(33.9, xy, .75, 1.3, 0, 0, 7); c.fill(); c.globalAlpha = 1; }
}
function spineStain(c) {
  if (R.stain <= 0) return;
  const y0 = map.pts[map.pts.length - 1][1];
  let top = y0 - R.stain * ROWS / 2, bot = y0 + R.stain * ROWS / 2;
  if (top < 0) { bot -= top; top = 0; } if (bot > ROWS) { top -= bot - ROWS; bot = ROWS; } top = Math.max(0, top);
  const edge = (x, b, d) => b + d * (.3 * Math.sin(x * 5 + T * 1.3) + .18 * Math.sin(x * 11 - T * .9));
  const path = g => { c.beginPath(); for (let x = 33; x <= 35.01; x += .1) c.lineTo(x, top > 0 ? edge(x, top - g, -1) : top); for (let x = 35; x >= 32.99; x -= .1) c.lineTo(x, bot < ROWS ? edge(x, bot + g, 1) : bot); c.closePath(); };
  c.fillStyle = I; c.globalAlpha = .3; path(.4); c.fill(); c.globalAlpha = .96; path(0); c.fill(); c.globalAlpha = 1;
  if (bot < ROWS) { drip(c, 33.5, bot, .4 + (Math.sin(T * 1.7) + 1) * .35); drip(c, 34.3, bot, .2 + (Math.cos(T * 1.3) + 1) * .25); }
}
// draws any stage of the tower tree; drawCannon still uses its own branch names
function drawTowerKey(c, key, a, fl, side, rec, pulse, rank, t) {
  if (key === 'stitch') drawStitcher(c, t, pulse, rank);
  else if (INK_LINE.has(key)) drawInkwell(c, t, rank, key);
  else if (CANNON_LINE.has(key)) drawCannon(c, key === 'cannon' ? 'base' : key, a, fl, rec, pulse, rank);
  else drawTurret(c, key, a, fl, side, rank);
}
function drawTower(c, tw, card) {
  drawTowerKey(c, card.branch, tw.a, tw.flash > 0, tw.side, tw.rec || 0, tw.pulse === undefined ? 9 : tw.pulse, tw.rank, T + tw.x * .37);
}
function rangeShape(c, x, y, st, col) {
  c.strokeStyle = col; c.lineWidth = .06; c.setLineDash([.25, .2]); c.beginPath();
  if (st.shock) c.rect(x - 1, y - 1, 3, 3);
  else { c.arc(x + .5, y + .5, st.range, 0, 7); if (st.min) { c.moveTo(x + .5 + st.min, y + .5); c.arc(x + .5, y + .5, st.min, 0, 7); } }
  c.stroke(); c.setLineDash([]);
}
// ============================================================ ambient page life
// Faint ink wind: a stroke sweeps across the page, curls at its end, then is erased from the tail.
// Now and then a small pencil sketch (hatching, a spiral, a little star) fades in and out.
// Purely decorative: nothing here touches the game.
let AMB = [], ambNext = 0;
const AMB_MAX = 5;
function makeSwirl() {
  const x0 = 2 + Math.random() * 29, y0 = 2 + Math.random() * 20;
  const a = (Math.random() - .5) * .9 + (Math.random() < .5 ? 0 : Math.PI);
  const L = 4 + Math.random() * 5, amp = .25 + Math.random() * .5, waves = 1 + Math.random() * 1.2;
  const curlR = .5 + Math.random() * .5, curlDir = Math.random() < .5 ? 1 : -1;
  const ca = Math.cos(a), sa = Math.sin(a), pts = [];
  for (let i = 0; i <= 34; i++) {   // the sweep: a gentle wave along the wind direction
    const t = i / 34, along = t * L, side = Math.sin(t * Math.PI * waves) * amp * (1 - t * .4);
    pts.push([x0 + ca * along - sa * side, y0 + sa * along + ca * side]);
  }
  const [ex, ey] = pts[pts.length - 1], [px, py] = pts[pts.length - 2];
  let h = Math.atan2(ey - py, ex - px);
  const cx = ex + Math.cos(h + curlDir * Math.PI / 2) * curlR, cy = ey + Math.sin(h + curlDir * Math.PI / 2) * curlR;
  let ang = Math.atan2(ey - cy, ex - cx);
  for (let i = 1; i <= 16; i++) {   // the curl: a tightening spiral at the end
    ang += curlDir * .4; const r = curlR * (1 - i / 22);
    pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]);
  }
  return { k: 'swirl', pts, born: T, life: 3.6 + Math.random(), w: .08 + Math.random() * .05 };
}
function makeSketch() {
  const x = 2 + Math.random() * 29, y = 2 + Math.random() * 20, kind = Math.floor(Math.random() * 3);
  return { k: 'sketch', kind, x, y, s: .5 + Math.random() * .5, rot: Math.random() * 6, born: T, life: 3 + Math.random() * 1.5 };
}
function drawAmbient(c) {
  if (T >= ambNext && AMB.length < AMB_MAX) {
    AMB.push(Math.random() < .7 ? makeSwirl() : makeSketch());
    ambNext = T + .7 + Math.random() * 1.1;
  }
  AMB = AMB.filter(a => T - a.born < a.life);
  c.save(); c.beginPath(); c.rect(0, 0, COLS, ROWS); c.clip();   // keep the wind off the spine
  c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = I;
  for (const a of AMB) {
    const age = (T - a.born) / a.life;
    if (a.k === 'swirl') {
      // the head draws on over the first 40% of its life; the tail is erased over the last 45%
      const n = a.pts.length - 1, head = Math.min(1, age / .4) * n, tail = Math.max(0, (age - .55) / .45) * n;
      for (let i = Math.floor(tail); i < Math.min(n, Math.ceil(head)); i++) {
        const f = i / n;
        c.globalAlpha = .34 * (1 - Math.max(0, (age - .75) / .25));
        c.lineWidth = a.w * (1 - f * .6);
        c.beginPath(); c.moveTo(a.pts[i][0], a.pts[i][1]); c.lineTo(a.pts[i + 1][0], a.pts[i + 1][1]); c.stroke();
      }
    } else {
      c.globalAlpha = .26 * Math.sin(Math.min(1, age) * Math.PI);   // fades in, then out
      c.lineWidth = .045;
      c.save(); c.translate(a.x, a.y); c.rotate(a.rot); c.scale(a.s, a.s); c.beginPath();
      if (a.kind === 0) for (let i = 0; i < 4; i++) { c.moveTo(-.6 + i * .3, .5); c.lineTo(-.2 + i * .3, -.5); }   // hatching
      else if (a.kind === 1) { for (let i = 0; i <= 40; i++) { const t = i / 40 * Math.PI * 4, r = .05 + t * .045; i ? c.lineTo(Math.cos(t) * r, Math.sin(t) * r) : c.moveTo(r, 0); } }   // spiral
      else for (let i = 0; i < 4; i++) { const t = i * Math.PI / 4; c.moveTo(Math.cos(t) * .5, Math.sin(t) * .5); c.lineTo(-Math.cos(t) * .5, -Math.sin(t) * .5); }   // asterisk
      c.stroke(); c.restore();
    }
  }
  c.restore(); c.globalAlpha = 1;
}
function render() {
  const cv = $('ent'), c = cv.getContext('2d');
  const w = Math.round(TW * UNIT * DPR), h = Math.round(ROWS * UNIT * DPR);
  if (cv.width !== w) { cv.width = w; cv.height = h; }
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h); c.setTransform(-UNIT * DPR, 0, 0, UNIT * DPR, w, 0);   // mirrored, as for the map
  const boss = E.find(e => e.alive && ET[e.type].boss), bb = $('bossBar');
  $('hint').classList.toggle('below', !!boss);   // keep hints clear of the boss bar
  if (boss) { bb.style.display = 'block'; const nm = bb.querySelector('.bbn'); if (nm.textContent !== ET[boss.type].name) nm.textContent = ET[boss.type].name; $('bossFill').style.width = (Math.max(0, bossFrac()) * 100).toFixed(1) + '%'; } else if (bb.style.display !== 'none') bb.style.display = 'none';
  drawAmbient(c);
  if (TRAIL.length) {   // the Smear's wet trail: one dark uneven sheet with darker pools and a little shine
    // each drop starts small at the slug's tail and spreads out over a couple of seconds as the slug slimes away
    const grow = born => { const q = Math.min(1, (T - born) / TRAIL_SPREAD); return .18 + .82 * q * (2 - q); };
    c.fillStyle = I; c.globalAlpha = .8; c.beginPath();
    for (const [x0, y, r0, a, , born] of TRAIL) { const r = r0 * grow(born), x = x0; c.moveTo(x + r * 1.1, y); c.ellipse(x, y, r * 1.1, r * .85, a, 0, 7); }
    c.fill(); c.globalAlpha = .95; c.beginPath();
    for (const [x, y, r0, a, pool, born] of TRAIL) if (pool) { const r = r0 * grow(born); c.moveTo(x + r * .8, y); c.ellipse(x, y, r * .8, r * .55, a, 0, 7); }
    c.fill(); c.globalAlpha = .1; c.strokeStyle = W; c.lineWidth = .06; c.beginPath();
    for (const [x, y, r0, a, pool, born] of TRAIL) if (pool) { const r = r0 * grow(born); c.moveTo(x - r * .4, y - r * .25); c.quadraticCurveTo(x, y - r * .45, x + r * .4, y - r * .25); }
    c.stroke(); c.globalAlpha = 1;
  }
  for (const s of STAINS) { c.globalAlpha = .35 * (s.life / s.max); ell(c, s.x, s.y, s.r * 1.4, s.r * .7, D); } c.globalAlpha = 1;
  if (pend && (sel === null || !canPlay() || !R.hand[sel])) clearPend();
  const hover = pend || hoverPt;
  if (sel !== null && hover && canPlay()) {
    const card = cardOf(R.hand[sel]), ok = card && placeCheck(card, hover.x, hover.y) === '';
    c.fillStyle = ok ? 'rgba(31,27,24,.12)' : 'rgba(160,40,30,.28)'; c.fillRect(hover.x, hover.y, 1, 1);
    if (ok && isTower(card)) rangeShape(c, hover.x, hover.y, stats(card, 0), M);
    if (pend && card) {   // a waiting placement: the card's picture on the tile, ringed so it reads as "not placed yet"
      if (!ghostArt || ghostArt.id !== card.uid) { const g = document.createElement('canvas'); g.width = g.height = 64; art(g, card); ghostArt = { id: card.uid, cv: g }; }
      c.globalAlpha = ok ? .8 : .45; c.save(); c.translate(hover.x + .5, hover.y + .5); c.scale(-1, 1); c.drawImage(ghostArt.cv, -.5, -.5, 1, 1); c.restore(); c.globalAlpha = 1;
      c.strokeStyle = ok ? I : 'rgb(160,40,30)'; c.lineWidth = .08; c.setLineDash([.18, .12]); c.strokeRect(hover.x + .04, hover.y + .04, .92, .92); c.setLineDash([]);
    }
  }
  if (menuTower && R.towers.includes(menuTower)) {
    rangeShape(c, menuTower.x, menuTower.y, towerStats(menuTower), I);
    c.strokeStyle = I; c.lineWidth = .08; c.strokeRect(menuTower.x - .05, menuTower.y - .05, 1.1, 1.1);
  }
  // Ink Well pools: a soft ink stain showing the current (spreading) area; Burning Ink adds flames on the rim
  for (const w of inkWells()) {
    c.globalAlpha = .1; ell(c, w.x, w.y, w.r, w.r, I); c.globalAlpha = .45;
    c.strokeStyle = D; c.lineWidth = .05; c.setLineDash([.18, .14]); c.beginPath(); c.arc(w.x, w.y, w.r, 0, 7); c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
    if (w.st.fire) for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2 + T * .3, fx = w.x + Math.cos(a) * w.r, fy = w.y + Math.sin(a) * w.r, h = .22 + Math.sin(T * 7 + i * 1.7) * .08;
      c.fillStyle = W; c.strokeStyle = I; c.lineWidth = .03; c.beginPath(); c.moveTo(fx - .08, fy); c.quadraticCurveTo(fx - .09, fy - h * .5, fx + Math.sin(T * 6 + i) * .03, fy - h); c.quadraticCurveTo(fx + .09, fy - h * .5, fx + .08, fy); c.closePath(); c.fill(); c.stroke();
    }
  }
  for (const tp of (R.traps || [])) {
    c.save(); c.translate(tp.x - .05, tp.y - .05); c.scale(1.1 / 24, 1.1 / 24); drawTrap(c, T + tp.x);
    const ks = trapMods(tp);   // its modifier(s) in the centre
    if (ks.length === 1) { ell(c, 12, 12, 6, 6, W); c.translate(12 - 7.2, 12 - 7.2); c.scale(.6, .6); MOD_ICON[ks[0]](c); }
    else if (ks.length > 1) { ell(c, 12, 12, 6.4, 6.4, W); ks.forEach((k, i) => { c.save(); c.translate(i ? 12.2 : 5.6, 7.6); c.scale(.38, .38); MOD_ICON[k](c); c.restore(); }); }
    c.restore();
  }
  const smudge = (x, y, r) => { c.save(); c.globalAlpha = .55; c.strokeStyle = I; c.lineCap = 'round'; c.lineWidth = .16; c.beginPath(); for (let i = 0; i < 3; i++) { c.moveTo(x - r, y - r * .5 + i * r * .5); c.lineTo(x + r, y - r * .9 + i * r * .5); } c.stroke(); c.restore(); };
  for (const m of R.mods) {
    const card = cardOf(m.uid); if (!card) continue;
    if (R.towers.some(t => t.x === m.x && t.y === m.y)) { if (m.smudged) smudge(m.x + .82, m.y + .15, .28); continue; }
    if ((R.traps || []).some(t => t.x === m.x && t.y === m.y)) { if (m.smudged) smudge(m.x + .5, m.y + .5, .4); continue; }   // shown on the trap
    const pair = R.mods.filter(o => o.x === m.x && o.y === m.y), slot = pair.indexOf(m), two = pair.length > 1;
    c.save(); c.translate(m.x + (two ? (slot ? .02 : .42) : 0), m.y + (two ? .22 : 0)); c.scale((two ? .58 : 1) / 24, (two ? .58 : 1) / 24); c.globalAlpha = m.smudged ? .3 : .85; MOD_ICON[card.kind](c); c.restore(); c.globalAlpha = 1;
    if (m.smudged) smudge(m.x + .5, m.y + .5, .42);
  }
  for (const tw of R.towers) {
    const card = cardOf(tw.uid); if (!card) continue;
    c.save(); c.translate(tw.x, tw.y); c.scale(1 / 24, 1 / 24); drawTower(c, tw, card); c.restore();
    if (tw.jamUntil > T && tw.jamKind === 'quake') {   // shaken by the Burrower: cracks under the tower and little stars over it
      c.save(); c.translate(tw.x + .5, tw.y + .5); c.strokeStyle = I; c.lineWidth = .05; c.beginPath();
      for (let i = 0; i < 4; i++) { const a = i * 1.6 + tw.x; c.moveTo(0, .2); c.lineTo(Math.cos(a) * .3, .2 + Math.sin(a) * .15); c.lineTo(Math.cos(a + .4) * .55, .25 + Math.sin(a + .4) * .25); }
      c.stroke();
      for (let i = 0; i < 3; i++) { const a = T * 4 + i * 2.1; flash(c, Math.cos(a) * .35, -.55 + Math.sin(a) * .1, .12); }
      c.restore();
    } else if (tw.jamUntil > T) {   // splattered: an ink splat over the tower that drips and thins as it clears
      const left = (tw.jamUntil - T) / SPLAT_JAM;
      c.save(); c.translate(tw.x, tw.y); c.scale(1 / 24, 1 / 24); c.globalAlpha = .45 + .45 * left;
      inkBody(c, 12, 11, 8.5, 7, tw.x * 3 + tw.y, .22, 3, 5, 0);
      dripsAnim(c, [[6.5, 16, 2.5 + (1 - left) * 3], [12.5, 17, 3.5 + (1 - left) * 4], [17, 15.5, 2 + (1 - left) * 3]], T);
      c.restore(); c.globalAlpha = 1;
    }
    modsAt(tw.x, tw.y).forEach((mod, i) => {   // small modifier icons tucked into the tile's bottom corners, no bubble
      c.save(); c.translate(tw.x + (i ? .62 : -.02), tw.y + .62); c.scale(.4 / 24, .4 / 24); MOD_ICON[mod.kind](c); c.restore();
    });
  }
  for (const pd of BLEEDS) {   // the Bleed's puddles: a dark pool that bubbles while it still has Seeps to give
    const age = T - pd.born, a = pd.left > 0 ? 1 : Math.max(0, 1 - (T - pd.next) / 2), r = Math.min(.55, .2 + age * .8);
    c.globalAlpha = .85 * a; ell(c, pd.x, pd.y, r, r * .6, I);
    if (pd.left > 0) { c.globalAlpha = .9; const b = (T * 2.3 + pd.x) % 1; ell(c, pd.x + .12, pd.y - .05, .07 + b * .08, .05 + b * .05, M); }
  }
  c.globalAlpha = 1;
  // the Twins: a thread between the pair while both live; a shrinking ring over a lone Twin before it revives the other
  for (const e of E) if (e.alive && e.type === 'twin') {
    const o = e.twin;
    if (o && o.alive && e.vi === 0) { c.strokeStyle = I; c.globalAlpha = .55; c.lineWidth = .05; c.setLineDash([.18, .12]); c.beginPath(); c.moveTo(e.p[0], e.p[1] - .3); c.quadraticCurveTo((e.p[0] + o.p[0]) / 2, (e.p[1] + o.p[1]) / 2 + .8, o.p[0], o.p[1] - .3); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; }
    if (e.reviveAt > T) { const f = (e.reviveAt - T) / TWIN_WINDOW; c.strokeStyle = I; c.lineWidth = .09; c.beginPath(); c.arc(e.p[0], e.p[1] - .9 * e.sz, .32, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); c.stroke(); }
  }
  // enemies: big ones drawn first so small ones stay visible on top
  const order = E.slice().sort((a, b) => b.sz - a.sz);
  for (const e of order) {
    const k = e.sz / 24, jit = e.type === 'scrawl' ? .07 : 0;   // the Scrawl twitches as it runs
    if (e.dig) {   // the Burrower underground: a moving mound of torn paper with crumbs kicked up behind it
      const m = .45 * e.sz, wob = Math.sin(T * 9 + e.ph) * .04;
      ell(c, e.p[0], e.p[1] + .1, m, m * .45 + wob, M); c.strokeStyle = I; c.lineWidth = .05; c.beginPath();
      for (let i = -2; i <= 2; i++) { c.moveTo(e.p[0] + i * m * .3, e.p[1] + .05); c.lineTo(e.p[0] + i * m * .3 + .08, e.p[1] - .12 - Math.abs(Math.sin(T * 7 + i)) * .1); }
      c.stroke();
      for (let i = 0; i < 3; i++) { const q = (T * 2 + i / 3 + e.ph) % 1; ell(c, e.p[0] + (i - 1) * .25, e.p[1] - q * .45, .05 * (1 - q), .05 * (1 - q), I); }
      continue;
    }
    if (e.under) c.globalAlpha = .16;   // underground in a tunnel: only a faint shape moving beneath the smudge
    c.save(); c.translate(e.p[0] + Math.sin(T * 31 + e.ph) * jit, e.p[1] + Math.cos(T * 27 + e.ph) * jit);
    if (ET[e.type].boss) {
      // bosses face the way they're crawling: turned left or right, tilted up to about 35 degrees on climbs, eased so corners look smooth
      const a = posAt(e.s, e.r), b = posAt(e.s + .6, e.r), dx = b[0] - a[0], dy = b[1] - a[1];
      if (Math.abs(dx) > .05) e.face = dx > 0 ? 1 : -1;
      const tilt = Math.max(-.6, Math.min(.6, Math.atan2(dy, Math.abs(dx) || .001))) * (e.face || 1);
      e.tilt = (e.tilt || 0) + (tilt - (e.tilt || 0)) * .12;
      c.rotate(e.tilt); c.scale((e.face || 1) * k, k);
    } else c.scale(e.flip ? -k : k, k);
    c.translate(-12, -15); if (e.type === 'splat') drawSplat(c, T + e.ph, e.vi, e.charge || 0); else if (e.type === 'bleed') drawBleed(c, T + e.ph, e.vi, 1 - e.hp / e.max); else ET[e.type].draw(c, T + e.ph, e.vi); c.restore();
    if (e.under) { c.globalAlpha = 1; continue; }
    const top = e.p[1] - .72 * e.sz;
    if (e.hp < e.max && !ET[e.type].boss) {   // health bar: ink fill = health left, pale paper = health lost. The board is mirrored, so the fill is anchored
      const hw = .76 * Math.max(0, e.hp / e.max);   // at world-right to sit on the left on screen and shrink toward the right
      c.fillStyle = I; c.fillRect(e.p[0] - .4, top, .8, .12); c.fillStyle = W; c.fillRect(e.p[0] - .38, top + .02, .76, .08);
      c.fillStyle = I; c.fillRect(e.p[0] + .38 - hw, top + .02, hw, .08);
    }
    if (e.burnT > T) {   // burning: two small flickering flames on top
      for (let i = 0; i < 2; i++) {
        const fx = e.p[0] + (i ? .12 : -.1) * e.sz, fy = e.p[1] - .3 * e.sz, h = (.2 + Math.sin(T * 9 + i * 2) * .06) * e.sz;
        c.fillStyle = W; c.strokeStyle = I; c.lineWidth = .03; c.beginPath(); c.moveTo(fx - .07, fy); c.quadraticCurveTo(fx - .08, fy - h * .5, fx + Math.sin(T * 7 + i) * .03, fy - h); c.quadraticCurveTo(fx + .08, fy - h * .5, fx + .07, fy); c.closePath(); c.fill(); c.stroke();
      }
    }
    const n = Math.min(5, Math.ceil(e.psn.length / 3));
    for (let i = 0; i < n; i++) {
      const q = (T * .9 + i * .21 + e.ph) % 1, bx = e.p[0] + Math.sin(i * 2.3 + e.ph) * .3, by = e.p[1] - .2 - q * .6;
      c.globalAlpha = 1 - q; c.strokeStyle = I; c.lineWidth = .035; c.fillStyle = M;
      c.beginPath(); c.arc(bx, by, .06 + i * .012, 0, 7); c.fill(); c.stroke();
    }
    c.globalAlpha = 1;
  }
  // projectiles
  for (const p of PROJ) {
    if (p.k === 'pellet') {
      c.strokeStyle = M; c.lineWidth = .04; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx * .02, p.y - p.vy * .02); c.stroke();
      ell(c, p.x, p.y, .07, .07, I);
    } else if (p.k !== 'after') {
      const f = Math.min(1, p.t / p.dur), x = p.x0 + (p.x1 - p.x0) * f, y = p.y0 + (p.y1 - p.y0) * f;
      if (p.k === 'glob') {   // the Splat's glob: a wobbling drop on a high arc, its shadow sliding beneath
        const hgt = Math.sin(Math.PI * f), wob = Math.sin(T * 30) * .03;
        c.globalAlpha = .3; ell(c, x, y, .2, .09, D); c.globalAlpha = 1;
        ell(c, x, y - hgt * 2.4, .2 + wob, .17 - wob, I); ell(c, x + .07, y - hgt * 2.4 - .05, .05, .04, M);
        continue;
      }
      if (p.k === 'mortar') {
        const hgt = Math.sin(Math.PI * f);
        c.globalAlpha = .35; ell(c, x, y, .16, .08, D); c.globalAlpha = 1;
        ell(c, x, y - hgt * 1.8, .13 + hgt * .12, .13 + hgt * .12, I); ell(c, x - .04, y - hgt * 1.8 - .04, .04 + hgt * .03, .04 + hgt * .03, M);
      } else { ell(c, x, y, .14, .14, I); ell(c, x - .04, y - .04, .05, .05, M); }
    }
  }
  for (const pt of PATCHES) {   // Napalm: a burning patch, hatched and fading
    c.globalAlpha = .35 * Math.min(1, (pt.until - T) / .5); ell(c, pt.x, pt.y, pt.r, pt.r * .7, I);
    c.globalAlpha *= 1.6; c.strokeStyle = I; c.lineWidth = .05; c.beginPath(); for (let i = -2; i <= 2; i++) { c.moveTo(pt.x + i * pt.r * .35 - .2, pt.y + .3); c.lineTo(pt.x + i * pt.r * .35 + .2, pt.y - .3); } c.stroke();
  }
  c.globalAlpha = 1;
  // stitches: a dashed thread running through every enemy in each stitch, with a small cross on each
  for (const g of STITCHES) {
    const ms = g.members.filter(m => m.alive && !m.under).sort((a, b) => togo(a) - togo(b));
    if (ms.length < 2) continue;
    c.globalAlpha = .75 * Math.min(1, (g.until - T) / .6); c.strokeStyle = I; c.lineWidth = .06; c.setLineDash([.18, .12]);
    c.beginPath(); ms.forEach((m, i) => i ? c.lineTo(m.p[0], m.p[1] - .15) : c.moveTo(m.p[0], m.p[1] - .15)); c.stroke(); c.setLineDash([]);
    c.lineWidth = .07; c.beginPath(); for (const m of ms) { const x = m.p[0], y = m.p[1] - .15; c.moveTo(x - .14, y - .14); c.lineTo(x + .14, y + .14); c.moveTo(x + .14, y - .14); c.lineTo(x - .14, y + .14); } c.stroke();
  }
  c.globalAlpha = 1;
  // effects
  c.lineCap = 'round';
  for (const f of FX) {
    const q = 1 - f.life / f.max; c.globalAlpha = f.life / f.max;
    if (f.k === 'line') { c.strokeStyle = I; c.lineWidth = .06; c.beginPath(); c.moveTo(f.x1, f.y1); c.lineTo(f.x2, f.y2); c.stroke(); }
    else if (f.k === 'blast') { c.strokeStyle = I; c.lineWidth = .1 * (1 - q) + .03; c.beginPath(); c.arc(f.x, f.y, f.r * (.4 + q * .6), 0, 7); c.stroke(); c.globalAlpha *= .25; ell(c, f.x, f.y, f.r * (.5 + q * .3), f.r * (.5 + q * .3), I); }
    else if (f.k === 'crit') { c.strokeStyle = I; c.lineWidth = .06; c.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, r1 = .25 + q * .2, r2 = .45 + q * .35; c.moveTo(f.x + Math.cos(a) * r1, f.y - .3 + Math.sin(a) * r1); c.lineTo(f.x + Math.cos(a) * r2, f.y - .3 + Math.sin(a) * r2); } c.stroke(); }
    else if (f.k === 'stitch') { c.strokeStyle = I; c.lineWidth = .05; c.setLineDash([.22, .14]); c.beginPath(); c.arc(f.x, f.y, f.r * (.3 + q * .7), 0, 7); c.stroke(); c.setLineDash([]); }
    else if (f.k === 'ring') { c.strokeStyle = I; c.lineWidth = .1 * (1 - q) + .03; const s = .6 + q * 1; rrect(c, f.x - s, f.y - s, s * 2, s * 2, .5 * s); c.stroke(); }
  }
  c.globalAlpha = 1;
  for (const f of FLAKES) {
    c.globalAlpha = f.life / f.max;
    if (f.ink) ell(c, f.x, f.y, .06, .06, I);
    else { c.fillStyle = W; c.fillRect(f.x - .08, f.y - .05, .16, .1); c.strokeStyle = M; c.lineWidth = .02; c.strokeRect(f.x - .08, f.y - .05, .16, .1); }
  }
  c.globalAlpha = 1;
  spineStain(c);
}

// ============================================================ placement
function canPlace(x, y) {
  if (x < 0 || y < 0 || x >= COLS - 1 || y >= ROWS) return false;
  const k = x + ',' + y;
  return !(map.tiles.has(k) || map.blocked.has(k));
}
// '' when the card can go on this tile, otherwise the reason it can't
function placeCheck(card, x, y) {
  if (card.fam === 'trap') {   // traps go on the path itself, one per tile (not the stub into the spine)
    if (!map.tiles.has(x + ',' + y) || x >= COLS - 1) return 'Traps go on the path';
    return R.traps.some(t => t.x === x && t.y === y) ? 'One trap per tile' : '';
  }
  if (card.fam === 'mod') {
    const onPath = map.tiles.has(x + ',' + y) && x < COLS - 1;   // on the path: sets a trap's effect
    if (!onPath && !canPlace(x, y)) return "Can't build there";
    const here = R.mods.filter(m => m.x === x && m.y === y);
    if (here.length >= MOD_MAX) return `Up to ${MOD_MAX} modifiers per tile`;
    return '';
  }
  if (!canPlace(x, y)) return "Can't build there";
  const tower = R.towers.find(t => t.x === x && t.y === y);
  if (tower) {
    // merging only works between identical towers: same stage of the tree
    const tc = cardOf(tower.uid);
    if (tc.branch !== card.branch) return `Only a ${TREE[tc.branch].name} card can merge into this ${TREE[tc.branch].name}`;
    if (tower.rank >= 3) return 'That tower is already rank 3';
  }
  return '';
}
function tileFromEvent(ev) { const r = $('ent').getBoundingClientRect(); return { x: TW - 1 - Math.floor((ev.clientX - r.left) / r.width * TW), y: Math.floor((ev.clientY - r.top) / r.height * ROWS) }; }
function tileFromPoint(cx, cy) { const r = $('ent').getBoundingClientRect(); if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null; return { x: Math.max(0, Math.min(TW - 1, TW - 1 - Math.floor((cx - r.left) / r.width * TW))), y: Math.max(0, Math.min(ROWS - 1, Math.floor((cy - r.top) / r.height * ROWS))) }; }

// ---------------------------------------------------------- touch placement: drag or tap to preview, then confirm
// On a touch screen a card is never placed by a single tap. It goes to a pending tile with a preview and ✓ / ✕ buttons;
// the pending tile can be dragged around the page before confirming. A mouse still places with one click.
const COARSE = matchMedia('(pointer: coarse)').matches;
const LIFT = 46;   // a dragged piece sits this many screen pixels above the finger, so the finger doesn't hide it
let cardDrag = null, boardDrag = null, eatClick = false, ghostArt = null;
function setPend(t) {
  if (!t) return;
  pend = { x: t.x, y: t.y };
  const card = cardOf(R.hand[sel]), why = card ? placeCheck(card, t.x, t.y) : 'No card';
  const box = $('pendUi'), tw = 800 / TW, th = 548 / ROWS, lx = (TW - 1 - t.x + .5) * tw, ty = 52 + t.y * th;
  box.style.display = 'flex';
  // keep the buttons on the visible part of the board, zoomed or not (the buttons keep their size as the board scales)
  const Z = zoom.s, v0 = -zoom.x / Z, v1 = (800 - zoom.x) / Z, onScreenY = zoom.y + (ty - 52) * Z;
  box.style.left = Math.max(v0 + 70 / Z, Math.min(v1 - 70 / Z, lx)) + 'px';
  box.style.top = (onScreenY < 70 ? ty + th + 8 / Z : ty - 62 / Z) + 'px';
  $('pendOk').disabled = !!why;
  hint(why || null);
}
function clearPend() { pend = null; const b = $('pendUi'); if (b) b.style.display = 'none'; }
function confirmPend() {
  if (!pend || sel === null) return;
  const { x, y } = pend; clearPend(); mapAct(x, y);
}
function cancelPend() { clearPend(); sel = null; hint(null); renderCards(); }
// ---------------------------------------------------------- pinch to zoom the board (touch screens)
// Two fingers zoom (1x to 3x) and pan; with the board zoomed in, one finger drags it around when no card is being
// placed. Everything on the board (map, enemies, ink hole, the placement buttons) sits in #board, which is scaled.
const ZOOM_MAX = 3;
const zoom = { s: 1, x: 0, y: 0 };
let touches = new Map(), pinch = null, pan = null;
function setZoom(s, x, y) {
  s = Math.max(1, Math.min(ZOOM_MAX, s));
  zoom.s = s; zoom.x = Math.min(0, Math.max(800 * (1 - s), x)); zoom.y = Math.min(0, Math.max(548 * (1 - s), y));
  const b = $('board'); b.style.setProperty('--zs', s); b.style.transform = s > 1 ? `translate(${zoom.x}px, ${zoom.y}px) scale(${s})` : '';
  $('zoomOut').style.display = s > 1.02 ? 'block' : 'none';
}
// a point on screen in board units (frame pixels, 0,0 at the board's top-left corner)
function boardPt(cx, cy) { const r = $('frame').getBoundingClientRect(), k = r.width / $('frame').offsetWidth; return { x: (cx - r.left) / k, y: (cy - r.top) / k - 52 }; }
function zoomTouch() {
  const b = $('board');
  b.addEventListener('pointerdown', ev => {
    if (ev.pointerType !== 'touch') return;
    touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (touches.size === 2) {   // second finger: the gesture becomes a pinch; whatever the first finger started is dropped
      boardDrag = null; pan = null; eatClick = true;
      const [a, c] = [...touches.values()], m = boardPt((a.x + c.x) / 2, (a.y + c.y) / 2);
      pinch = { d: Math.hypot(a.x - c.x, a.y - c.y) || 1, s: zoom.s, cx: (m.x - zoom.x) / zoom.s, cy: (m.y - zoom.y) / zoom.s };
    } else if (touches.size === 1 && zoom.s > 1 && sel === null) pan = { x: ev.clientX, y: ev.clientY, zx: zoom.x, zy: zoom.y, moved: false };
  }, true);
  b.addEventListener('pointermove', ev => {
    if (!touches.has(ev.pointerId)) return;
    touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch && touches.size >= 2) {
      const [a, c] = [...touches.values()], m = boardPt((a.x + c.x) / 2, (a.y + c.y) / 2), s2 = Math.max(1, Math.min(ZOOM_MAX, pinch.s * Math.hypot(a.x - c.x, a.y - c.y) / pinch.d));
      setZoom(s2, m.x - pinch.cx * s2, m.y - pinch.cy * s2);   // keep the spot between the fingers under the fingers
    } else if (pan) {
      const k = $('frame').getBoundingClientRect().width / $('frame').offsetWidth, dx = (ev.clientX - pan.x) / k, dy = (ev.clientY - pan.y) / k;
      if (!pan.moved && Math.hypot(dx, dy) * k > 8) pan.moved = true;
      if (pan.moved) setZoom(zoom.s, pan.zx + dx, pan.zy + dy);
    }
  }, true);
  const end = ev => {
    if (!touches.delete(ev.pointerId)) return;
    if (pan && pan.moved) eatClick = true;   // a drag of the map is not a tap on a tower
    if (touches.size < 2) pinch = null;
    if (!touches.size) pan = null;
  };
  b.addEventListener('pointerup', end, true); b.addEventListener('pointercancel', end, true);
  $('zoomOut').onclick = ev => { ev.stopPropagation(); setZoom(1, 0, 0); };
}
function boardTouch() {
  const ent = $('ent');
  zoomTouch();
  ent.addEventListener('pointerdown', ev => {
    eatClick = false;
    if (touches.size > 1) return;
    if (!COARSE || sel === null || !canPlay()) return;
    boardDrag = { x: ev.clientX, y: ev.clientY, moved: false };
    try { ent.setPointerCapture(ev.pointerId); } catch (e) {}
  });
  ent.addEventListener('pointermove', ev => {
    if (!boardDrag || pinch) return;
    if (!boardDrag.moved && Math.hypot(ev.clientX - boardDrag.x, ev.clientY - boardDrag.y) > 8) boardDrag.moved = true;
    if (boardDrag.moved) setPend(tileFromPoint(ev.clientX, ev.clientY - LIFT));
  });
  const up = ev => {
    if (!boardDrag || pinch) return;
    const d = boardDrag; boardDrag = null; eatClick = true;
    if (d.moved) return;
    const t = tileFromPoint(ev.clientX, ev.clientY);
    if (t && pend && t.x === pend.x && t.y === pend.y && !$('pendOk').disabled) confirmPend();   // tapping the preview again places it
    else setPend(t);
  };
  ent.addEventListener('pointerup', up);
  ent.addEventListener('pointercancel', () => { boardDrag = null; });
  $('pendOk').onclick = ev => { ev.stopPropagation(); confirmPend(); };
  $('pendNo').onclick = ev => { ev.stopPropagation(); cancelPend(); };
}
// dragging a card out of the hand: a sideways pull starts the drag (an up/down swipe still scrolls the hand)
// The drag is followed on the whole window, not the card: the hand can be redrawn mid-drag (a wave ends and cards are
// drawn), which replaces the card element, and a drag tied to the old element would never hear the finger lift,
// leaving its picture frozen on screen.
function cardPointer(d, i) {
  d.addEventListener('pointerdown', ev => {
    if (!canPlay() || ev.button > 0 || cardDrag) return;
    const g = cardDrag = { i, uid: R.hand[i], d, x: ev.clientX, y: ev.clientY, on: false, id: ev.pointerId, ghost: null };
    const move = e => { if (e.pointerId === g.id) dragMove(g, e); };
    const end = e => { if (e.pointerId !== g.id) return; window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', end, true); window.removeEventListener('pointercancel', end, true); dragEnd(g, e); };
    window.addEventListener('pointermove', move, { capture: true, passive: false });
    window.addEventListener('pointerup', end, true); window.addEventListener('pointercancel', end, true);
  });
}
function dragMove(g, ev) {
  if (cardDrag !== g) return;
  const dx = ev.clientX - g.x, dy = ev.clientY - g.y;
  if (!g.on) {
    if (Math.hypot(dx, dy) < 10) return;
    if (ev.pointerType === 'touch' && Math.abs(dy) > Math.abs(dx) * 1.2 && !g.d.closest('#drawer')) { cardDrag = null; return; }   // a scroll, not a drag
    const at = R.hand.indexOf(g.uid); if (at < 0) { cardDrag = null; return; }
    g.on = true; sel = at; clearPend(); toggleDrawer(false); closeTowerMenu();
    const gh = g.ghost = document.createElement('canvas'); gh.id = 'dragGhost'; gh.width = gh.height = 96;
    const src = g.d.querySelector('canvas'); if (src) gh.getContext('2d').drawImage(src, 0, 0, 96, 96);
    document.body.appendChild(gh); g.d.classList.add('lift');
  }
  ev.preventDefault();
  g.ghost.style.left = ev.clientX + 'px'; g.ghost.style.top = (ev.clientY - LIFT) + 'px';
  const t = tileFromPoint(ev.clientX, ev.clientY - LIFT), card = cardOf(R.hand[sel]);
  g.ghost.classList.toggle('over', !!t);
  if (t && card) { pend = t; hint(placeCheck(card, t.x, t.y) || null); } else { pend = null; hint(card ? selHint() : null); }
}
function dragEnd(g, ev) {
  if (cardDrag === g) cardDrag = null;
  if (!g.on) return;   // a plain tap: the click handler selects the card
  if (g.ghost) g.ghost.remove();
  g.d.classList.remove('lift'); g.d._dragged = true;
  sel = R.hand.indexOf(g.uid);   // the hand may have changed under the finger
  const t = ev.type === 'pointerup' && sel >= 0 && canPlay() ? tileFromPoint(ev.clientX, ev.clientY - LIFT) : null;
  if (!t) { pend = null; sel = null; hint(null); renderCards(); return; }   // dropped off the page, or the card is gone: cancelled
  if (COARSE) setPend(t);
  else { pend = null; mapAct(t.x, t.y); }
}
// last line of defence: a drag picture with no drag behind it is removed on the next frame
function sweepGhosts() { if (!cardDrag || !cardDrag.on) document.querySelectorAll('#dragGhost').forEach(n => n.remove()); }

function onMapClick(ev) {
  if (eatClick || pan) { eatClick = false; return; }
  const { x, y } = tileFromEvent(ev);
  if (COARSE && sel !== null && canPlay()) { setPend({ x, y }); return; }
  mapAct(x, y);
}
function mapAct(x, y) {
  const there = R.towers.find(t => t.x === x && t.y === y);
  if (sel === null) {
    const mod = modAt(x, y);
    if (there) openTowerMenu(there);
    else { closeTowerMenu(); if (mod) hint(`${MOD_NAMES[mod.kind]}: a tower built here gets it`, 1800); }
    return;
  }
  if (!canPlay()) { sel = null; hint(null); return; }
  const id = R.hand[sel], card = cardOf(id), why = placeCheck(card, x, y);
  if (why) { hint(why, 1600); return; }
  if (card.fam === 'trap') {
    R.traps.push({ uid: id, x, y }); R.hand.splice(sel, 1); sel = null;
    const k = trapMod({ x, y }); hint(k ? `Trap set · ${TRAP_EFFECT[k].split(':')[0]}` : 'Trap set.', 1600); ui(); save(); return;
  }
  if (card.fam === 'mod') {
    R.mods.push({ uid: id, x, y });
    R.hand.splice(sel, 1); sel = null;
    const pairNote = '';
    if (map.tiles.has(x + ',' + y)) { const tp = R.traps.find(t => t.x === x && t.y === y); hint((tp ? `Trap adds: ${TRAP_EFFECT[card.kind].split(':')[0]}.` : `${MOD_NAMES[card.kind]} placed on the path. A trap set here gets its effect.`) + pairNote, 2200); ui(); save(); return; }
    if (pairNote) { hint(`${MOD_NAMES[card.kind]} added.${pairNote}`, 2200); ui(); save(); return; }
    hint(there ? `${MOD_NAMES[card.kind]} added under the tower` : `${MOD_NAMES[card.kind]} placed. A tower built here gets it.`, 1600); ui(); save(); return;
  }
  if (there) {
    there.rank++; R.merged.push(id); R.hand.splice(sel, 1); sel = null;
    hint(`Merged: rank ${there.rank} of 3`, 1500); ui(); save(); return;
  }
  R.towers.push({ uid: id, x, y, rank: 0, target: card.branch === 'quill' ? 'strong' : 'first', a: 0, cd: 0, flash: 0, side: 0, rec: 0, pulse: 9 });   // Quills hunt the toughest enemy by default
  R.hand.splice(sel, 1); sel = null; hint(null); ui(); save();
}

// ============================================================ tower menu
function openTowerMenu(tw) {
  menuTower = tw;
  const card = cardOf(tw.uid), mod = modAt(tw.x, tw.y), st = towerStats(tw);
  const rangeTxt = st.stitch ? `Stitches enemies within ${st.range} tiles` : st.shock ? 'Hits the 8 tiles around it' : st.slow ? `Slows ${Math.round(st.slow * 100)}% within ${st.range} tiles` : st.min ? `Range ${st.min}–${st.range} tiles` : `Range ${st.range} tiles`;
  const ml = modsAt(tw.x, tw.y);
  const spl = spLabel(card);
  $('tpInfo').innerHTML = `<b>${cardName(card)}</b><br>Level ${card.lvl} · rank ${tw.rank} of 3${spl ? '<br>' + spl : ''}${ml.length ? '<br>On ' + ml.map(m => MOD_NAMES[m.kind]).join(' + ') : ''}<br>${rangeTxt}`;
  const btns = $('tpBtns'); btns.innerHTML = '';
  const aims = !st.shock && !st.slow && !st.stitch;
  $('tpop').querySelector('.tph').style.display = aims ? 'block' : 'none';
  if (aims) Object.entries(TARGETS).forEach(([key, t]) => {
    const b = document.createElement('button');
    b.className = 'tb' + ((tw.target || 'first') === key ? ' on' : '');
    b.innerHTML = `${t.name} <small>· ${t.tip}</small>`;
    b.onclick = ev => { ev.stopPropagation(); tw.target = key; save(); openTowerMenu(tw); };
    btns.appendChild(b);
  });
  const pop = $('tpop'); pop.style.display = 'block';
  const Z = zoom.s, left = zoom.x + sx(tw.x + 1) * UNIT * Z, px = left + UNIT * Z + 8, py = 52 + zoom.y + tw.y * UNIT * Z, pw = pop.offsetWidth, ph = pop.offsetHeight;   // where the tower is on screen, zoom included
  pop.style.left = (px + pw > 760 ? left - pw - 8 : px) + 'px';
  pop.style.top = Math.max(58, Math.min(600 - ph - 6, py - 20)) + 'px';
}
function closeTowerMenu() { menuTower = null; const p = $('tpop'); if (p) p.style.display = 'none'; }

// ============================================================ UI
let hintTimer = null;
function hint(s, ms) {
  const h = $('hint'); clearTimeout(hintTimer);
  if (!s) { h.style.display = 'none'; return; }
  h.textContent = s; h.style.display = 'block';
  if (ms) hintTimer = setTimeout(() => { if (sel !== null && R.hand[sel]) hint(selHint()); else h.style.display = 'none'; }, ms);
}
const selHint = () => {
  const card = cardOf(R.hand[sel]);
  if (COARSE) return `${card.fam === 'mod' ? MOD_NAMES[card.kind] : cardName(card)}: tap or drag to a tile, then ✓ to place`;
  if (card.fam === 'trap') return 'Place Trap: tap a path tile · Esc cancels';
  return card.fam === 'mod' ? `Place ${MOD_NAMES[card.kind]}: tap a tower or open tile, or a trap on the path · Esc cancels`
    : `Place ${cardName(card)}: tap an open tile, or another ${cardName(card)} to merge · Esc cancels`;
};
function art(cv, card) {
  const s = 56; cv.width = s * DPR; cv.height = s * DPR;
  const c = cv.getContext('2d'); c.setTransform(s * DPR / 28, 0, 0, s * DPR / 28, 2 * s * DPR / 28, 2 * s * DPR / 28);
  if (card.fam === 'mod') MOD_ICON[card.kind](c);
  else if (card.fam === 'trap') drawTrap(c, 1);
  else drawTowerKey(c, card.branch, -.6, false, 0, 0, 9, 0, .4);
}
// Auto-play: with it on, the next wave starts by itself a few seconds after one is cleared (never the first wave of a
// page, so there's always time to build after the shop). The countdown waits while a menu is open or a card is being placed.
const AUTO_DELAY = 4, AUTO_BOSS = 8;
function autoStep(dt) {
  if (!S.auto || R.phase !== 'build' || !R.autoAt) { $('gate').classList.remove('auto'); return; }
  const busy = ['index', 'settings', 'shop', 'result'].some(id => $(id).style.display === 'block') || pend || cardDrag || boardDrag;
  if (busy) R.autoAt += dt;
  const left = R.autoAt - T;
  $('gate').classList.add('auto'); $('gateCount').textContent = Math.max(1, Math.ceil(left));
  if (left <= 0) startWave();
}
function setAuto(on) {
  S.auto = on; save();
  if (R && R.phase === 'build' && R.wave > 1) R.autoAt = on ? T + AUTO_DELAY : 0;
  autoLabel(); hint(on ? 'Auto-play on: each wave starts by itself a few seconds after the last one ends' : 'Auto-play off: tap the ink hole to start each wave', 2400);
}
function autoLabel() { const b = $('autoBtn'); if (!b) return; b.classList.toggle('on', !!S.auto); b.innerHTML = S.auto ? 'Auto &#9654;&#9654;' : 'Auto off'; b.title = S.auto ? 'Auto-play is on: tap to turn it off' : 'Start each wave automatically'; }
// the black ink hole where enemies come out is also the start button for each wave
function placeGate() {
  const g = $('gate'), on = !!(R && map && R.phase === 'build');
  g.style.display = on ? 'block' : 'none';
  if (!on) return;
  g.style.top = (52 + map.pts[0][1] * UNIT) + 'px'; g.style.left = (sx(map.pts[0][0]) * UNIT - 31) + 'px';
  $('gateTag').textContent = `${Math.min(R.wave, WAVES)}/${WAVES}`; g.classList.toggle('boss', isBossWave()); $('gateTag').dataset.boss = isBossWave() ? ET[bossType()].name.replace('The ', '') : '';
}
function ui() {
  if (!R) return;
  if (document.documentElement.dataset.mode === 'play') renderCards();   // phone layout: the hand is always on screen
  $('chap').textContent = `Chapter ${ROMAN[R.ch]} · Page ${Math.min(R.page, CH_PAGES)} / ${CH_PAGES}`;
  const w = Math.min(R.wave, WAVES);
  $('wv').textContent = R.phase === 'wave' ? `Wave ${w} / ${WAVES} · enemies on the page` : R.phase === 'build' ? `Wave ${w} / ${WAVES} · place your cards`
    : R.phase === 'done' ? 'Chapter cleared' : R.phase === 'lost' ? 'The spine was stained' : `Page ${R.page} cleared`;
  $('gold').textContent = R.gold; $('ink').textContent = Math.floor(S.ink);
  placeGate();
  $('badge').textContent = R.hand.length;
  if ($('drawer').classList.contains('open')) renderCards();
}
function renderCards() {
  const el = $('cards'), rb = $('redrawBtn');
  rb.style.display = lvlOf('redraw') > 0 ? 'block' : 'none';
  rb.disabled = R.redrawUsed || R.phase !== 'build' || !R.hand.length;
  rb.textContent = R.redrawUsed ? 'Redraw used this page' : 'Redraw hand (once per page)';
  const left = pool().length, deckLine = left ? `${left} card${left === 1 ? '' : 's'} left to draw` : 'Deck empty: add cards between pages';
  if (!R.hand.length) { el.innerHTML = `<div class="cd" style="color:#4a423a">No cards in hand. You draw 2 each time a wave is cleared.<br>${deckLine}</div>`; return; }
  el.innerHTML = `<div class="cd" style="color:#4a423a;margin-bottom:8px">Hand ${R.hand.length} of ${HAND_MAX} · ${deckLine}</div>`;
  R.hand.forEach((id, i) => {
    const card = cardOf(id), d = document.createElement('div');
    d.className = 'card' + (canPlay() ? '' : ' off');
    const type = card.fam === 'mod' ? 'Modifier · one use per page' : card.fam === 'trap' ? 'Trap · goes on the path' : `Tower · level ${card.lvl}`;
    const short = card.fam === 'mod' ? 'Modifier' : card.fam === 'trap' ? 'On the path' : `Level ${card.lvl}`;   // the phone's narrow hand panel
    d.innerHTML = `<canvas></canvas><div class="cbody"><div class="ct">${type}</div><div class="cn">${cardName(card)}</div><div class="cs">${short}</div><div class="cd">${cardDesc(card)}</div></div>`;
    art(d.querySelector('canvas'), card);
    d.onclick = () => { if (d._dragged) { d._dragged = false; return; } if (!canPlay()) return; sel = i; clearPend(); toggleDrawer(false); hint(selHint()); renderCards(); };
    if (sel === i) d.classList.add('chosen');
    cardPointer(d, i);
    el.appendChild(d);
  });
}
function toggleDrawer(o) {
  const d = $('drawer'); o = o === undefined ? !d.classList.contains('open') : o;
  d.classList.toggle('open', o); $('chev').innerHTML = o ? '&#8249;' : '&#8250;';
  if (o) { closeTowerMenu(); renderCards(); }
}
function hideOverlays() { ['shop', 'result', 'index', 'cover', 'settings'].forEach(id => { $(id).style.display = 'none'; }); }

// ============================================================ end of a run: chapter results and chapter select
const fmtMult = ch => { const m = inkMult(ch); return m < 10 ? (Math.round(m * 10) / 10).toString() : Math.round(m).toString(); };
const fmtTime = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const SRC_NAMES = { poison: 'Poison tiles', trap: 'Poison traps', spike: 'Trap spikes', traphit: 'Traps' };
// highest chapter you can pick: Chapter 1, plus one past every chapter beaten in order
function maxChapter() { let m = 1; while (m < CHAPTERS && S.chap[m] && S.chap[m].clears) m++; return m; }
function showResult() {
  const r = R.result || { won: R.phase === 'done' }, st = R.st || newStats(), ch = R.ch;
  $('rsTitle').textContent = r.won ? `Chapter ${ROMAN[ch]} cleared` : 'The ink reached the spine';
  $('rsSub').textContent = r.won ? `All ${CH_PAGES} pages purified.` : `Chapter ${ROMAN[ch]} · the spine gave way on page ${R.page} of ${CH_PAGES}, wave ${Math.min(R.wave, WAVES)}.`;
  const kills = Object.values(st.kills).reduce((a, b) => a + b, 0);
  const rew = [`<div class="rsbig"><b class="drop"></b>${Math.floor(st.ink)} ink drops earned</div>`,
    `<div class="note">Includes the Chapter ${ROMAN[ch]} multiplier (×${fmtMult(ch)})${r.first ? ` and the first-clear bonus (+${Math.floor(r.bonusInk)})` : ''}. Ink drops are kept${r.won ? '' : ' after a loss too'}; gold is not.</div>`];
  if (r.unlocked) rew.push(`<div class="rsnew">Chapter ${ROMAN[r.unlocked]} unlocked · ink drops ×${fmtMult(r.unlocked)}</div>`);
  if (r.bestStain) rew.push('<div class="rsnew">New record: lowest spine stain</div>');
  if (r.fastest) rew.push('<div class="rsnew">New record: fastest clear</div>');
  if (r.farBest && R.page > 1) rew.push(`<div class="rsnew">Furthest yet in this chapter: page ${R.page}</div>`);
  $('rsRew').innerHTML = rew.join('');
  const rows = [['Pages cleared', `${r.won ? CH_PAGES : R.page - 1} of ${CH_PAGES}`], ['Waves cleared', st.waves], ['Enemies purified', kills],
    ['Enemies that reached the spine', st.leaks], ['Spine stain at the end', pct(R.stain)], ['Worst spine stain', pct(Math.max(st.peak, R.stain))],
    ['Gold earned', st.gold], ['Time in waves', fmtTime(st.t)]];
  $('rsSum').innerHTML = rows.map(([k, v]) => `<div class="rsrow"><span>${k}</span><span class="rsd"></span><b>${v}</b></div>`).join('');
  // right page: kills by enemy type, then damage by tower stage
  const kl = $('rsKills'); kl.innerHTML = '';
  const types = Object.keys(ET).filter(k => st.kills[k]);
  if (!types.length) kl.innerHTML = '<div class="note">No enemies purified.</div>';
  types.forEach(k => {
    const d = document.createElement('div'); d.className = 'rsk';
    d.innerHTML = `<canvas></canvas><div><div class="ixn">${st.kills[k]}</div><div class="ixd">${ET[k].name}</div></div>`;
    codexArt(d.querySelector('canvas'), c => { c.translate(0, -2); ET[k].draw(c, 1.3, 0); }, false);
    kl.appendChild(d);
  });
  const dm = Object.entries(st.dmg).filter(([, v]) => v > .5).sort((a, b) => b[1] - a[1]), total = dm.reduce((a, [, v]) => a + v, 0);
  $('rsDmg').innerHTML = dm.length ? dm.map(([k, v]) => `<div class="rsbar"><div class="rsbl"><span>${SRC_NAMES[k] || (k === 'burn' ? 'Burning Ink (fire)' : TREE[k] ? TREE[k].name : k)}</span><b>${Math.round(v).toLocaleString()} · ${Math.round(v / total * 100)}%</b></div><div class="rsbt"><i style="width:${(v / dm[0][1] * 100).toFixed(1)}%"></i></div></div>`).join('')
    : '<div class="note">No damage dealt.</div>';
  $('result').style.display = 'block';
}
// closing the results ends the run for good and returns to the Index, where ink can be spent
function afterResult() {
  if ($('cover').style.display === 'block') { $('result').style.display = 'none'; return; }   // stats opened from the cover after a loss
  const msg = `Chapter ${ROMAN[R.ch]} cleared. +${Math.floor(R.st.ink)} ink drops kept.`;
  shutChapter(msg);
}
// leave a run part-way (from Settings): nothing is earned beyond the ink already collected
function leaveRun() { closeSettings(); shutChapter(`Left Chapter ${ROMAN[R.ch]} on page ${R.page}. +${Math.floor(R.st.ink)} ink drops kept.`); }
// ending a chapter (win or leave): pages riffle back over the board, then the Index turns back into place.
// A loss is different: the ink floods the page and the cover shuts (see inkFlood/closeBook).
let coverMsg = '', hubMsg = '';
function shutChapter(msg) {
  if (anim) return; anim = true;
  ['result', 'settings', 'shop'].forEach(id => { $(id).style.display = 'none'; });
  sel = null; hint(null); toggleDrawer(false); closeTowerMenu();
  const ch = R.ch, rf = $('riffle'), n = Math.min(6, 2 + ch);
  R = null; save(); hubMsg = msg;
  rf.innerHTML = ''; rf.style.display = 'block';
  let last = null;
  for (let i = 0; i < n; i++) {
    const l = document.createElement('div'); l.className = 'leaf'; l.style.zIndex = i + 1; l.style.transform = 'rotateY(-92deg)'; rf.appendChild(l);
    last = l.animate([{ transform: 'rotateY(-92deg)' }, { transform: 'rotateY(0deg)' }], { duration: 420, delay: i * 130, easing: 'cubic-bezier(.2,.4,.55,1)', fill: 'forwards' });
  }
  last.onfinish = () => {
    openHub();
    const ix = $('index'), book = ix.querySelector('.ixb');
    ix.animate([{ backgroundColor: 'rgba(43,36,29,0)' }, { backgroundColor: '#2b241d' }], { duration: 450 });
    book.animate([{ transform: 'rotateY(-92deg)' }, { transform: 'rotateY(0deg)' }], { duration: 600, easing: 'cubic-bezier(.2,.4,.55,1)' }).onfinish = () => {
      rf.style.display = 'none'; rf.innerHTML = ''; anim = false;
    };
  };
}
function chapterRows(list) {
  const top = maxChapter(); list.innerHTML = '';
  for (let ch = 1; ch <= CHAPTERS; ch++) {
    const rec = S.chap[ch] || {}, open = ch <= top, d = document.createElement('div');
    d.className = 'chrow' + (open ? '' : ' locked');
    let info;
    if (!open) info = `Clear Chapter ${ROMAN[ch - 1]} to unlock`;
    else if (rec.clears) info = `Cleared ${rec.clears === 1 ? 'once' : rec.clears + ' times'} · lowest stain ${pct(rec.best || 0)} · fastest ${fmtTime(rec.fast || 0)}`;
    else info = `${rec.far ? `Furthest: page ${rec.far} of ${CH_PAGES}` : 'Not yet attempted'} · first clear pays +${Math.round(FIRST_CLEAR * inkMult(ch))} ink`;
    const tw = TWISTS[ch];
    d.innerHTML = `<div class="chn">${rec.clears ? '<span class="stamp">Cleared</span>' : ''}Chapter ${ROMAN[ch]}</div><div class="chm"><b class="drop"></b>×${fmtMult(ch)}</div><div class="ixd chi">${info}</div>`
      + (tw && open ? `<div class="ixd chi chtw"><b>${tw.name}:</b> ${tw.desc}</div>` : '');
    if (open) { const b = document.createElement('button'); b.className = 'ixbuy'; b.textContent = 'Play'; b.onclick = () => playChapter(ch); d.appendChild(b); }
    list.appendChild(d);
  }
}
// picking a chapter: the Index page turns away to the left, then a few blank leaves riffle past
// until the book falls open at the chapter's first page (deeper chapters flip a few more leaves)
function playChapter(ch) {
  if (anim) return;
  hubMsg = '';
  newRun(ch); anim = true;
  const ix = $('index'), book = ix.querySelector('.ixb'), rf = $('riffle');
  ix.style.display = 'block'; $('ixClose').style.display = 'none';
  const n = Math.min(6, 2 + ch);
  rf.innerHTML = ''; rf.style.display = 'block';
  for (let i = 0; i < n; i++) { const l = document.createElement('div'); l.className = 'leaf'; l.style.zIndex = n - i; rf.appendChild(l); }
  const flip = (el, delay, dur) => el.animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-92deg)' }],
    { duration: dur, delay, easing: 'cubic-bezier(.45,0,.8,.6)', fill: 'forwards' });
  ix.animate([{ backgroundColor: '#2b241d' }, { backgroundColor: 'rgba(43,36,29,0)' }], { duration: 450, fill: 'forwards' });
  flip(book, 0, 650);
  let last = null;
  [...rf.children].forEach((l, i) => { last = flip(l, 420 + i * 130, 420); });
  last.onfinish = () => {
    ix.getAnimations().forEach(a => a.cancel()); book.getAnimations().forEach(a => a.cancel());
    ix.style.display = 'none'; ix.classList.remove('hub'); rf.style.display = 'none'; rf.innerHTML = ''; anim = false;
  };
}
// the main menu between runs: the Index, opened at its Chapters page
function openHub() {
  hubMode = true; sel = null; hint(null); toggleDrawer(false); closeTowerMenu();
  ['shop', 'result', 'settings'].forEach(id => { $(id).style.display = 'none'; });
  ixPart = 'ch'; $('index').classList.add('hub'); $('index').style.display = 'block'; renderIndex();
}
// launching the game outside a run shows the closed book; opening it reveals the Index underneath
function openCover() {
  openHub();
  const c = $('cover'); c.style.display = 'block';
  const cv = $('coverBook'); cv.getAnimations().forEach(a => a.cancel());
  coverArt(); coverNote();
}
function coverNote() {
  const lost = R && R.phase === 'lost';
  if (lost) coverMsg = `The ink took Chapter ${ROMAN[R.ch]} on page ${R.page}. +${Math.floor(R.st.ink)} ink drops kept.`;
  $('cvNote').style.display = coverMsg ? 'block' : 'none';
  $('cvNoteTxt').textContent = coverMsg;
  $('cvStats').style.display = lost ? '' : 'none';   // the stats link only exists for a lost run; a win already showed them
}
function openBook() {
  if (anim) return; anim = true; coverMsg = '';
  if (R && R.phase === 'lost') { R = null; save(); renderIndex(); }   // the lost run is over once the book is opened
  $('coverBook').animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-100deg)', opacity: 1, offset: .85 }, { transform: 'rotateY(-110deg)', opacity: 0 }],
    { duration: 900, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'forwards' }).onfinish = () => { $('cover').style.display = 'none'; anim = false; };
}
// the cover: a dark book with an ink drop seal and a thin border
function coverArt() {
  const cv = $('coverArt'), s = 150; cv.width = s * DPR; cv.height = s * DPR;
  const c = cv.getContext('2d'); c.setTransform(DPR, 0, 0, DPR, 0, 0); c.clearRect(0, 0, s, s);
  c.strokeStyle = W; c.lineWidth = 2;
  c.beginPath(); c.arc(75, 75, 64, 0, 7); c.stroke();
  c.lineWidth = 1; c.beginPath(); c.arc(75, 75, 58, 0, 7); c.stroke();
  for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; c.beginPath(); c.moveTo(75 + Math.cos(a) * 58, 75 + Math.sin(a) * 58); c.lineTo(75 + Math.cos(a) * 64, 75 + Math.sin(a) * 64); c.stroke(); }
  c.fillStyle = W; c.beginPath(); c.moveTo(75, 30); c.bezierCurveTo(88, 52, 104, 70, 104, 88); c.bezierCurveTo(104, 106, 91, 118, 75, 118); c.bezierCurveTo(59, 118, 46, 106, 46, 88); c.bezierCurveTo(46, 70, 62, 52, 75, 30); c.fill();
  c.fillStyle = I; c.beginPath(); c.ellipse(64, 92, 6, 10, -.4, 0, 7); c.fill();
}

// ============================================================ between pages (shop)
function openShop() { closeTowerMenu(); $('shop').style.display = 'block'; renderShop(); }
function renderShop() {
  $('sgold').textContent = R.gold;
  const deck = $('deck'); deck.innerHTML = '';
  R.deck.forEach(card => {
    const row = document.createElement('div'); row.className = 'drow';
    const sub = card.fam === 'mod' ? 'modifier' : card.fam === 'trap' ? 'trap' : `level ${card.lvl}${spLabel(card) ? ' · ' + spLabel(card) : ''}`;
    row.innerHTML = `<canvas></canvas><div style="flex:1"><div class="dn">${cardName(card)} <span style="font-size:12px;color:#4a423a">${sub}</span></div><div class="ds">${cardDesc(card)}</div><div class="btns"></div></div>`;
    art(row.querySelector('canvas'), card);
    const btns = row.querySelector('.btns');
    upgrades(card).forEach(u => {
      const b = document.createElement('button'); b.className = 'ub';
      b.textContent = u.soon ? u.label : `${u.label} · ${u.cost} gold`; b.disabled = u.soon || R.gold < u.cost;
      b.onclick = () => { if (u.soon || R.gold < u.cost) return; R.gold -= u.cost; u.act(); renderShop(); ui(); save(); };
      btns.appendChild(b);
    });
    if (!R.shopAdd && R.deck.length > 1 && !(isTower(card) && R.deck.filter(isTower).length === 1)) {
      const b = document.createElement('button'); b.className = 'ub rm'; b.textContent = 'Remove card';
      b.onclick = () => { R.deck = R.deck.filter(c => c !== card); R.shopAdd = true; renderShop(); save(); };
      btns.appendChild(b);
    }
    deck.appendChild(row);
  });
  const ar = $('addrm');
  if (R.shopAdd) ar.innerHTML = '<span class="note">Deck change made for this page.</span>';
  else {
    ar.innerHTML = '<div class="note" style="margin-bottom:6px">Once per page: add a card, or remove one from the list.</div>';
    [['Add a Tower', () => newCard()], ['Add a Trap', () => newTrap()], ['Add a Whetstone', () => newMod('whet'), 'whet'], ['Add a Poison', () => newMod('poison'), 'poison'], ['Add a Clockwork', () => newMod('gear'), 'gear'], ['Add a Spyglass', () => newMod('spy'), 'spy']].filter(o => !o[2] || modUnlocked(o[2])).forEach(([label, make]) => {
      const b = document.createElement('button'); b.className = 'ub'; b.textContent = label;
      b.onclick = () => { R.deck.push(make()); R.shopAdd = true; renderShop(); save(); };
      ar.appendChild(b);
    });
  }
}
// turning the page: the finished page lifts from its right edge and flips up and over to the left,
// hinged on its left edge like the book cover, revealing the fresh page underneath
function turnPage() {
  if (anim) return; anim = true;
  $('shop').style.display = 'none'; closeTowerMenu(); hint(null);
  // snapshot the current page (terrain and everything on it) onto the flipping leaf
  const tc = $('turnC'), mc = $('map'), ec = $('ent');
  tc.width = Math.round(COLS * UNIT * DPR); tc.height = Math.round(ROWS * UNIT * DPR);
  const g = tc.getContext('2d');   // the page is everything right of the spine on screen
  g.drawImage(mc, mc.width * 2 / TW, 0, mc.width * COLS / TW, mc.height, 0, 0, tc.width, tc.height);
  g.drawImage(ec, ec.width * 2 / TW, 0, ec.width * COLS / TW, ec.height, 0, 0, tc.width, tc.height);
  const te = $('turnEl'); te.style.display = 'block';
  // the new page goes underneath straight away
  R.seed = Math.floor(Math.random() * 99999); R.page++; R.wave = 1; R.towers = []; R.mods = []; R.traps = []; R.merged = []; R.hand = []; R.phase = 'build'; R.redrawUsed = false;
  R.stain = R.stain * (1 - PAGE_CLEAN); if (R.stain < .005) R.stain = 0;
  setMap(); draw(3, true); ui(); save();
  const dur = 950;
  te.animate([{ transform: 'rotateY(0deg)', easing: 'cubic-bezier(.45,0,.8,.6)' }, { transform: 'rotateY(-92deg)' }], { duration: dur, fill: 'forwards' });
  $('turnSh').animate([{ opacity: 0 }, { opacity: .45 }], { duration: dur, fill: 'forwards' });   // the lifting leaf darkens as it turns away from the light
  $('shade').animate([{ opacity: .35 }, { opacity: 0 }], { duration: dur, fill: 'forwards' }).onfinish = () => {   // the revealed page brightens
    te.getAnimations().forEach(a => a.cancel()); $('turnSh').getAnimations().forEach(a => a.cancel()); $('shade').getAnimations().forEach(a => a.cancel());
    te.style.display = 'none'; anim = false;
    hint(`Page ${R.page} · the spine is ${Math.round(R.stain * 100)}% stained`, 2200);
  };
}

// ============================================================ the Index book
const IX_SECTIONS = [['tower', 'Tower & cards'], ['rifle', 'Rifle line'], ['ink', 'Ink line'], ['cannon', 'Cannon line'], ['mods', 'Traps & modifiers'], ['run', 'Run perks']];
const ENEMY_NOTES = {
  seep: 'The common corruption.', leech: 'Small, fast, and comes in swarms.', mass: 'Slow and tough; splits into 3 Leeches when it dies.',
  knight: '6 armor is subtracted from every hit. Poison and fire ignore it.', scrawl: 'Very fast and fragile. Slow it down.', ooze: 'Heals 6% of its health per second unless it is burning.'
};
let ixPart = 'up', ixSec = 'tower';
function openIndex(part) {
  if (R && R.phase === 'wave') { hint('The Index opens between waves', 1500); return; }
  sel = null; hint(null); toggleDrawer(false); closeTowerMenu();
  if (part) ixPart = part;
  if (ixPart === 'ch' && inRun()) ixPart = 'up';
  $('index').classList.toggle('hub', hubMode); $('index').style.display = 'block'; renderIndex();
}
function closeIndex() { if (hubMode) return; $('index').style.display = 'none'; ui(); if (R && R.phase === 'shop') renderShop(); }
// ============================================================ the upgrade tree (Index · Upgrades)
// Every Index upgrade is a node on one big tree drawn across the book's spread: the towers you own on a line,
// each tower's upgrades branching off it. A node hangs off whatever it needs (its req), so you can see where a branch
// leads before you can buy it. Drag to move around, scroll or use +/- to zoom, tap a node to see it and buy it.
const TREE_STEP = 100, NODE_R = 20;
let TL = null, TN = null, tcam = { x: 0, y: -60, z: .8 }, tsel = null, tdrag = null;
// tree nodes: one per tier of a tiered stat (key 'id#tier'), one per other upgrade (key 'id')
function buildTN() {
  TN = [];
  for (const n of INDEX) {
    if (n.tiers) for (let t = 1; t <= n.tiers; t++) TN.push({ key: n.id + '#' + t, n, t, lo: (t - 1) * TIER, hi: Math.min(t * TIER, n.max) });
    else TN.push({ key: n.id, n, t: 0, lo: 0, hi: n.max });
  }
  TN.byKey = Object.fromEntries(TN.map(x => [x.key, x]));
}
// the tree node that holds level l of an upgrade (for requirements like 't_dmg:10')
const keyFor = (id, l) => IDX[id].tiers ? id + '#' + Math.min(IDX[id].tiers, Math.max(1, Math.ceil(l / TIER))) : id;
function tnParents(x) {
  if (x.t > 1) return [x.n.id + '#' + (x.t - 1)];
  const out = [];
  for (const r of x.n.req) {
    if (r[0] === '@') { const k = r.slice(1), u = STAGE_UNLOCK[k] || MOD_UNLOCK[k]; if (u) out.push(keyFor(u[0], u[1])); }
    else { const [id, l] = r.split(':'); if (IDX[id]) out.push(keyFor(id, l ? +l : 1)); }
  }
  return out;
}
// Tier III and up also hangs on a partner stat's tier below it: drawn as a thinner cross-link
function tnPartner(x) {
  const pid = TIER_PARTNER[x.n.id];
  if (x.t < 3 || !pid || !IDX[pid]) return null;
  return keyFor(pid, Math.min(IDX[pid].max, (x.t - 1) * TIER));
}
function tnState(x) {
  const L = lvlOf(x.n.id);
  if (L >= x.hi) return 'max';
  if (L > x.lo) return 'own';
  if (L === x.lo && x.n.req.every(reqOk) && (!x.n.tiers || tierOk(x.n))) return 'open';
  return 'locked';
}
// Line layout (like Infinitode): the towers you own sit left to right on one inked line, newest on the right. Each
// tower's own upgrades branch away from the line, alternating up and down from one tower to the next so neighbours
// can share the width. Unlocking a tower adds its tab at the right end of the line. Run perks sit at the far left.
const COL_ORDER = ['tower', 'trap', 'rifle', 'cannon', 'inkwell', 'shotgun', 'mg', 'quill', 'deep', 'burn', 'stitch', 'mortar', 'shock'];
const COL_NAME = { perks: 'Run perks', tower: 'Tower', trap: 'Trap' };
const COL_X = 92, COL_Y = 84, COL_GAP = 40;   // spacing: between siblings, between depths, extra room between columns on one side
// the column (tower tab on the line) that an upgrade belongs to
function colOf(n) {
  if (n.sec === 'run') return 'perks';
  if (n.sec === 'mods') return 'trap';
  if (n.id.startsWith('sp_')) { for (const [br, list] of Object.entries(SPECIALS)) if (list.some(x => 'sp_' + x.id === n.id)) return br; }
  for (const r of n.req) if (r[0] === '@') return r.slice(1);
  for (const r of n.req) { const id = r.split(':')[0]; if (IDX[id]) return colOf(IDX[id]); }
  return n.sec === 'tower' ? 'tower' : n.sec;
}
// towers in the order they were unlocked (kept in the save); towers unlocked before this layout existed fall in canonical order
function towerLine() {
  S.towOrder = (S.towOrder || []).filter(k => COL_ORDER.includes(k) && (k === 'trap' || unlocked(k)));
  for (const k of COL_ORDER) if (!S.towOrder.includes(k) && (k === 'trap' || unlocked(k))) S.towOrder.push(k);
  return ['perks', ...S.towOrder];
}
function treeLayout() {
  buildTN();
  const cols = towerLine(), pos = {}, edges = {}, colPos = {}, side = {};
  const byCol = {}; TN.forEach(x => { (byCol[colOf(x.n)] = byCol[colOf(x.n)] || []).push(x); });
  let lastX = 0, lastW = 0; const right = { 1: -1e9, '-1': -1e9 };
  cols.forEach((col, i) => {
    const all = byCol[col] || [], keys = new Set(all.map(x => x.key)), dir = i % 2 ? 1 : -1;   // -1 = up, 1 = down
    // parent inside this column, or the tower's tab on the line
    const par = {}, kids = { root: [] };
    all.forEach(x => { const p = tnParents(x).find(k => keys.has(k)); par[x.key] = p || 'root'; });
    // only what you have and the very next step show: a locked node appears once the node it hangs from is finished
    const list = all.filter(x => tnState(x) !== 'locked' || (par[x.key] !== 'root' && tnState(TN.byKey[par[x.key]]) === 'max'));
    list.forEach(x => { (kids[par[x.key]] = kids[par[x.key]] || []).push(x.key); });
    // keep each tier chain straight: a node's next tier goes in the middle of its children
    Object.keys(kids).forEach(k => { const L = kids[k], nx = L.findIndex(c => TN.byKey[c].t > 1); if (nx >= 0 && L.length > 1) { const [c] = L.splice(nx, 1); L.splice(Math.floor(L.length / 2), 0, c); } });
    const width = k => Math.max(1, (kids[k] || []).reduce((t, c) => t + width(c), 0));
    const w = width('root') * COL_X;
    // a branch never reaches over a neighbouring tab, and never overlaps the last branch on its own side
    const cx = i === 0 ? 0 : Math.max(lastX + Math.max(w, lastW) / 2 + 45, right[dir] + COL_GAP + w / 2);
    lastX = cx; lastW = w; right[dir] = cx + w / 2; colPos[col] = { x: cx, y: 0 }; side[col] = dir;
    const place = (k, x0, d) => {
      let x = x0;
      for (const c of kids[k] || []) {
        const cw = width(c) * COL_X; pos[c] = { x: x + cw / 2, y: dir * (d * COL_Y + 24) };
        edges[c] = [k === 'root' ? colPos[col] : pos[k]];
        place(c, x, d + 1); x += cw;
      }
    };
    place('root', cx - w / 2, 1);
  });
  const pts = [...Object.values(pos), ...Object.values(colPos)], xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  TL = { pos, edges, cols, colPos, side, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}
const COL_ICON = {};
function colIcon(k) {
  if (k === 'perks') return null;
  if (!COL_ICON[k]) { const cv = document.createElement('canvas'); art(cv, k === 'trap' ? { fam: 'trap' } : { fam: 'tower', branch: k, lvl: 1 }); COL_ICON[k] = cv; }
  return COL_ICON[k];
}
function treeHome() { if (!TL) treeLayout(); const cv = $('ixTree'); tcam.z = .75; tcam.x = TL.colPos.tower.x + cv.clientWidth / 2 / tcam.z - 140; tcam.y = 0; }
function treeFit() {
  if (!TL) treeLayout();
  const cv = $('ixTree'), w = cv.clientWidth, h = cv.clientHeight - 40, [x0, y0, x1, y1] = TL.box;
  tcam.z = Math.max(.3, Math.min(1.1, Math.min(w / (x1 - x0 + 160), h / (y1 - y0 + 140))));
  tcam.x = (x0 + x1) / 2; tcam.y = (y0 + y1) / 2;
}
const tnName = x => x.n.name + (x.t ? ' ' + ROMAN[x.t] : '');
function drawTree() {
  const cv = $('ixTree'); if (!cv || cv.style.display === 'none') return;
  if (!TL) treeLayout();
  const w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * DPR)) { cv.width = Math.round(w * DPR); cv.height = Math.round(h * DPR); }
  const c = cv.getContext('2d'); c.setTransform(DPR, 0, 0, DPR, 0, 0); c.clearRect(0, 0, w, h);
  c.fillStyle = 'rgba(122,111,97,.25)';   // faint dot grid on the paper
  const gs = 24 * tcam.z, ox = ((w / 2 - tcam.x * tcam.z) % gs + gs) % gs, oy = ((h / 2 - tcam.y * tcam.z) % gs + gs) % gs;
  for (let x = ox; x < w; x += gs) for (let y = oy; y < h; y += gs) c.fillRect(x, y, 1.2, 1.2);
  c.save(); c.translate(w / 2, h / 2); c.scale(tcam.z, tcam.z); c.translate(-tcam.x, -tcam.y);
  // the line: one thick inked stroke from the first tab to the last, with a pencil stub where the next tower will go
  const cp = TL.cols.map(k => TL.colPos[k]), lx0 = cp[0].x - 60, lx1 = cp[cp.length - 1].x;
  c.strokeStyle = I; c.lineWidth = 5; c.lineCap = 'round'; c.beginPath(); c.moveTo(lx0, 0); c.lineTo(lx1, 0); c.stroke();
  c.strokeStyle = '#9a8e7c'; c.lineWidth = 2; c.setLineDash([6, 7]); c.beginPath(); c.moveTo(lx1 + 40, 0); c.lineTo(lx1 + 150, 0); c.stroke(); c.setLineDash([]);
  for (const x of TN) {   // branches: inked once the node they lead to is reachable, pencil dashes before that
    const to = TL.pos[x.key]; if (!to) continue;
    const st = tnState(x);
    for (const from of TL.edges[x.key] || []) {
      c.strokeStyle = st === 'locked' ? '#9a8e7c' : I; c.lineWidth = st === 'locked' ? 1.4 : 2.4; c.setLineDash(st === 'locked' ? [5, 5] : []);
      c.beginPath(); c.moveTo(from.x, from.y);
      if (from.y === 0) c.lineTo(to.x, from.y + Math.sign(to.y) * 30);   // leave the line straight, then turn toward the node
      else c.lineTo(from.x, (from.y + to.y) / 2), c.lineTo(to.x, (from.y + to.y) / 2);
      c.lineTo(to.x, to.y); c.stroke();
    }
    const pk = tnPartner(x);
    if (pk && TL.pos[pk] && TL.pos[x.key] && colOf(IDX[pk.split('#')[0]]) === colOf(x.n)) {   // cross-link to the partner stat (only inside one tower's branch)
      const from = TL.pos[pk], ok = lvlOf(IDX[pk.split('#')[0]].id) >= Math.min(IDX[pk.split('#')[0]].max, (x.t - 1) * TIER);
      c.strokeStyle = ok ? I : '#9a8e7c'; c.globalAlpha = .35; c.lineWidth = 1.2; c.setLineDash([2, 4]);
      c.beginPath(); c.moveTo(from.x, from.y); c.lineTo(to.x, to.y); c.stroke(); c.globalAlpha = 1;
    }
  }
  c.setLineDash([]);
  for (const k of TL.cols) {   // the tower tabs on the line: a dark card with the tower's picture and name
    const { x: px } = TL.colPos[k], up = TL.side[k] < 0;
    c.fillStyle = I; rrect(c, px - 30, -30, 60, 60, 10); c.fill();
    c.fillStyle = P; rrect(c, px - 25, -25, 50, 50, 7); c.fill();
    const ic = colIcon(k); if (ic) c.drawImage(ic, px - 22, -22, 44, 44);
    else { c.fillStyle = I; c.font = '22px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('✦', px, 1); c.textBaseline = 'alphabetic'; }
    c.font = 'italic 15px Georgia'; c.fillStyle = I; c.textAlign = 'center';
    c.fillText(COL_NAME[k] || TREE[k].name, px, up ? 48 : -40);
  }
  for (const x of TN) {
    if (!TL.pos[x.key]) continue;
    const { x: px, y: py } = TL.pos[x.key], st = tnState(x), L = lvlOf(x.n.id), r = x.n.feat ? NODE_R + 3 : NODE_R - 1 + Math.min(x.t, 5);   // deeper tiers draw a little bigger
    const afford = st === 'open' || st === 'own' ? S.ink >= nodeCost(x.n) && !inRun() : false;
    if (afford) { c.strokeStyle = I; c.globalAlpha = .2 + .2 * Math.sin(performance.now() / 300); c.lineWidth = 3; c.beginPath(); c.arc(px, py, r + 6, 0, 7); c.stroke(); c.globalAlpha = 1; }
    c.lineWidth = 2;
    if (st === 'locked') { c.fillStyle = '#e9dcc0'; c.strokeStyle = '#9a8e7c'; c.setLineDash([4, 4]); }
    else if (st === 'open') { c.fillStyle = P; c.strokeStyle = I; }
    else { c.fillStyle = I; c.strokeStyle = I; }
    c.beginPath();
    if (x.n.feat) for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2 - Math.PI / 2, rr = i % 2 ? r * .82 : r; c.lineTo(px + Math.cos(a) * rr, py + Math.sin(a) * rr); }
    else c.arc(px, py, r, 0, 7);
    c.closePath(); c.fill(); c.stroke(); c.setLineDash([]);
    if (st === 'max') { c.lineWidth = 1.5; c.beginPath(); c.arc(px, py, r + 4, 0, 7); c.stroke(); }
    if (tsel === x.key) { c.strokeStyle = I; c.lineWidth = 2; c.setLineDash([3, 3]); c.beginPath(); c.arc(px, py, r + 9, 0, 7); c.stroke(); c.setLineDash([]); }
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '600 12px system-ui'; c.fillStyle = st === 'own' || st === 'max' ? P : st === 'locked' ? '#9a8e7c' : I;
    const span = x.hi - x.lo, inT = Math.max(0, Math.min(span, L - x.lo));
    c.fillText(span > 1 ? `${inT}/${span}` : st === 'max' ? '✓' : '', px, py + 1);
    c.textBaseline = 'alphabetic'; c.font = '11px system-ui'; c.fillStyle = st === 'locked' ? '#9a8e7c' : I;
    const words = tnName(x).split(' '), lines = [''];
    for (const wd of words) { if ((lines[lines.length - 1] + ' ' + wd).trim().length > 15) lines.push(wd); else lines[lines.length - 1] = (lines[lines.length - 1] + ' ' + wd).trim(); }
    lines.slice(0, 2).forEach((ln, i) => c.fillText(ln, px, py + r + 14 + i * 12));
  }
  c.restore();
  if (TL && $('ixTree').style.display !== 'none' && $('index').style.display === 'block') requestAnimationFrame(drawTree);
}
function treeAt(px, py) {
  const cv = $('ixTree'), x = (px - cv.clientWidth / 2) / tcam.z + tcam.x, y = (py - cv.clientHeight / 2) / tcam.z + tcam.y;
  let best = null, bd = 1e9;
  for (const t of TN) { const p = TL.pos[t.key]; if (!p) continue; const d = Math.hypot(p.x - x, p.y - y); if (d < NODE_R + 10 && d < bd) { bd = d; best = t.key; } }
  return best;
}
function treeCard() {
  const box = $('ixCard'), x = tsel && TN && TN.byKey[tsel];
  if (!x) { box.style.display = 'none'; return; }
  const n = x.n, L = lvlOf(n.id), st = tnState(x), inTier = L >= x.lo && L < x.hi, cost = nodeCost(n);
  const tierLine = x.t ? `Tier ${ROMAN[x.t]} · ${n.comp ? '×' + (1 + TIER_COMP[x.t - 1]).toFixed(2) : '+' + Math.round(TIER_LIN[x.t - 1] * 100) + '%'} per level` : '';
  const now = L > 0 && n.max > 1 ? `Now: ${n.desc(valueAt(n, L), L)}` : '';
  const next = inTier ? `${n.max > 1 ? 'Next: ' : ''}${n.desc(valueAt(n, L + 1) || 1, L + 1)}` : '';
  const needs = [];
  if (L < x.lo) needs.push(`${n.name} ${ROMAN[x.t - 1]} finished`);
  n.req.filter(r => !reqOk(r)).forEach(r => needs.push(reqText(r)));
  if (x.t >= 3 && L <= x.lo && !tierOk(n, x.lo)) { const pid = TIER_PARTNER[n.id]; needs.push(`${IDX[pid].name} ${ROMAN[Math.min(IDX[pid].tiers || 1, x.t - 1)]} finished`); }
  const msl = unlocksFrom(n.id).filter(m => m[0] > x.lo && m[0] <= x.hi || (!x.t));
  const ms = msl.map(m => `<span class="ms">${L >= m[0] ? '★ ' : `Level ${m[0]} `}${m[1]}</span>`).join('<br>');
  const lvTxt = x.hi - x.lo > 1 ? `<span class="lv">${x.t ? `Level ${Math.max(0, Math.min(x.hi - x.lo, L - x.lo))} / ${x.hi - x.lo}` : `Level ${L} / ${n.max}`}</span>` : '';
  box.innerHTML = `<div class="ixn">${tnName(x)}${lvTxt}</div><div class="ixd">${[tierLine, now, next, ms, needs.length ? 'Needs: ' + needs.join(', ') : ''].filter(Boolean).join('<br>')}</div>`;
  if (st === 'max') box.insertAdjacentHTML('beforeend', `<span class="ixdone">${x.hi - x.lo > 1 ? 'Finished' : 'Owned'}</span>`);
  else if (inTier) {
    const b = document.createElement('button'); b.className = 'ixbuy'; b.innerHTML = `<b class="drop"></b>${cost}`;
    b.disabled = st === 'locked' || S.ink < cost || inRun();
    b.onclick = () => { if (inRun() || tnState(x) === 'locked' || S.ink < cost || lvlOf(n.id) >= x.hi) return; S.ink -= cost; S.index[n.id] = lvlOf(n.id) + 1; save(); const nc = TL.cols.length; treeLayout(); if (TL.cols.length > nc) { const k = TL.cols[TL.cols.length - 1]; tcam.x = TL.colPos[k].x; tcam.y = 0; hint(`${TREE[k] ? TREE[k].name : k} joins the line`, 2200); } $('ixInk').textContent = Math.floor(S.ink); $('ixTreeInk').textContent = Math.floor(S.ink); treeCard(); };
    box.appendChild(b);
  }
  box.style.display = 'block';
}
function treeZoom(f, px, py) {
  const cv = $('ixTree'); px = px ?? cv.clientWidth / 2; py = py ?? cv.clientHeight / 2;
  const wx = (px - cv.clientWidth / 2) / tcam.z + tcam.x, wy = (py - cv.clientHeight / 2) / tcam.z + tcam.y;
  tcam.z = Math.max(.3, Math.min(1.8, tcam.z * f));
  tcam.x = wx - (px - cv.clientWidth / 2) / tcam.z; tcam.y = wy - (py - cv.clientHeight / 2) / tcam.z;
}
function bindTree() {
  const cv = $('ixTree');
  cv.addEventListener('pointerdown', ev => { cv.setPointerCapture(ev.pointerId); tdrag = { x: ev.clientX, y: ev.clientY, cx: tcam.x, cy: tcam.y, moved: false }; });
  cv.addEventListener('pointermove', ev => {
    if (!tdrag) return;
    const k = cv.clientWidth / (cv.getBoundingClientRect().width || 1), dx = (ev.clientX - tdrag.x) * k, dy = (ev.clientY - tdrag.y) * k;   // the book may be scaled to fit a phone
    if (Math.abs(dx) + Math.abs(dy) > 4) tdrag.moved = true;
    if (tdrag.moved) { tcam.x = tdrag.cx - dx / tcam.z; tcam.y = tdrag.cy - dy / tcam.z; }
  });
  cv.addEventListener('pointerup', ev => {
    if (tdrag && !tdrag.moved) { const r = cv.getBoundingClientRect(), k = cv.clientWidth / (r.width || 1); tsel = treeAt((ev.clientX - r.left) * k, (ev.clientY - r.top) * k); treeCard(); }
    tdrag = null;
  });
  cv.addEventListener('wheel', ev => { ev.preventDefault(); const r = cv.getBoundingClientRect(), k = cv.clientWidth / (r.width || 1); treeZoom(ev.deltaY < 0 ? 1.12 : 1 / 1.12, (ev.clientX - r.left) * k, (ev.clientY - r.top) * k); }, { passive: false });
  $('ixZin').onclick = () => treeZoom(1.2); $('ixZout').onclick = () => treeZoom(1 / 1.2); $('ixZfit').onclick = treeFit;
  $('ixTreeBack').onclick = () => { ixPart = inRun() ? 'tw' : 'ch'; renderIndex(); };
}
function showTree(on) {
  const t = $('ixTreeWrap'); t.style.display = on ? 'block' : 'none';
  if (!on) return;
  $('ixTreeInk').textContent = Math.floor(S.ink);
  $('ixTreeNote').style.display = inRun() ? 'block' : 'none';
  if (!TL) { treeLayout(); treeHome(); }
  treeCard(); requestAnimationFrame(drawTree);
}
function renderIndex() {
  $('ixInk').textContent = Math.floor(S.ink);
  showTree(ixPart === 'up');
  const toc = $('ixToc'); toc.innerHTML = '';
  $('ixClose').style.display = hubMode ? 'none' : 'block';
  $('ixHub').style.display = hubMode ? 'flex' : 'none';
  $('ixFoot').textContent = hubMode ? 'Ink drops are kept after every chapter, won or lost.' : 'Reading only: upgrades are bought between chapters.';
  const parts = [['up', 'Upgrades'], ['tw', 'Towers'], ['en', 'Enemies']];
  if (!inRun()) parts.unshift(['ch', 'Chapters']);
  parts.map((p, i) => [...p, ROMAN[i + 1]]).forEach(([k, n, r]) => {
    const d = document.createElement('div'); d.className = 'ixtoc' + (ixPart === k ? ' on' : '');
    d.innerHTML = `<span class="tn">${n}</span><span class="dots"></span><span>${r}</span>`;
    d.onclick = () => { ixPart = k; renderIndex(); };
    toc.appendChild(d);
  });
  const tabs = $('ixTabs'), body = $('ixBody'); tabs.innerHTML = ''; body.innerHTML = '';
  if (ixPart === 'ch') {
    body.innerHTML = `<div class="ixh">Chapters</div><div class="ixd" style="margin-bottom:6px">Each chapter is ${CH_PAGES} pages. Later chapters are harder and multiply every ink drop you earn. Beat a chapter to unlock the next.</div><div id="chList"></div>`;
    if (hubMsg) $('chList').insertAdjacentHTML('beforebegin', `<div class="ixmsg">${hubMsg}</div>`);
    chapterRows($('chList'));
  } else if (ixPart === 'up') {
    if (inRun()) body.insertAdjacentHTML('beforeend', '<div class="ixlock">Upgrades can only be bought between chapters. Finish this chapter, or leave it from Settings, to spend ink.</div>');
    IX_SECTIONS.forEach(([k, n]) => {
      const b = document.createElement('button'); b.className = 'ixtab' + (ixSec === k ? ' on' : ''); b.textContent = n;
      b.onclick = () => { ixSec = k; renderIndex(); }; tabs.appendChild(b);
    });
    INDEX.filter(n => n.sec === ixSec).forEach(n => {
      const lv = lvlOf(n.id), done = lv >= n.max, ok = reqMet(n), cost = nodeCost(n);
      const row = document.createElement('div'); row.className = 'ixrow' + (ok ? '' : ' locked') + (n.feat ? ' feat' : '');
      const now = n.max > 1 && lv > 0 ? `Now: ${n.desc(valueAt(n, lv), lv)}` : '';
      const next = done ? '' : `${n.max > 1 ? 'Next: ' : ''}${n.desc(valueAt(n, lv + 1) || 1, lv + 1)}`;
      const need = ok ? '' : `Needs: ${n.req.filter(r => !reqOk(r)).map(reqText).join(', ')}`;
      const msl = unlocksFrom(n.id), reached = msl.filter(m => lv >= m[0]), upcoming = msl.find(m => lv < m[0]);
      const msTxt = msl.length ? [reached.length ? `<span class="ms">★ ${reached.map(m => m[1]).join(' · ')}</span>` : '', upcoming ? `<span class="ms">Level ${upcoming[0]} ${upcoming[1]}</span>` : ''].filter(Boolean).join('<br>') : '';
      row.innerHTML = `<div class="ixinfo"><div class="ixn">${n.name}${n.max > 1 ? `<span class="lv">Level ${lv} / ${n.max}</span>` : ''}</div><div class="ixd">${[now, next, msTxt, need].filter(Boolean).join('<br>')}</div></div>`;
      if (done) row.insertAdjacentHTML('beforeend', `<span class="ixdone">${n.max > 1 ? 'Maxed' : 'Owned'}</span>`);
      else {
        const b = document.createElement('button'); b.className = 'ixbuy'; b.innerHTML = `<b class="drop"></b>${cost}`;
        b.disabled = !ok || S.ink < cost || inRun();
        b.onclick = () => { if (inRun() || !reqMet(n) || S.ink < cost || lvlOf(n.id) >= n.max) return; S.ink -= cost; S.index[n.id] = lvlOf(n.id) + 1; save(); renderIndex(); };
        row.appendChild(b);
      }
      body.appendChild(row);
    });
  } else if (ixPart === 'tw') {
    body.innerHTML = '<div class="ixh">Towers</div><div class="cxgrid"></div>';
    const grid = body.querySelector('.cxgrid');
    Object.keys(TREE).forEach(k => {
      const open = unlocked(k), d = document.createElement('div'); d.className = 'cx';
      const desc = open ? cardDesc({ fam: 'tower', branch: k, lvl: 1 }) : 'Unlock it in the Index';
      d.innerHTML = `<canvas></canvas><div><div class="ixn">${open ? TREE[k].name : '???'}</div><div class="ixd">${desc}</div></div>`;
      codexArt(d.querySelector('canvas'), c => drawTowerKey(c, k, -.6, false, 0, 0, 9, 0, .4), !open);
      grid.appendChild(d);
    });
  } else {
    body.innerHTML = '<div class="ixh">Enemies</div><div class="cxgrid"></div>';
    const grid = body.querySelector('.cxgrid');
    Object.keys(ET).forEach(k => {
      const met = !!S.seen[k], d = document.createElement('div'); d.className = 'cx';
      d.innerHTML = `<canvas></canvas><div><div class="ixn">${met ? ET[k].name : '???'}</div><div class="ixd">${met ? ENEMY_NOTES[k] : 'Not yet met'}</div></div>`;
      codexArt(d.querySelector('canvas'), c => { c.translate(0, -2); ET[k].draw(c, 1.3, 0); }, !met);
      grid.appendChild(d);
    });
  }
}
// codex pictures; anything not yet unlocked or met is shown as a faded gray outline
function codexArt(cv, fn, hidden) {
  const s = 52; cv.width = s * DPR; cv.height = s * DPR;
  const c = cv.getContext('2d'); c.setTransform(s * DPR / 28, 0, 0, s * DPR / 28, 2 * s * DPR / 28, 2 * s * DPR / 28);
  fn(c);
  if (hidden) { c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-atop'; c.fillStyle = '#9a8e7c'; c.fillRect(0, 0, cv.width, cv.height); c.globalCompositeOperation = 'source-over'; }
}
function redraw() {
  if (R.phase !== 'build' || R.redrawUsed || lvlOf('redraw') < 1 || !R.hand.length) return;
  const n = R.hand.length; R.hand = []; draw(n, true); R.redrawUsed = true; sel = null;
  renderCards(); ui(); save(); hint(`Redrew ${n} card${n === 1 ? '' : 's'}`, 1400);
}

// ============================================================ settings
function openSettings() {
  if (anim) return; sel = null; hint(null); toggleDrawer(false); closeTowerMenu();
  const run = inRun();   // run-only buttons are hidden while the book is at the Index
  document.querySelectorAll('#settings .runonly').forEach(el => { el.style.display = run ? '' : 'none'; });
  $('settings').style.display = 'block'; disarm(); allLabel();
}
function closeSettings() { $('settings').style.display = 'none'; disarm(); }
let armTimer = null;
function disarm() { clearTimeout(armTimer); ['restartBtn', 'wipeBtn', 'chapBtn'].forEach(id => { const b = $(id); b.classList.remove('armed'); b.textContent = b.dataset.label; }); }
function armed(id, action) {   // two-tap confirm inside the page (browser confirm dialogs are avoided in popups)
  const b = $(id);
  if (b.classList.contains('armed')) { disarm(); action(); return; }
  disarm(); b.classList.add('armed'); b.textContent = 'Tap again to confirm';
  armTimer = setTimeout(disarm, 3000);
}
function restartBook() { closeSettings(); newRun(R.ch); hint(`Chapter ${ROMAN[R.ch]} restarted. Ink drops kept.`, 2000); }
async function eraseAll() {
  closeSettings(); S.ink = 0; S.testAll = false; S.index = {}; S.seen = {}; S.chap = {}; S.tierv = 1;
  try { if (hasChrome) await chrome.storage.local.remove('tdSave'); else localStorage.removeItem('tdSave'); } catch (e) {}
  R = null; openCover();
}
function addGold() { if (!inRun()) return; R.gold += 100; ui(); save(); hint('+100 gold', 1000); if (R.phase === 'shop') renderShop(); }
function winChapter() {
  if (!R || R.phase !== 'build' && R.phase !== 'wave' && R.phase !== 'shop') { hint('The run is already over', 1200); return; }
  closeSettings(); $('shop').style.display = 'none'; E = []; queue = []; NEWE = []; R.page = CH_PAGES; R.wave = WAVES; R.phase = 'wave'; endWave();
}
function skipPage() {
  if (!R) return;
  if (R.phase !== 'build' && R.phase !== 'wave') { hint('Already between pages', 1200); return; }
  closeSettings(); E = []; queue = []; NEWE = []; R.wave = WAVES; R.phase = 'wave'; endWave();
}
function allLabel() { $('allBtn').textContent = `Every enemy type from page 1: ${S.testAll ? 'on' : 'off'}`; }
function toggleAll() { S.testAll = !S.testAll; allLabel(); save(); hint(S.testAll ? 'Every enemy type will appear from the next wave' : 'Enemies appear on their normal pages again', 1800); }

// ============================================================ wiring
function bind() {
  $('setBtn').onclick = openSettings;
  $('idxBtn').onclick = () => openIndex();
  $('rsNext').onclick = afterResult;
  bindTree();
  $('chapBtn').onclick = () => armed('chapBtn', leaveRun);
  $('openBookBtn').onclick = openBook;
  $('cvStats').onclick = showResult;
  $('ixSetBtn').onclick = openSettings;
  $('winBtn').onclick = winChapter;
  $('shopIdxBtn').onclick = () => openIndex('up');
  $('ixClose').onclick = closeIndex;
  $('redrawBtn').onclick = redraw;
  $('closeSet').onclick = closeSettings;
  $('restartBtn').onclick = () => armed('restartBtn', restartBook);
  $('wipeBtn').onclick = () => armed('wipeBtn', eraseAll);
  $('goldBtn').onclick = addGold;
  $('skipBtn').onclick = skipPage;
  $('allBtn').onclick = toggleAll;
  $('tab').onclick = () => toggleDrawer();
  $('gate').onclick = ev => { ev.stopPropagation(); startWave(); };
  $('autoBtn').onclick = () => setAuto(!S.auto); autoLabel();
  $('turnBtn').onclick = turnPage;
  const back = () => {
    save();
    const go = () => { window.location.href = BACK_URL; };
  $('backBtn').onclick = back; $('coverBack').onclick = back; $('ixBack').onclick = back;
    try { if (hasChrome && chrome.action && chrome.action.setPopup) { chrome.action.setPopup({ popup: 'popup.html' }, go); return; } } catch (e) {}
    go();
  };
  $('ent').addEventListener('click', onMapClick);
  $('ent').addEventListener('mousemove', ev => { if (ev.pointerType !== 'touch' && !cardDrag) hoverPt = tileFromEvent(ev); });
  $('ent').addEventListener('mouseleave', () => { hoverPt = null; });
  boardTouch();
  $('ent').addEventListener('contextmenu', ev => { if (sel !== null) { ev.preventDefault(); sel = null; hint(null); } });
  document.addEventListener('keydown', ev => { if (ev.key === ' ' && R && R.phase === 'build' && $('index').style.display !== 'block') { ev.preventDefault(); startWave(); return; } if (ev.key === 'Escape') { clearPend(); sel = null; hint(null); closeTowerMenu(); if ($('index').style.display === 'block') closeIndex(); } });
  window.addEventListener('pagehide', () => { save.flush = true; save(); save.flush = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { save.flush = true; save(); save.flush = false; } });   // iPhone: leaving the app
  { const v = document.createElement('div'); v.id = 'buildTag'; v.textContent = 'build ' + BUILD; const cb = $('coverBook'); if (cb) cb.appendChild(v); }
  if (WEB) {   // phone and tablet: fill the screen, no double-tap zoom or long-press menu
    // While playing on a wide screen (a phone sideways), the page fills the full height and the hand and the
    // top bar move into side panels left and right of it, so nothing is letterboxed. Menus and the book's
    // cover/Index (800x600 spreads) are fitted whole instead.
    const html = document.documentElement, OVS = ['index', 'shop', 'result', 'settings', 'cover', 'chsel'];
    let mode = '';
    const fit = () => {
      $('rotate').style.display = innerHeight > innerWidth && innerWidth < 760 ? 'flex' : 'none';
      const menu = !R || OVS.some(id => $(id) && getComputedStyle($(id)).display !== 'none') || anim;
      const sp = innerHeight / 548, side = (innerWidth - 800 * sp) / 2;
      const want = !menu && side >= 90 ? 'play' : 'fit';
      if (want === 'play') {
        html.style.setProperty('--sp', sp); html.style.setProperty('--side', side + 'px');
        html.dataset.narrow = side < 150 ? '1' : '';   // a thin hand panel stacks each card's picture over its name
      } else {
        // menus on a wide screen: scale to the full height and widen the book to use the whole width (up to 1200)
        const k = Math.min(innerWidth / 800, innerHeight / 600), fw = Math.round(Math.max(800, Math.min(1400, innerWidth / k - 8)));
        html.style.setProperty('--fit', k); html.style.setProperty('--fw', fw + 'px'); html.dataset.wide = fw > 820 ? '1' : '';
      }
      if (want === mode) return;
      mode = want; html.dataset.mode = mode;
      if (mode === 'play') { $('sideR').appendChild($('bar')); ['dh', 'redrawBtn', 'cards'].forEach(id => $('sideL').appendChild(id === 'dh' ? document.querySelector('.dh') : $(id))); toggleDrawer(false); if (R) renderCards(); }
      else { $('frame').insertBefore($('bar'), $('frame').firstChild); const d = $('drawer'); d.appendChild(document.querySelector('.dh')); d.appendChild($('redrawBtn')); d.appendChild($('cards')); }
    };
    addEventListener('resize', fit); addEventListener('orientationchange', () => setTimeout(fit, 250)); fit();
    setInterval(fit, 250);   // menus opening and closing switch between the two layouts
    document.addEventListener('contextmenu', ev => ev.preventDefault());
    document.addEventListener('dblclick', ev => ev.preventDefault());
  }
}
let last = 0;
function frame(now) {
  const dt = last ? Math.min(.05, (now - last) / 1000) : 0; last = now; T += dt;
  if (R && map && !anim) { update(dt); autoStep(dt); }
  sweepGhosts();
  if (R && map) render();
  requestAnimationFrame(frame);
}
async function boot() {
  bind();
  const data = await loadSave();
  S.ink = data ? data.ink || 0 : 0; S.testAll = !!(data && data.testAll);
  S.index = (data && data.index) || {}; S.seen = (data && data.seen) || {}; S.chap = (data && data.chap) || {}; S.tierv = data ? data.tierv || 0 : 1; migrateIndex();
  const ph = data && data.run && data.run.phase;
  if (['build', 'wave', 'shop', 'done', 'lost'].includes(ph)) {
    R = data.run; R.ch = R.ch || 1; R.st = R.st || newStats(); R.traps = R.traps || [];
    R.towers = (R.towers || []).map(t => ({ ...t, target: t.target || 'first', a: 0, cd: 0, flash: 0, side: 0, rec: 0, pulse: 9 }));
    R.merged = R.merged || []; R.mods = R.mods || []; R.hand = (R.hand || []).filter(id => cardOf(id));
    R.deck.forEach(c => { if (c.fam !== 'mod' && c.fam !== 'trap') migrateCard(c); });
    setMap(); ui();
    if (R.phase === 'shop') openShop();
    if (R.phase === 'lost') openCover();
    if (R.phase === 'done') showResult();
  } else { R = null; openCover(); }
  requestAnimationFrame(frame);
}
window.__td = { renderCards, treeLayout, get tcam() { return tcam; }, drawSplat, drawSmear, drawTwin, drawBurrower, drawBleed, get BLEEDS() { return BLEEDS; }, SPECIALS, upgrades, openShop, get T() { return T; }, tick: (n, dt = 1 / 30) => { for (let i = 0; i < n; i++) { T += dt; update(dt); } }, get PATCHES() { return PATCHES; }, get STITCHES() { return STITCHES; }, stitchPulse, reqMet, get TL() { return TL; }, get TN() { return TN; }, tierValue, nodeCost, migrateIndex, tcam, treeFit, placeCheck, modsAt, setEyes: v => { smearEyeStyle = v; }, SMEAR_LOOKS, damage, mk: makeEnemy, get TRAIL() { return TRAIL; }, isBossWave, startWave, get S() { return S; }, openHub, openCover, playChapter, shutChapter, openBook, afterResult, leaveRun, inRun, showResult, chapterDone, maxChapter, winChapter, baseHp, depth, get FX() { return FX; }, stats, fire, unlocked, STAGE_UNLOCK, INDEX, valueAt, openIndex, genMap, get R() { return R; }, lose, get E() { return E; }, get PROJ() { return PROJ; }, pickTarget, towerStats, makeEnemy, drawTowerKey, MOD_ICON, drawSeep, drawLeech, drawMass, drawKnight, drawScrawl, drawOoze, drawCannon, drawTurret, ET, inkWells, startWave, turnPage, newRun, endWave, get map() { return map; } };
boot();
})();
