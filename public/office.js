import * as THREE from 'three';

/* ---------- small helpers ---------- */
const $ = s => document.querySelector(s);
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k != null)); return e; };
const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const ago = t => { const m = (Date.now() - t) / 60e3; return m < 1 ? 'just now' : m < 60 ? `${m | 0} min ago` : m < 1440 ? `${m / 60 | 0} h ago` : `${m / 1440 | 0} d ago`; };
const hm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STATUS = { working: 'Working', needs: 'Needs you', idle: 'Finished, your turn', done: 'Off duty' };
const DEPTS = {
  coding: { name: 'Engineering', color: '#2b7a78' }, review: { name: 'PR Review', color: '#c8921f' },
  research: { name: 'Research', color: '#7a4b8c' }, ops: { name: 'QA & Tickets', color: '#b0492f' } };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('office.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem('office.' + k, JSON.stringify(v));

/* ---------- floor plan (metres) ---------- */
const W = 44, H = 30;
const ROOMS = {
  coding: { x0: -22, x1: 4, z0: -15, z1: -2, door: [-9, 3], wallZ: -2, cols: [-19.5, -16, -12.5, -9, -5.5, -2, 1.5], rows: [-12.4, -8.8, -5.3], floor: '#8db8b1' },
  review: { x0: 4, x1: 22, z0: -15, z1: -2, door: [13, 3], wallZ: -2, cols: [6.4, 9.7, 13, 16.3, 19.6], rows: [-12.4, -8.8, -5.3], floor: '#e2c98e' },
  research: { x0: -22, x1: -8, z0: 2, z1: 15, door: [-15, 3], wallZ: 2, cols: [-19.9, -16.6, -13.3, -10], rows: [5.6, 9, 12.4], floor: '#bfa6c9' },
  ops: { x0: -8, x1: 4, z0: 2, z1: 15, door: [-2, 3], wallZ: 2, cols: [-5.8, -2, 1.8], rows: [5.6, 9, 12.4], floor: '#dba892' },
  meeting: { x0: 4, x1: 12, z0: 2, z1: 15, door: [10.6, 2], wallZ: 2, floor: '#a9b7c4', name: 'Meeting room', color: '#46607a' },
  lounge: { x0: 12, x1: 22, z0: 2, z1: 15, door: [17, 3], wallZ: 2, floor: '#d9cfae', name: 'Lounge', color: '#6d6a45' } };

const CELL = 0.5, GW = W / CELL, GH = H / CELL, solid = new Uint8Array(GW * GH);
const gx = x => Math.floor((x + W / 2) / CELL), gz = z => Math.floor((z + H / 2) / CELL);
const isSolid = (x, z) => { const i = gx(x), j = gz(z); return i < 0 || j < 0 || i >= GW || j >= GH || !!solid[j * GW + i]; };
function block(x0, z0, x1, z1) {
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const cx = (i + .5) * CELL - W / 2, cz = (j + .5) * CELL - H / 2;
    if (cx > x0 - .24 && cx < x1 + .24 && cz > z0 - .24 && cz < z1 + .24) solid[j * GW + i] = 1;
  }
}

/* ---------- renderer ---------- */
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas: $('#view'), antialias: true }); }
catch { $('#loading').textContent = 'This browser could not start WebGL, which the office needs. Try Chrome or turn on hardware acceleration.'; throw new Error('no webgl'); }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#b9cbc8'); scene.fog = new THREE.Fog('#b9cbc8', 60, 120);
const camera = new THREE.PerspectiveCamera(42, 1, .1, 200);
scene.add(new THREE.HemisphereLight('#ffffff', '#8a9a8c', 1.7));
const sun = new THREE.DirectionalLight('#fff0d2', 2.4); sun.position.set(-20, 32, 16); sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -.0004; sun.shadow.normalBias = .04;
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 26, bottom: -26, near: 1, far: 80 }); scene.add(sun);

/* Every static box goes into one instanced mesh, so the whole building is a single draw call. */
const boxes = [];
const box = (x, y, z, w, h, d, color, ry = 0) => boxes.push([x, y + h / 2, z, w, h, d, color, ry]);
function bakeBoxes() {
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), boxes.length), o = new THREE.Object3D(), c = new THREE.Color();
  boxes.forEach(([x, y, z, w, h, d, color, ry], i) => { o.position.set(x, y, z); o.scale.set(w, h, d); o.rotation.y = ry; o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, c.set(color)); });
  m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m);
}
function screen(w, h, pw, ph) {
  const cv = document.createElement('canvas'); cv.width = pw; cv.height = ph;
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
  scene.add(mesh); return { mesh, tex, g: cv.getContext('2d'), w: pw, h: ph, key: '' };
}
const fit = (g, s, w) => { s = String(s); if (g.measureText(s).width <= w) return s; while (s.length && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; };
const F = '"Avenir Next",Avenir,system-ui,sans-serif';

/* ---------- build the office ---------- */
const WALL = '#f2efe6', CAP = '#51686a', WOOD = '#c79f6d';
box(0, -.6, 0, W + 1.2, .5, H + 1.2, '#6f8583'); box(0, -.12, 0, W, .1, H, '#e8e4d8');
const wallX = (x0, x1, z, h = 1.1, solidWall = true) => { if (x1 - x0 < .05) return; box((x0 + x1) / 2, 0, z, x1 - x0, h, .16, WALL); box((x0 + x1) / 2, h, z, x1 - x0, .06, .2, CAP); if (solidWall) block(x0, z - .08, x1, z + .08); };
const wallZ = (x, z0, z1, h = 1.1) => { box(x, 0, (z0 + z1) / 2, .16, h, z1 - z0, WALL); box(x, h, (z0 + z1) / 2, .2, .06, z1 - z0, CAP); block(x - .08, z0, x + .08, z1); };
wallX(-22, 22, -15, 3.4); wallX(-22, 22, 15, .5); wallZ(-22, -15, 15, 1.1); wallZ(22, -15, 15, 1.1);
wallZ(4, -15, -2); wallZ(-8, 2, 15); wallZ(4, 2, 15); wallZ(12, 2, 15);
const slots = {};
for (const [id, r] of Object.entries(ROOMS)) {
  box((r.x0 + r.x1) / 2, -.04, (r.z0 + r.z1) / 2, r.x1 - r.x0 - .5, .06, r.z1 - r.z0 - .5, r.floor);
  const [dx, dw] = r.door; wallX(r.x0, dx - dw / 2, r.wallZ); wallX(dx + dw / 2, r.x1, r.wallZ);
  // door frame with the room name over it
  const color = DEPTS[id]?.color ?? r.color, name = DEPTS[id]?.name ?? r.name, sw = Math.max(dw + .3, 3);
  box(dx - dw / 2, 0, r.wallZ, .14, 2.5, .2, CAP); box(dx + dw / 2, 0, r.wallZ, .14, 2.5, .2, CAP); box(dx, 2.5, r.wallZ, sw, .62, .16, color);
  const s = screen(sw - .1, .56, 512, Math.round(512 * .56 / (sw - .1))); s.mesh.position.set(dx, 2.81, r.wallZ + .09);
  s.g.fillStyle = color; s.g.fillRect(0, 0, s.w, s.h); s.g.fillStyle = '#fff'; s.g.font = `600 ${s.h * .62}px ${F}`; s.g.textAlign = 'center'; s.g.textBaseline = 'middle'; s.g.fillText(name, 256, s.h / 2 + 3);
  if (!r.cols) continue;
  slots[id] = [];
  for (const z of r.rows) for (const x of r.cols) {
    box(x, .72, z, 1.9, .07, .85, WOOD); for (const sx of [-.85, .85]) box(x + sx, 0, z, .07, .72, .7, CAP);
    box(x, .79, z - .2, .32, .04, .2, CAP); box(x, .83, z - .24, .06, .18, .06, CAP); box(x, .95, z - .24, 1.12, .68, .05, '#23302f');
    box(x, .79, z + .18, .5, .025, .17, '#e9e7df'); box(x + .42, .79, z + .18, .09, .03, .13, '#e9e7df');
    const h = hash(id + x + z);
    if (h % 3 === 0) box(x - .75, .79, z - .05, .11, .13, .11, ['#c2410c', '#2563a8', '#f3c64e'][h % 7 % 3]);
    if (h % 4 === 1) { box(x + .76, .79, z - .15, .16, .14, .16, '#a8573a'); box(x + .76, .93, z - .15, .22, .22, .22, '#4d8a55'); }
    if (h % 4 === 2) box(x - .72, .79, z + .05, .28, .06 + h % 5 * .02, .36, '#f5f2e8', .15);
    box(x, .42, z + .95, .52, .08, .5, color); box(x, .5, z + 1.2, .5, .5, .07, color); box(x, .06, z + .95, .07, .36, .07, CAP); box(x, 0, z + .95, .44, .06, .44, CAP);
    block(x - .95, z - .42, x + .95, z + .42);
    slots[id].push({ dept: id, x, z: z + .92, desk: [x, z], face: Math.PI, sit: true });
  }
}
const plant = (x, z, s = 1) => { box(x, 0, z, .5 * s, .45 * s, .5 * s, '#a8573a'); box(x, .45 * s, z, .16, .4 * s, .16, '#7b5a3a'); box(x, .75 * s, z, .85 * s, .5 * s, .85 * s, '#4d8a55', .4); box(x, 1.2 * s, z, .55 * s, .4 * s, .55 * s, '#62a067', .9); block(x - .3 * s, z - .3 * s, x + .3 * s, z + .3 * s); };
[[-21.3, 0, 1.2], [21.3, 0, 1.2], [3.2, -14.2], [21.2, -14.2], [-21.2, -14.2], [-8.8, 14.2], [3.2, 14.2], [21.2, 14.2], [12.8, 14.2], [11.2, 14.2]].forEach(p => plant(...p));
// research: bookshelves on the west wall
for (const z of [7.2, 10.7]) { box(-21.65, 0, z, .45, 1.9, 1.5, '#8a6a45'); for (let y = 0; y < 3; y++) for (let i = 0; i < 7; i++) box(-21.4, .14 + y * .6, z - .6 + i * .2, .1, .34 + hash('b' + y + i + z) % 10 / 100, .15, ['#7a4b8c', '#c8921f', '#2b7a78', '#b0492f', '#f2efe6'][hash(z + 'k' + i * y) % 5]); block(-21.9, z - .75, -21.4, z + .75); }
// meeting room
box(8, .7, 9, 2.4, .09, 4.6, WOOD); box(8, 0, 9, .5, .7, 3, CAP); block(6.8, 6.7, 9.2, 11.3);
const meetingSeats = [];
for (const z of [7.5, 9, 10.5]) for (const s of [-1, 1]) { const x = 8 + s * 1.75; box(x, .42, z, .5, .08, .5, '#46607a'); box(x + s * .25, .5, z, .07, .5, .5, '#46607a'); box(x, 0, z, .07, .42, .07, CAP); meetingSeats.push({ x, z, face: s < 0 ? Math.PI / 2 : -Math.PI / 2, sit: true }); }
// lounge: sofas, rug, coffee bar, ping-pong
box(17, .02, 8.6, 5.4, .04, 3.4, '#a65f3f');
const loungeSpots = [];
for (const [z, f] of [[7.2, 0], [10, Math.PI]]) { const b = f ? 1 : -1; box(17, .12, z, 3.6, .34, .9, '#3f6d7a'); box(17, .4, z + b * .42, 3.6, .5, .2, '#355c67'); block(15.2, z + b * .1 - .2, 18.8, z + b * .1 + .2); for (const x of [15.8, 17, 18.2]) loungeSpots.push({ x, z: z - b * .12, face: f, sit: true }); }
box(17, .3, 8.6, 1.5, .07, .8, WOOD); box(17, 0, 8.6, .9, .3, .4, CAP); block(16.3, 8.3, 17.7, 8.9);
box(21.3, 0, 5.4, .8, 1.02, 4, '#8a6a45'); box(21.3, 1.02, 5.4, .95, .07, 4.1, '#f2efe6'); box(21.4, 1.09, 4.3, .5, .5, .5, '#3a4a4b'); box(21.3, 1.09, 6.3, .3, .2, .3, '#c2410c'); block(20.9, 3.4, 21.8, 7.4);
box(16.4, .74, 13, 2.8, .06, 1.4, '#2f6f5a'); box(16.4, .8, 13, .03, .16, 1.5, '#fff'); box(15.3, 0, 13, .1, .74, 1, CAP); box(17.5, 0, 13, .1, .74, 1, CAP); block(15, 12.3, 17.8, 13.7);
loungeSpots.push({ x: 14.4, z: 13, face: Math.PI / 2 }, { x: 18.4, z: 13, face: -Math.PI / 2 }, { x: 20.3, z: 4.4, face: Math.PI / 2 }, { x: 20.3, z: 5.6, face: Math.PI / 2 }, { x: 20.3, z: 6.8, face: Math.PI / 2 });
for (const [x, z] of [[13.3, 4.6], [13.4, 6.4], [13.3, 8.4], [13.4, 10.6], [14.6, 5], [19.8, 9], [20.6, 10.4], [19.8, 11.6], [20.8, 12.6], [18.6, 5], [16, 11.4], [18, 11.4], [14.6, 11.5]]) loungeSpots.push({ x, z, face: hash('l' + x + z) % 628 / 100 });

const boardA = screen(9, 2.5, 1440, 400), boardB = screen(8.4, 2.5, 1344, 400), meetScreen = screen(3.7, 2.1, 1110, 630);
boardA.mesh.position.set(-9, 1.95, -14.88); boardB.mesh.position.set(13, 1.95, -14.88); meetScreen.mesh.position.set(6.8, 2, 2.16);
box(6.8, .85, 2.08, 3.9, 2.25, .1, '#23302f');
bakeBoxes();

/* ---------- characters ---------- */
const geo = { body: new THREE.CapsuleGeometry(.2, .34, 4, 12), head: new THREE.SphereGeometry(.17, 20, 14), hair: new THREE.SphereGeometry(.185, 20, 10, 0, Math.PI * 2, 0, Math.PI * .52), bun: new THREE.SphereGeometry(.09, 12, 8),
  arm: new THREE.CapsuleGeometry(.055, .3, 3, 8).translate(0, -.17, 0), leg: new THREE.CapsuleGeometry(.075, .36, 3, 8).translate(0, -.22, 0), eye: new THREE.SphereGeometry(.022, 8, 6), ring: new THREE.RingGeometry(.36, .45, 32), hit: new THREE.BoxGeometry(.9, 1.7, .9) };
const mats = {}; const mat = c => mats[c] ??= new THREE.MeshLambertMaterial({ color: c });
const RING = { working: '#1f8a5b', needs: '#e2571a', idle: '#2f78c8', done: '#98a3a3', you: '#f3c64e' };
const ringMat = Object.fromEntries(Object.entries(RING).map(([k, c]) => [k, new THREE.MeshBasicMaterial({ color: c })]));
const hitMat = new THREE.MeshBasicMaterial({ visible: false });
const SKIN = ['#f0c8a4', '#d9a071', '#a86f45', '#74482c', '#e6b58d'], HAIR = ['#2a211c', '#5b3a24', '#a8672f', '#d9b15c', '#3a3f45', '#8c3b2a'];
class Person {
  constructor(id, shirt, size = 1) {
    const h = hash(id), g = this.g = new THREE.Group(), add = (k, m, x, y, z, p = g) => { const o = new THREE.Mesh(geo[k], m); o.position.set(x, y, z); o.castShadow = true; p.add(o); return o; };
    const sm = mat(shirt), pm = mat(['#33424d', '#4a4038', '#2e3b36', '#5a5f66'][h % 4]), skin = mat(SKIN[(h >>> 3) % 5]), hair = mat(HAIR[(h >>> 6) % 6]);
    add('body', sm, 0, .87, 0); this.head = new THREE.Group(); this.head.position.y = 1.35; g.add(this.head);
    add('head', skin, 0, 0, 0, this.head); add('hair', hair, 0, .02, -.02, this.head); if ((h >>> 9) % 3 === 0) add('bun', hair, 0, .1, -.18, this.head);
    add('eye', mat('#1c2b2d'), -.06, 0, .16, this.head); add('eye', mat('#1c2b2d'), .06, 0, .16, this.head);
    this.arms = [-.25, .25].map(x => add('arm', sm, x, 1.07, 0)); this.legs = [-.1, .1].map(x => add('leg', pm, x, .55, 0));
    this.ring = new THREE.Mesh(geo.ring, ringMat.done); this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = .03; g.add(this.ring);
    this.hit = new THREE.Mesh(geo.hit, hitMat); this.hit.position.y = .85; this.hit.userData.id = id; g.add(this.hit);
    g.scale.setScalar(size); scene.add(g); this.phase = h % 100; this.path = []; this.face = 0; this.sit = 0; this.speed = 2.6;
  }
  get x() { return this.g.position.x; } get z() { return this.g.position.z; }
  at(x, z) { this.g.position.x = x; this.g.position.z = z; }
  dispose() { scene.remove(this.g); }
  step(dt, t, pose) {
    let moving = this.walking;
    if (this.path.length) {
      const [px, pz] = this.path[0], dx = px - this.x, dz = pz - this.z, d = Math.hypot(dx, dz), s = this.speed * dt;
      if (d <= s) { this.at(px, pz); this.path.shift(); } else { this.at(this.x + dx / d * s, this.z + dz / d * s); this.face = Math.atan2(dx, dz); }
      moving = true;
    } else if (this.spot) this.face = this.spot.face;
    let df = (this.face - this.g.rotation.y) % (Math.PI * 2); if (df > Math.PI) df -= Math.PI * 2; if (df < -Math.PI) df += Math.PI * 2;
    this.g.rotation.y += df * Math.min(1, dt * 11);
    const sit = !moving && this.spot?.sit && pose !== 'needs' ? 1 : 0; this.sit += (sit - this.sit) * Math.min(1, dt * 8);
    this.g.position.y = -.08 * this.sit; this.ring.position.y = .03 + .08 * this.sit;
    const p = t + this.phase, swing = moving ? Math.sin(p * this.speed * 3.6) * .65 : 0, live = calm ? 0 : 1;
    this.legs.forEach((l, i) => l.rotation.x = (i ? -1 : 1) * swing - 1.45 * this.sit);
    this.arms.forEach((a, i) => {
      let r = (i ? 1 : -1) * swing, z = 0;
      if (!moving && pose === 'working') r = -1.15 + Math.sin(p * 13 + i * 2.4) * .13 * live;
      else if (!moving && pose === 'needs' && i) { r = -2.8; z = Math.sin(p * 5) * .28 * live; }
      else if (!moving && pose === 'speak') r = -.95 + Math.sin(p * 4 + i * 1.7) * .3 * live;
      else if (!moving && this.sit > .5) r = -.55;
      a.rotation.x += (r - a.rotation.x) * Math.min(1, dt * 14); a.rotation.z = z;
    });
    this.head.rotation.x = !moving && pose === 'working' ? .12 + Math.sin(p * 1.3) * .05 * live : 0;
    this.head.rotation.y = !moving && pose !== 'working' ? Math.sin(p * .5) * .35 * live : 0;
  }
}

/* ---------- pathfinding: A* on the half-metre grid ---------- */
function nearestFree(x, z) {
  let i = gx(x), j = gz(z), best = null, bd = 1e9;
  for (let r = 0; r < 7 && !best; r++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
    const u = i + a, v = j + b; if (u < 0 || v < 0 || u >= GW || v >= GH || solid[v * GW + u]) continue;
    const d = a * a + b * b; if (d < bd) { bd = d; best = v * GW + u; }
  }
  return best;
}
function route(x0, z0, x1, z1) {
  const s = nearestFree(x0, z0), e = nearestFree(x1, z1); if (s == null || e == null) return [[x1, z1]];
  const ex = e % GW, ez = e / GW | 0, g = new Map([[s, 0]]), from = new Map(), open = [[0, s]], shut = new Set();
  const h = n => Math.hypot(n % GW - ex, (n / GW | 0) - ez);
  while (open.length) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [, n] = open.splice(bi, 1)[0]; if (n === e) break; if (shut.has(n)) continue; shut.add(n);
    const x = n % GW, z = n / GW | 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      if (!a && !b) continue; const u = x + a, v = z + b;
      if (u < 0 || v < 0 || u >= GW || v >= GH || solid[v * GW + u] || solid[z * GW + u] || solid[v * GW + x]) continue;
      const m = v * GW + u, c = g.get(n) + (a && b ? 1.414 : 1); if (c < (g.get(m) ?? 1e9)) { g.set(m, c); from.set(m, n); open.push([c + h(m), m]); }
    }
  }
  if (!from.has(e) && s !== e) return [];
  const out = []; for (let n = e; n !== undefined && n !== s; n = from.get(n)) out.unshift([(n % GW + .5) * CELL - W / 2, ((n / GW | 0) + .5) * CELL - H / 2]);
  // drop points that lie on a straight line
  return out.filter((p, i) => !i || i === out.length - 1 || (out[i + 1][0] - p[0] !== p[0] - out[i - 1][0]) || (out[i + 1][1] - p[1] !== p[1] - out[i - 1][1])).concat([[x1, z1]]);
}

/* ---------- state from the server ---------- */
let all = [], shown = [], firstLoad = true, windowDays = load('days', 7), moved = load('dept', {}), meetingId = null, selected = null;
// meetingId is a one-to-one talk. group is a meeting of several agents, kept by the server. selected === 'group' shows it.
let group = null; const inMeet = id => id === meetingId || !!group?.members.includes(id), inRoom = () => !!(meetingId || group);
const SEATS = [1, 0, 3, 4, 5], seatOf = new Map();
const staff = new Map(), monitors = new Map(), deskOf = new Map();
const deptOf = a => moved[a.id] && DEPTS[moved[a.id]] ? moved[a.id] : a.dept;
const byId = id => all.find(a => a.id === id);
$('#window').value = String(windowDays);

function assignDesks() {
  const keep = new Set(shown.map(a => a.id));
  for (const [id, s] of deskOf) if (!keep.has(id) || s.dept !== deptOf(byId(id))) deskOf.delete(id);
  const used = new Set(deskOf.values());
  const order = [...shown].sort((a, b) => (a.status === 'done') - (b.status === 'done') || b.lastAt - a.lastAt);
  for (const a of order) {
    if (deskOf.has(a.id)) continue; const room = slots[deptOf(a)];
    let s = room.find(x => !used.has(x));
    // Someone on duty always gets a desk, even if a finished agent has to give one up.
    if (!s && a.status !== 'done') { const v = [...deskOf].find(([id, d]) => d.dept === deptOf(a) && byId(id).status === 'done'); if (v) { s = v[1]; deskOf.delete(v[0]); } }
    if (s) { deskOf.set(a.id, s); used.add(s); }
  }
}
function send(p, spot, instant) {
  if (p.spot === spot) return; p.spot = spot;
  if (instant) { p.path = []; p.at(spot.x, spot.z); p.g.rotation.y = p.face = spot.face; } else p.path = route(p.x, p.z, spot.x, spot.z);
}
function placeStaff() {
  assignDesks();
  const want = new Map(), taken = new Set(), wait = [];
  if (meetingId && !shown.some(a => a.id === meetingId)) meetingId = null;
  for (const id of seatOf.keys()) if (!inMeet(id)) seatOf.delete(id);
  for (const id of group?.members ?? (meetingId ? [meetingId] : [])) if (!seatOf.has(id)) seatOf.set(id, SEATS.find(n => ![...seatOf.values()].includes(n)));
  for (const a of shown) {
    if (seatOf.has(a.id)) want.set(a.id, meetingSeats[seatOf.get(a.id)]);
    else if (a.status !== 'done') { const d = deskOf.get(a.id); if (d) want.set(a.id, d); }
    else { const s = staff.get(a.id)?.spot; if (s && loungeSpots.includes(s) && !taken.has(s)) { want.set(a.id, s); taken.add(s); } else wait.push(a); }
  }
  for (const a of wait) { const s = loungeSpots.find(x => !taken.has(x)); if (s) { want.set(a.id, s); taken.add(s); } }
  for (const [id, p] of staff) if (!want.has(id)) { p.dispose(); staff.delete(id); }
  for (const [id, spot] of want) {
    const a = byId(id); let p = staff.get(id);
    if (p && p.dept !== deptOf(a)) { const { x, z } = p; p.dispose(); p = null; staff.delete(id); p = hire(a); p.at(x, z); }
    if (!p) { p = hire(a); if (!firstLoad) p.at(-20.4, 0); }
    p.ring.material = ringMat[a.status]; send(p, spot, firstLoad);
  }
}
function hire(a) { const p = new Person(a.id, DEPTS[deptOf(a)].color, a.kind === 'subagent' ? .84 : 1); p.dept = deptOf(a); staff.set(a.id, p); return p; }

/* monitors show each agent's real recent activity */
function drawMonitors() {
  const used = new Set();
  for (const [id, s] of deskOf) {
    const a = byId(id), k = s.desk.join(); used.add(k); let m = monitors.get(k);
    if (!m) { m = screen(1.06, .62, 424, 248); m.mesh.position.set(s.desk[0], 1.29, s.desk[1] - .21); monitors.set(k, m); }
    m.mesh.visible = true; const key = id + a.status + JSON.stringify(a.recent); if (m.key === key) continue; m.key = key;
    const g = m.g, on = a.status !== 'done'; g.fillStyle = { working: '#12302c', needs: '#c2410c', idle: '#173a5e', done: '#2c3737' }[a.status]; g.fillRect(0, 0, m.w, m.h);
    g.fillStyle = on ? '#fff' : '#a9b5b3'; g.font = `600 23px ${F}`; g.fillText(fit(g, a.title, 396), 14, 32);
    g.font = '16px ui-monospace,Menlo,monospace';
    a.recent.slice(-7).forEach(([kind, text], i) => { g.fillStyle = !on ? '#7f8d8b' : a.status === 'needs' ? '#ffe2d2' : { ask: '#f3c64e', say: '#ffffff', err: '#ff9a7a', do: '#8fd0b5' }[kind]; g.fillText(fit(g, (kind === 'ask' ? '> ' : '  ') + text, 396), 14, 64 + i * 27); });
    m.tex.needsUpdate = true;
  }
  for (const [k, m] of monitors) if (!used.has(k)) { m.mesh.visible = false; m.key = ''; }
}
function drawBoard(s, title, rows, empty) {
  const key = title + JSON.stringify(rows); if (s.key === key) return; s.key = key; const g = s.g;
  g.fillStyle = '#1b2f31'; g.fillRect(0, 0, s.w, s.h); g.fillStyle = '#f3c64e'; g.font = `600 44px ${F}`; g.fillText(title, 36, 64);
  g.font = `30px ${F}`; if (!rows.length) { g.fillStyle = '#a9bab8'; g.fillText(empty, 36, 130); }
  rows.slice(0, 6).forEach(([left, mid, right, color], i) => { const y = 122 + i * 48; g.fillStyle = color ?? '#8fd0b5'; g.fillText(fit(g, left, 190), 36, y); g.fillStyle = '#fff'; g.fillText(fit(g, mid, s.w - 520), 240, y); g.fillStyle = '#a9bab8'; g.textAlign = 'right'; g.fillText(fit(g, right, 230), s.w - 36, y); g.textAlign = 'left'; });
  s.tex.needsUpdate = true;
}
const prWord = p => p.state === 'MERGED' ? 'Merged' : p.state === 'CLOSED' ? 'Closed' : p.draft ? 'Draft' : p.review === 'APPROVED' ? 'Approved' : p.review === 'CHANGES_REQUESTED' ? 'Changes asked' : p.state === 'OPEN' ? 'Open' : '';
function uniquePrs(list) { const m = new Map(); for (const a of list) for (const p of a.prs) if (!m.has(p.url)) m.set(p.url, { ...p, by: a }); return [...m.values()]; }
function drawBoards() {
  const act = shown.filter(a => a.status !== 'done').concat(shown.filter(a => a.status === 'done')).slice(0, 6);
  drawBoard(boardA, 'Who is doing what', act.map(a => [a.status === 'idle' ? 'Your turn' : STATUS[a.status], a.title, a.status === 'done' ? ago(a.lastAt) : a.project, { needs: '#ff9a6b', idle: '#8dbdf0', done: '#a9bab8' }[a.status]]), 'Nobody has worked in this period.');
  drawBoard(boardB, 'Pull requests', uniquePrs(shown).slice(0, 6).map(p => ['#' + p.number, p.prTitle ?? p.by.title, prWord(p), p.state === 'MERGED' ? '#c9a3d8' : undefined]), 'No pull requests in this period.');
  if (group) return drawGroupBoard();
  const m = meetingId && byId(meetingId), s = meetScreen, key = m ? m.id + m.action + m.status : 'none'; if (s.key === key) return; s.key = key;
  const g = s.g; g.fillStyle = m ? '#fbfaf6' : '#2a4550'; g.fillRect(0, 0, s.w, s.h);
  if (!m) { g.fillStyle = '#dfe9ea'; g.font = `600 46px ${F}`; g.fillText('No meeting right now', 50, 290); g.font = `32px ${F}`; g.fillText('Open an agent and call them in.', 50, 345); }
  else {
    g.fillStyle = '#1c2b2d'; g.font = `600 54px ${F}`; g.fillText(fit(g, m.title, s.w - 100), 50, 95); g.font = `32px ${F}`; g.fillStyle = '#566769'; g.fillText(fit(g, `${m.project}   ${STATUS[m.status]}   ${m.tools} steps   ${m.prs.length} PRs`, s.w - 100), 50, 150);
    g.fillStyle = '#1c2b2d'; g.font = `38px ${F}`; let y = 225, ln = ''; for (const w of (m.action.replace(/\*\*|`/g, '') || 'No report yet').split(/\s+/)) { if (g.measureText(ln + w).width > s.w - 100) { g.fillText(ln, 50, y); y += 52; ln = ''; } ln += w + ' '; } g.fillText(ln, 50, y);
  }
  s.tex.needsUpdate = true;
}

function drawGroupBoard() {
  const s = meetScreen, g = s.g, last = group.messages.findLast(m => m.who === 'agent' || m.who === 'you'), who = group.members.map(id => byId(id)).filter(Boolean), key = 'group' + who.map(a => a.id + a.title) + group.speaking + last?.t; if (s.key === key) return; s.key = key;
  g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, s.w, s.h); g.fillStyle = '#1c2b2d'; g.font = `600 54px ${F}`; g.fillText(`Group meeting, ${who.length} agents`, 50, 90);
  who.forEach((a, i) => { const y = 155 + i * 52; g.fillStyle = DEPTS[deptOf(a)].color; g.fillRect(50, y - 26, 26, 26); const on = group.speaking.includes(a.id); g.fillStyle = on ? '#1f8a5b' : '#1c2b2d'; g.font = `${on ? 600 : 400} 36px ${F}`; g.fillText(fit(g, a.title + (on ? ' is speaking' : ''), s.w - 160), 94, y); });
  if (last) { let y = 185 + who.length * 52, ln = ''; g.fillStyle = '#566769'; g.font = `32px ${F}`; const t = (last.who === 'you' ? 'You: ' : (byId(last.from)?.title ?? '') + ': ') + last.text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').slice(0, 400); for (const w of t.split(' ')) { if (g.measureText(ln + w).width > s.w - 100) { if (y > s.h - 70) { ln += '…'; break; } g.fillText(ln, 50, y); y += 44; ln = ''; } ln += w + ' '; } g.fillText(ln, 50, y); }
  s.tex.needsUpdate = true;
}

/* ---------- interface ---------- */
function drawCounts() {
  const n = s => shown.filter(a => a.status === s).length, c = (num, text, cls) => { const d = el('div', cls, el('b', '', String(num)), el('span', '', text)); d.title = text; return d; };
  $('#counts').replaceChildren(c(n('working'), 'working'), c(n('needs'), 'need you', n('needs') ? 'hot' : ''), c(n('idle'), 'your turn'), c(n('done'), 'finished'));
  document.title = n('needs') ? `(${n('needs')}) Agent Office` : 'Agent Office';
}
function drawRoster() {
  const rank = { needs: 0, working: 1, idle: 2, done: 3 }, root = $('#roster'), focus = document.activeElement?.dataset?.id, out = [];
  for (const [d, info] of Object.entries(DEPTS)) {
    const list = shown.filter(a => deptOf(a) === d).sort((a, b) => rank[a.status] - rank[b.status] || b.lastAt - a.lastAt);
    out.push(el('h2', '', info.name, el('span', '', String(list.length)))); if (!list.length) out.push(el('p', 'none', 'Nobody here in this period'));
    for (const a of list) {
      const b = el('button', a.id === selected ? 'on' : '', el('i', 'dot ' + a.status), el('span', 't', a.title), el('span', 's', a.status === 'done' ? `${a.project}, ${ago(a.lastAt)}` : a.status === 'idle' ? 'Finished, your turn' : a.action));
      b.dataset.id = a.id; b.title = a.title; b.onclick = () => { select(a.id); visit(a.id); }; out.push(b);
    }
  }
  const y = root.scrollTop; root.replaceChildren(...out); root.scrollTop = y; if (focus) root.querySelector(`[data-id="${CSS.escape(focus)}"]`)?.focus();
}
/* Tiny markdown: built from text nodes only, so agent output can never run as HTML. */
function md(src) {
  const root = el('div', 'md'), inline = (t, p) => { for (const s of t.split(/(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)\]>]+)/)) { if (/^\*\*.+\*\*$/.test(s)) p.append(el('b', '', s.slice(2, -2))); else if (/^`.+`$/.test(s)) p.append(el('code', '', s.slice(1, -1))); else if (/^https?:/.test(s)) p.append(link(s, s)); else p.append(s); } return p; };
  let ul = null, pre = null;
  for (const l of src.split('\n')) {
    if (/^```/.test(l)) { if (pre) pre = null; else { pre = el('pre'); root.append(pre); } ul = null; continue; }
    if (pre) { pre.append(l + '\n'); continue; }
    if (/^\s*\|/.test(l)) { let t = root.lastChild; if (!t?.rowsOf) { t = el('div', 'tbl'); t.rowsOf = el('table'); t.append(t.rowsOf); root.append(t); }
      if (!/^[\s|:-]+$/.test(l)) t.rowsOf.append(el('tr', '', ...l.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim(), el(t.rowsOf.children.length ? 'td' : 'th'))))); ul = null; continue; }
    const li = /^\s*(?:[-*]|\d+\.)\s+(.*)/.exec(l); if (li) { if (!ul) root.append(ul = el('ul')); ul.append(inline(li[1], el('li'))); continue; }
    ul = null; if (!l.trim()) continue; const h = /^#+\s+(.*)/.exec(l); root.append(h ? el('p', '', el('b', '', h[1])) : inline(l, el('p')));
  }
  return root;
}
const link = (href, text) => { const a = el('a', '', text); a.href = href; a.target = '_blank'; a.rel = 'noreferrer noopener'; return a; };
const prRow = p => el('li', '', el('span', 'pr', link(p.url, `${p.repo} #${p.number}`)), el('span', '', p.prTitle ?? '', ' ', el('span', 'tag ' + (p.state ?? ''), prWord(p))));

let panelSeq = 0, panelKey = '';
async function drawPanel(force) {
  if (selected === 'group') { if (group) return drawGroup(); selected = null; }
  const p = $('#panel'), body = $('#pbody'), a = selected && byId(selected); if (!a) { p.hidden = true; panelKey = ''; return; }
  const key = JSON.stringify(a) + meetingId + group?.members + deptOf(a); if (!force && key === panelKey) return; const same = panelKey && p.dataset.id === a.id; panelKey = key;
  const seq = ++panelSeq, r = await fetch('/api/agent/' + a.id).catch(() => null); if (seq !== panelSeq || !r?.ok) return; const d = await r.json(); if (seq !== panelSeq) return;
  const out = [], sec = (t, ...n) => out.push(el('h2', '', t), ...n), x = el('button', 'x', '✕'); x.setAttribute('aria-label', 'Close'); x.onclick = () => select(null);
  const role = a.kind === 'subagent' ? `Helper${a.agentType ? ' (' + a.agentType + ')' : ''}` : a.kind === 'external' ? a.agentType || 'External agent' : 'Main session';
  out.push(x, el('h1', '', a.title), el('div', 'meta', el('span', 'state ' + a.status, STATUS[a.status]), `, ${role}, ${ago(a.lastAt)}`));
  out.push(el('div', 'meta', [a.project, a.branch && a.branch !== 'HEAD' ? a.branch : '', a.model.replace('claude-', '')].filter(Boolean).join('  /  ')));
  const par = a.parent && byId(a.parent); if (par) { const b = el('button', '', 'Works for: ' + par.title); b.style.marginTop = '8px'; b.onclick = () => { select(par.id); visit(par.id); }; out.push(b); }
  if (a.status === 'working' || a.status === 'needs') out.push(el('div', 'now ' + a.status, el('b', '', a.status === 'needs' ? 'Waiting on you: ' : 'Now: '), a.action));
  const acts = el('div', 'acts'), btn = (t, f, cls) => { const b = el('button', cls, t); b.onclick = () => f(b); acts.append(b); };
  const inMeeting = meetingId === a.id;
  if (group?.members.includes(a.id)) { btn('Back to the meeting', () => { select('group'); walkTo(6.25, 9); }, 'main'); btn('Send back to desk', () => postMeeting('leave', { id: a.id })); }
  else if (a.kind === 'session' && inRoom() && !inMeeting) btn('Bring into this meeting', () => bring([a.id]), 'main');
  else if (staff.has(a.id)) btn(inMeeting ? 'End meeting' : a.kind === 'session' ? 'Call to meeting room to talk' : 'Call to meeting room', () => { if (inMeeting) { meetingId = null; refresh(); if (a.status === 'idle' && !a.open) postChat(a.id, 'done'); } else meet(a.id); }, inMeeting ? '' : 'main');
  if (inMeeting && a.kind === 'session') acts.append(picker('Add another agent…'));
  if (a.status === 'working' && a.office) btn('Stop', () => postChat(a.id, 'stop'));
  if (a.status === 'idle' && !a.open && !inMeeting) btn('Mark as done', () => postChat(a.id, 'done'));
  if (inMeeting) btn(showMore ? 'Back to chat' : 'Show details', () => { showMore = !showMore; drawPanel(true); });
  if (a.kind === 'session' && !a.open && a.status !== 'working') btn('Copy resume command', async b => { const q = s => `'${s.replace(/'/g, `'\\''`)}'`; try { await navigator.clipboard.writeText(`cd ${q(d.cwd)} && claude --resume ${a.id}`); b.textContent = 'Copied'; } catch { b.textContent = 'Could not copy'; } });
  const sel = el('select'); sel.setAttribute('aria-label', 'Department'); for (const [k, v] of Object.entries(DEPTS)) { const o = el('option', '', v.name); o.value = k; sel.append(o); } sel.value = deptOf(a); sel.onchange = () => { moved[a.id] = sel.value; save('dept', moved); refresh(); }; acts.append(sel); out.push(acts); const headEnd = out.length;
  if (d.problem) sec('Problem', el('div', 'now needs', d.problem));
  if (d.report) { const m = md(d.report); m.classList.add('clip'); sec(a.status === 'working' ? 'Last thing it said' : 'Report', m); }
  if (d.shots.length) sec('Screenshots it looked at', el('div', 'shots', ...d.shots.map(s => { const i = el('img'), l = link(`/api/agent/${a.id}/shot/${s.at}`, ''); i.src = l.href; i.loading = 'lazy'; i.alt = 'Screenshot from ' + hm(s.t); l.append(i); return l; })));
  if (d.prs.length) sec('Pull requests', el('ul', 'rows', ...d.prs.map(prRow)));
  const kids = all.filter(k => k.parent === a.id); if (kids.length) sec('Helpers', el('ul', 'rows', ...kids.map(k => { const b = el('button', '', k.title); b.onclick = () => { select(k.id); visit(k.id); }; return el('li', '', b, el('span', 'tag', STATUS[k.status])); })));
  if (d.prompts.length) sec(a.kind === 'subagent' ? 'Its brief' : 'What you asked', el('ul', 'rows', ...d.prompts.slice(-8).reverse().map(q => el('li', '', el('time', '', hm(q.t)), el('span', '', q.text.length > 320 ? q.text.slice(0, 320) + '…' : q.text)))));
  if (d.log.length) sec('Activity', el('ul', 'rows clip', ...d.log.map(l => el('li', '', el('time', '', hm(l.t)), el('span', l.kind, l.text)))));
  if (d.files.length) sec(`Files changed (${d.files.length})`, el('div', 'mono clip', ...d.files.map(f => el('div', '', f.replace(d.cwd + '/', '')))));
  if (a.tools) sec('Totals', el('div', 'meta', `${a.tools.toLocaleString()} steps, ${a.tokens.toLocaleString()} tokens written`, a.added || a.removed ? `, +${a.added} −${a.removed} lines` : ''));
  p.classList.toggle('meeting', inMeeting && !showMore); $('#chat').hidden = !inMeeting || showMore; if (inMeeting) drawChat();
  const more = el('div', 'more', ...out.splice(headEnd)); out.push(more);
  const y = same ? body.scrollTop : 0, inner = same ? [...p.querySelectorAll('.clip')].map(c => c.scrollTop) : []; body.replaceChildren(...out); p.dataset.id = a.id; p.hidden = false; body.scrollTop = y; [...p.querySelectorAll('.clip')].forEach((c, i) => c.scrollTop = inner[i] ?? 0);
}
/* The chat lives outside the part of the panel that is redrawn, so typing is never interrupted. */
const chats = new Map(), drafts = new Map(); let showMore = false, chatMode = 'talk', chatFor = null, chatErr = '';
const MODES = { talk: 'Just talk (no changes)', research: 'Read and search the web', work: 'Can do work' };
function meet(id) {
  const a = byId(id); meetingId = id; showMore = false; chatMode = 'talk'; refresh(); walkTo(6.25, 9);
  openChat(id).then(() => { const l = chats.get(id)?.messages.findLast(m => m.who === 'you'); if (a?.office && !a.open && l && meetingId === id) { chatMode = l.mode; drawChat(); } });
}

/* ---------- starting a new agent ---------- */
const TASKS = {
  coding: { name: 'Engineering', hint: 'Build or fix something', mode: 'work', copy: true, text: '' },
  review: { name: 'PR review', hint: 'Check a pull request', mode: 'work', text: 'Review this pull request: \nList the problems you find here, most serious first. Do not post anything on GitHub.' },
  research: { name: 'Research', hint: 'Find something out', mode: 'research', text: '' },
  ops: { name: 'QA & tickets', hint: 'Test, or work on Jira', mode: 'work', text: '' },
  meeting: { name: 'Meeting', hint: 'Talk an idea through', mode: 'talk', text: '' } };
const EXAMPLE = { coding: 'What should it build or fix?', review: '', research: 'What do you want to know?', ops: 'What should it test, or which ticket?', meeting: 'What do you want to discuss?' };
let hireForm = null;
async function openHire() {
  const d = $('#hire'); if (d.open) return; const list = await fetch('/api/projects').then(r => r.json()).catch(() => null);
  if (!hireForm) {
    const f = el('form'), radios = el('div', 'types'), F = hireForm = { f, type: 'coding', touched: false };
    const field = (label, c, id) => { c.id = id; const l = el('label', '', label); l.htmlFor = id; return el('div', 'field', l, c); };
    for (const [k, t] of Object.entries(TASKS)) { const i = el('input'); i.type = 'radio'; i.name = 'type'; i.value = k; i.checked = k === 'coding'; i.onchange = () => pick(k); radios.append(el('label', '', i, el('b', '', t.name), el('span', '', t.hint))); }
    radios.setAttribute('role', 'radiogroup'); radios.setAttribute('aria-label', 'Kind of work');
    F.project = el('select'); F.text = el('textarea'); F.text.rows = 6; F.text.oninput = () => F.touched = !!F.text.value.trim(); F.text.onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) f.requestSubmit(); };
    F.mode = el('select'); for (const [k, t] of Object.entries(MODES)) { const o = el('option', '', t); o.value = k; F.mode.append(o); }
    F.model = el('select'); for (const [k, t] of [['', 'Your default'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']]) { const o = el('option', '', t); o.value = k; F.model.append(o); }
    F.copy = el('input'); F.copy.type = 'checkbox'; F.note = el('p', 'chint'); F.err = el('p', 'cerr'); F.err.setAttribute('role', 'alert'); F.go = el('button', 'main', 'Start');
    F.trust = el('input'); F.trust.type = 'checkbox'; F.trustRow = el('label', 'check', F.trust, 'I trust this folder. Its own Claude settings and hooks may run commands.');
    F.copyRow = el('label', 'check', F.copy, 'Give it its own copy of the project (git worktree)'); F.project.onchange = () => { F.trust.checked = false; hint(); }; F.mode.onchange = F.copy.onchange = () => hint();
    const cancel = el('button', '', 'Cancel'), h = el('h1', '', 'New agent'); h.id = 'hire-t'; cancel.type = 'button'; cancel.onclick = () => d.close();
    f.append(h, radios, field('Task', F.text, 'h-text'), el('div', 'cols', field('Project', F.project, 'h-project'), field('What it may do', F.mode, 'h-mode'), field('Model', F.model, 'h-model')), F.copyRow, F.trustRow, F.note, F.err, el('div', 'crow end', cancel, F.go)); d.append(f);
    const hint = () => {
      const p = F.list?.find(x => x.path === F.project.value), work = F.mode.value === 'work'; F.copyRow.hidden = !work || !p?.git; F.trustRow.hidden = !p || p.trusted; const copy = !F.copyRow.hidden && F.copy.checked;
      F.note.textContent = !p ? '' : copy ? `It starts from the last commit on ${p.branch}, on its own branch. It gets a clone of your installed packages (.venv, node_modules), which can take half a minute. Uncommitted changes and local .env files are not in it.`
        : work ? `It can run commands and change files in ${p.name}${p.branch ? `, on ${p.branch}` : ''}. Auto mode checks each step.` + (p.open ? ` ${p.open === 1 ? 'Another session is' : p.open + ' other sessions are'} open in this folder.` : '')
        : F.mode.value === 'research' ? 'It can read files in the project and search the web, but not change anything.' : 'It can read files in the project but not change anything.';
      F.note.classList.toggle('warn', work && !copy && !!p?.open);
    };
    const pick = F.pick = k => { F.type = k; const t = TASKS[k]; if (!F.touched) F.text.value = t.text; F.text.placeholder = EXAMPLE[k]; F.mode.value = t.mode; F.copy.checked = !!t.copy; hint(); if (d.open) { F.text.focus(); if (k === 'review' && !F.touched) F.text.setSelectionRange(26, 26); } };
    f.onsubmit = async e => {
      e.preventDefault(); if (F.go.disabled) return; F.go.disabled = true; F.err.textContent = '';
      const r = await fetch('/api/new', { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-office': '1' }, body: JSON.stringify({ type: F.type, project: F.project.value, text: F.text.value, mode: F.mode.value, model: F.model.value, trust: F.trust.checked, copy: !F.copyRow.hidden && F.copy.checked }) }).catch(() => null);
      const j = await r?.json().catch(() => null); F.go.disabled = false; if (!r?.ok) { F.err.textContent = j?.error ?? 'Could not reach the office server.'; return; }
      F.text.value = ''; F.touched = false; d.close(); all = (await fetch('/api/state').then(x => x.json())).agents; refresh(); select(j.id); if (F.type === 'meeting' && !group) meet(j.id);
    };
  }
  const F = hireForm, was = F.project.value; F.list = list ?? []; F.err.textContent = list ? '' : 'Could not reach the office server.';
  const opt = p => { const o = el('option', '', p.nick ? `${p.nick} (${p.name})` : p.repo ? `${p.name} (${p.repo})` : p.name); o.value = p.path; o.title = p.path; return o; }, group = (name, l) => { const g = el('optgroup', '', ...l.map(opt)); g.label = name; return g; };
  const rest = F.list.filter(p => !p.used), groups = [...new Set(rest.map(p => p.group))].sort();
  F.trust.checked = false; F.project.replaceChildren(...[group('Used in the last 30 days', F.list.filter(p => p.used)), ...groups.map(g => group(g, rest.filter(p => p.group === g)))].filter(g => g.children.length)); if (F.list.some(p => p.path === was)) F.project.value = was;
  d.showModal(); F.pick(F.type); F.text.focus();
}
async function openChat(id) { chatErr = ''; const r = await fetch('/api/chat/' + id).catch(() => null); if (r?.ok) { chats.set(id, await r.json()); drawChat(); $('#chat textarea')?.focus({ preventScroll: true }); } }
async function postChat(id, what, data = {}) {
  const r = await fetch(`/api/chat/${id}/${what}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-office': '1' }, body: JSON.stringify(data) }).catch(() => null);
  return r?.ok ? '' : (await r?.json().catch(() => null))?.error ?? 'Could not reach the office server.';
}
/* ---------- group meetings ---------- */
async function postMeeting(what, data = {}) {
  const r = await fetch('/api/meeting/' + what, { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-office': '1' }, body: JSON.stringify(data) }).catch(() => null);
  const err = r?.ok ? '' : (await r?.json().catch(() => null))?.error ?? 'Could not reach the office server.'; if (err && what !== 'say') { const b = el('button', 'needs', err); b.onclick = () => b.remove(); $('#toasts').append(b); setTimeout(() => b.remove(), 6000); } return err;
}
// Adding someone to a one-to-one talk turns it into a group meeting with both.
async function bring(ids) { const all = meetingId ? [meetingId, ...ids] : ids; if (await postMeeting('join', { ids: all })) return; meetingId = null; select('group'); $('#chat textarea')?.focus({ preventScroll: true }); if (!(you.x > 4 && you.x < 12 && you.z > 2)) walkTo(6.25, 9); }
function picker(text) {
  const s = el('select'), first = el('option', '', text); first.value = ''; s.append(first); s.setAttribute('aria-label', 'Add an agent to the meeting');
  const can = all.filter(a => a.kind === 'session' && !inMeet(a.id)).sort((a, b) => (a.status === 'done') - (b.status === 'done') || b.lastAt - a.lastAt), add = (name, l) => { if (!l.length) return; const g = el('optgroup', '', ...l.map(a => { const o = el('option', '', `${a.title.slice(0, 48)} (${a.project})`); o.value = a.id; return o; })); g.label = name; s.append(g); };
  add('Here now', can.filter(a => a.status !== 'done')); add('Off duty', can.filter(a => a.status === 'done').slice(0, 40)); s.onchange = () => { const id = s.value; s.value = ''; if (id) bring([id]); }; return s;
}
let gMode = 'talk', gOrder = 'turn', gTo = '', gErr = '', gKey = '';
function drawGroup() {
  panelSeq++; // drop any agent details still loading
  const p = $('#panel'), body = $('#pbody'), root = $('#chat'), mem = group.members.map(id => byId(id)).filter(Boolean); p.hidden = false; p.classList.add('meeting', 'group'); root.hidden = false; panelKey = ''; p.dataset.id = 'group';
  const nm = id => byId(id)?.title ?? 'Someone who left', key = JSON.stringify(mem.map(a => [a.id, a.title, a.project, deptOf(a)])) + group.speaking + group.members.length + all.length;
  if (gKey !== key || !body.querySelector('.people')) {
    gKey = key; const x = el('button', 'x', '✕'), end = el('button', '', 'End meeting'), copy = el('button', '', 'Copy notes'); x.setAttribute('aria-label', 'Close'); x.onclick = () => select(null); end.onclick = () => { postMeeting('end'); };
    copy.onclick = async () => { const t = group.messages.filter(m => m.who === 'you' || m.who === 'agent').map(m => `${m.who === 'you' ? 'You' : nm(m.from)}:\n${m.text}`).join('\n\n'); try { await navigator.clipboard.writeText(t); copy.textContent = 'Copied'; } catch { copy.textContent = 'Could not copy'; } setTimeout(() => copy.textContent = 'Copy notes', 2000); };
    const people = el('ul', 'people', ...mem.map(a => { const i = el('i'), b = el('button', '', a.title), out = el('button', 'out', '✕'); i.style.background = DEPTS[deptOf(a)].color; b.title = 'Show details'; b.onclick = () => select(a.id); out.setAttribute('aria-label', `Send ${a.title} back to their desk`); out.onclick = () => postMeeting('leave', { id: a.id }); return el('li', group.speaking.includes(a.id) ? 'on' : '', i, b, el('span', 'tag', group.speaking.includes(a.id) ? 'speaking' : a.project), out); }));
    const acts = el('div', 'acts', end, copy); if (mem.length < 5) acts.prepend(picker('Add an agent…')); body.replaceChildren(x, el('h1', '', 'Group meeting'), people, acts);
  }
  if (chatFor !== 'group') {
    chatFor = 'group'; const ta = el('textarea'), err = el('p', 'cerr'), to = el('select', 'to'), mode = el('select', 'mode'), order = el('select', 'order'), go = el('button', 'main go', 'Send'), stop = el('button', 'stop', 'Stop'), more = el('button', 'again', 'Let them discuss');
    const form = el('form', '', ta, el('div', 'crow three', to, order, mode), el('div', 'crow end', more, stop, go)); err.setAttribute('role', 'alert'); ta.rows = 3; ta.placeholder = 'Ask the room…'; ta.setAttribute('aria-label', 'Message to the meeting'); ta.value = drafts.get('group') ?? ''; ta.oninput = () => drafts.set('group', ta.value);
    for (const [s, l, os] of [[mode, 'What they may do', { talk: 'Just talk', research: 'Read + web', work: 'Can do work' }], [order, 'How they answer', { turn: 'In turn', once: 'All at once' }]]) { s.setAttribute('aria-label', l); for (const [v, t] of Object.entries(os)) { const o = el('option', '', t); o.value = v; s.append(o); } }
    to.setAttribute('aria-label', 'Who should answer'); to.onchange = () => { gTo = to.value; drawGroup(); }; mode.onchange = () => { gMode = mode.value; drawGroup(); }; order.onchange = () => { gOrder = order.value; drawGroup(); };
    more.type = stop.type = 'button'; stop.onclick = () => postMeeting('stop'); more.title = 'One more round: each agent responds to what the others said'; more.onclick = async () => { gErr = await postMeeting('say', { discuss: true, mode: gMode === 'work' ? 'talk' : gMode, order: 'turn' }); if (group && selected === 'group') drawGroup(); };
    ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } else if (e.key === 'Escape') ta.blur(); };
    form.onsubmit = async e => { e.preventDefault(); const text = ta.value.trim(); if (!text || go.disabled) return; go.disabled = true; gErr = await postMeeting('say', { text, to: gTo || undefined, mode: gMode, order: gOrder }); if (!gErr) { drafts.delete('group'); ta.value = ''; } if (group && selected === 'group') drawGroup(); };
    root.replaceChildren(el('div', 'clog'), el('p', 'chint'), err, form);
  }
  const log = root.querySelector('.clog'), q = c => root.querySelector(c), atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60, busy = group.busy;
  if (gTo && !group.members.includes(gTo)) gTo = ''; if (!gTo && gMode === 'work' || gTo && byId(gTo)?.open && gMode === 'work') gMode = 'talk';
  const say = (id, node) => { const h = el('div', 'from', nm(id)); if (byId(id)) h.style.color = `color-mix(in srgb, ${DEPTS[deptOf(byId(id))].color} 75%, black)`; return el('div', 'msg agent', h, node); };
  const kids = group.messages.map(m => m.who === 'agent' ? say(m.from, md(m.text)) : m.who === 'you' ? el('div', 'msg you', ...(m.to ? [el('div', 'from', 'To ' + nm(m.to))] : []), m.text) : el('div', 'msg ' + m.who, m.from ? `${nm(m.from)}: ${m.text}` : m.text));
  if (!group.messages.some(m => m.who === 'you')) kids.push(el('p', 'meta', 'Everyone keeps the memory of their own work and hears what is said here.'));
  for (const id of group.speaking) { const c = chats.get(id); kids.push(say(id, c?.partial ? md(c.partial) : el('span', 'meta', (c?.step || 'Thinking') + '…'))); }
  log.replaceChildren(...kids); if (atEnd || log.count !== group.messages.length && log.count === undefined) log.scrollTop = log.scrollHeight; log.count = group.messages.length;
  const tk = group.members.join(); if (q('.to').key !== tk) { q('.to').key = tk; const o0 = el('option', '', 'Everyone'); o0.value = ''; q('.to').replaceChildren(o0, ...mem.map(a => { const o = el('option', '', a.title); o.value = a.id; return o; })); }
  q('.to').value = gTo; q('.mode').value = gMode; q('.mode').options[2].disabled = !gTo || !!byId(gTo)?.open; q('.order').value = gOrder; q('.order').disabled = busy || !!gTo; q('.to').disabled = q('.mode').disabled = q('.go').disabled = busy; q('.stop').hidden = !busy; q('.again').hidden = busy || mem.length < 2 || !group.messages.some(m => m.who === 'agent'); q('.cerr').textContent = gErr;
  const opened = mem.filter(a => a.open).length;
  q('.chint').textContent = (gMode === 'work' ? `Only ${nm(gTo)} answers. It can run commands and change files in ${byId(gTo)?.project}.` : (gTo ? 'Only one agent answers, but the others will hear it. ' : gOrder === 'turn' ? `All ${mem.length} answer, each hearing the ones before. ` : `All ${mem.length} answer at the same time, without hearing each other this round. `) + (gMode === 'research' ? 'They can read files and search the web.' : 'They can read files but not change anything.')) + (opened ? ` ${opened === 1 ? 'One is' : opened + ' are'} open in a terminal, so a copy answers.` : '');
}
function drawChat() {
  if (selected !== meetingId) return;
  const a = meetingId && byId(meetingId), root = $('#chat'); if (!a) return;
  if (a.kind !== 'session') { chatFor = null; const par = a.parent && byId(a.parent); root.replaceChildren(el('p', 'meta', a.kind === 'subagent' ? 'Helpers report to the session that started them and cannot be messaged.' + (par ? ' Open “' + par.title + '” to talk to it.' : '') : 'Only Claude Code sessions can be messaged.')); return; }
  if (chatFor !== a.id) {
    chatFor = a.id; const id = a.id, ta = el('textarea'), err = el('p', 'cerr'), mode = el('select'), go = el('button', 'main', 'Send'), stop = el('button', '', 'Stop'), form = el('form', '', ta, el('div', 'crow', mode, stop, go));
    err.setAttribute('role', 'alert'); ta.rows = 3; ta.value = drafts.get(id) ?? ''; ta.placeholder = 'Ask about its work…'; ta.setAttribute('aria-label', 'Message'); ta.oninput = () => drafts.set(id, ta.value);
    for (const [v, t] of Object.entries(MODES)) { const o = el('option', '', t); o.value = v; mode.append(o); } mode.setAttribute('aria-label', 'What it may do'); mode.onchange = () => { chatMode = mode.value; drawChat(); };
    stop.type = 'button'; stop.onclick = () => postChat(id, 'stop');
    ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } else if (e.key === 'Escape') ta.blur(); };
    form.onsubmit = async e => { e.preventDefault(); const text = ta.value.trim(); if (!text || go.disabled) return; go.disabled = true; chatErr = await postChat(id, 'send', { text, mode: chatMode }); if (!chatErr) { drafts.delete(id); if (chatFor === id) ta.value = ''; } drawChat(); };
    root.replaceChildren(el('div', 'clog'), el('p', 'chint'), err, form);
  }
  const c = chats.get(a.id) ?? { messages: [], busy: false }, log = root.querySelector('.clog'), asked = c.messages.findLast(m => m.who === 'you'), open = a.open, can = { work: `It can run commands and change files in ${a.project}. Auto mode checks each step.`, research: 'It can read files and search the web, but not change anything.', talk: 'It can read files but not change anything.' }[chatMode], atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (open && chatMode === 'work') chatMode = 'talk';
  const msg = m => { const d = el('div', 'msg ' + m.who, m.who === 'agent' ? md(m.text) : m.text); return d; }, kids = c.messages.map(msg);
  if (!kids.length) kids.push(el('p', 'meta', 'It remembers the whole session. Ask what it did, why, or what is left.'));
  if (c.busy) kids.push(el('div', 'msg agent', c.partial ? md(c.partial) : el('span', 'meta', (c.step || 'Thinking') + '…')), ...(c.partial && c.step !== 'Replying' ? [el('div', 'msg note', c.step + '…')] : []));
  log.replaceChildren(...kids); if (atEnd || c.busy !== log.wasBusy) log.scrollTop = log.scrollHeight; log.wasBusy = c.busy;
  const [mode, stop, go] = root.querySelectorAll('.crow > *'); mode.value = chatMode; mode.options[2].disabled = !!open; mode.disabled = c.busy; stop.hidden = !c.busy; go.disabled = c.busy; root.querySelector('.cerr').textContent = chatErr;
  root.querySelector('.chint').textContent = open ? 'This session is open in a terminal, so a copy of it answers. The open one will not see this chat.' : asked?.copy ? 'You are talking to a copy, made while the session was open. ' + can : can;
}
function select(id) { selected = id; panelSeq++; if (id !== 'group') $('#panel').classList.remove('group'); drawPanel(true); drawRoster(); }

function openReport() {
  const d = $('#report'), close = el('button', '', 'Close'); close.onclick = () => d.close();
  const prs = uniquePrs(shown), merged = prs.filter(p => p.state === 'MERGED').length, main = shown.filter(a => a.kind !== 'subagent');
  const out = [el('header', '', el('div', '', el('h1', '', 'Work report'), el('p', 'meta', `${$('#window').selectedOptions[0].text}: ${main.length} sessions, ${shown.length - main.length} helpers, ${prs.length} pull requests, ${merged} merged`)), close)];
  let day = ''; for (const a of main) {
    const k = new Date(a.lastAt).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); if (k !== day) out.push(el('h3', '', day = k));
    const t = el('button', '', a.title); t.onclick = () => { d.close(); select(a.id); visit(a.id); };
    out.push(el('div', 'job', el('span', 'meta', hm(a.lastAt)), el('div', '', t, el('div', 'meta', el('span', 'state ' + a.status, STATUS[a.status]), `, ${DEPTS[deptOf(a)].name}, ${a.project}`), el('p', '', a.action.replace(/\*\*|`/g, ''))), el('div', '', ...a.prs.slice(0, 5).map(p => el('div', '', link(p.url, '#' + p.number), ' ', el('span', 'tag ' + (p.state ?? ''), prWord(p)))))));
  }
  if (!main.length) out.push(el('p', '', 'No sessions in this period. Choose a longer one at the top of the page.'));
  d.replaceChildren(...out); d.showModal();
}
function toast(a, text) { const b = el('button', a.status, el('b', '', a.title), ' ', text); b.onclick = () => { select(a.id); visit(a.id); b.remove(); }; $('#toasts').append(b); setTimeout(() => b.remove(), 9000); }

function refresh() {
  const cut = Date.now() - windowDays * 86400e3; shown = all.filter(a => a.status !== 'done' || a.lastAt > cut || a.id === selected || inMeet(a.id));
  placeStaff(); drawMonitors(); drawBoards(); drawCounts(); drawRoster(); drawPanel();
}
const es = new EventSource('/api/events');
es.onmessage = e => {
  const old = new Map(all.map(a => [a.id, a.status])); all = JSON.parse(e.data).agents; refresh();
  if (!firstLoad) for (const a of all) { const o = old.get(a.id); if (o === a.status) continue; if (a.status === 'needs') toast(a, 'needs you'); else if (o === 'working' && inMeet(a.id)) continue; else if (o === 'working') toast(a, a.kind === 'subagent' ? 'handed in its work' : a.status === 'done' ? 'finished' : 'finished, your turn'); else if (!o && a.status === 'working') toast(a, 'started work'); }
  firstLoad = false; $('#loading').hidden = true;
};
es.addEventListener('chat', e => { const { id, chat } = JSON.parse(e.data); chats.set(id, chat); if (id === meetingId) drawChat(); else if (selected === 'group' && group?.speaking.includes(id)) drawGroup(); });
es.addEventListener('meeting', e => {
  const was = group, first = was === null && !es.met; es.met = true; group = JSON.parse(e.data); if (group) meetingId = null;
  $('#btn-meet').hidden = !group; if (group) $('#btn-meet').textContent = `Meeting (${group.members.length})`;
  if (!group && selected === 'group') { selected = null; chatFor = null; $('#panel').classList.remove('group', 'meeting'); }
  if (was && !group) { const b = el('button', '', 'Meeting over.' + (was.messages.some(m => m.who === 'agent') ? ' Notes are saved in ~/.agent-office/meetings.' : '')); b.onclick = () => b.remove(); $('#toasts').append(b); setTimeout(() => b.remove(), 6000); }
  if (all.length) refresh(); else if (first && group) selected = 'group';
});
$('#btn-meet').onclick = () => { select('group'); $('#chat textarea')?.focus({ preventScroll: true }); walkTo(6.25, 9); };
es.onerror = () => { if (firstLoad) $('#loading').textContent = 'Waiting for the office server. Run npm start in the agent-office folder.'; else if (!$('#off')) { const d = el('button', '', 'Lost the office server. Reconnecting…'); d.id = 'off'; $('#toasts').append(d); } };
es.onopen = () => $('#off')?.remove();
$('#window').onchange = e => { windowDays = +e.target.value; save('days', windowDays); refresh(); e.target.blur(); };
$('#btn-report').onclick = openReport; $('#btn-new').onclick = openHire; $('#btn-map').onclick = () => setMap(!overview);

/* ---------- you: movement and camera ---------- */
const you = new Person('you', '#f7f5ee'); you.at(-9, 0); you.ring.material = ringMat.you; you.speed = 5; you.hit.visible = false;
let overview = true, yaw = 0, pitch = .66, dist = 11, follow = null; const keys = new Set(), focus = new THREE.Vector3(0, 0, 0), cam = { yaw: 0, pitch: 1.02, dist: 50 };
function setMap(v) { overview = v; $('#btn-map').textContent = v ? 'Walk around' : 'Overview'; } setMap(true);
function walkTo(x, z) { you.path = route(you.x, you.z, x, z); follow = null; setMap(false); }
function visit(id) { const s = staff.get(id)?.spot ?? deskOf.get(id); if (s) { walkTo(s.x + 1.1, s.z + .5); } }
const typing = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || $('#report').open || $('#hire').open;
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return; const k = e.key.toLowerCase();
  if (/^(w|a|s|d|arrow.*)$/.test(k) && !(k.startsWith('arrow') && e.target.closest?.('#panel,#roster'))) { keys.add(k); you.path = []; if (overview) setMap(false); e.preventDefault(); }
  else if (k === 'shift') keys.add(k); else if (k === 'e' && near) select(near); else if (k === 'm') setMap(!overview); else if (k === 'r') openReport(); else if (k === 'n') { e.preventDefault(); openHire(); } else if (k === 'escape') select(null);
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase())); addEventListener('blur', () => keys.clear());
const cv = $('#view'), ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let drag = null;
cv.onpointerdown = e => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; cv.setPointerCapture(e.pointerId); document.activeElement?.blur(); };
cv.onpointermove = e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; if (drag.moved > 5) { yaw -= dx * .005; pitch = Math.min(1.45, Math.max(.3, pitch + dy * .004)); } };
cv.onpointerup = e => {
  const d = drag; drag = null; if (!d || d.moved > 5) return; ptr.set(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2); ray.setFromCamera(ptr, camera);
  const hit = ray.intersectObjects([...staff.values()].map(p => p.hit))[0]; if (hit) { select(hit.object.userData.id); if (!overview) visit(hit.object.userData.id); return; }
  const m = ray.intersectObjects([...monitors.values()].filter(x => x.mesh.visible).map(x => x.mesh))[0]; if (m) { const id = [...deskOf].find(([, s]) => monitors.get(s.desk.join())?.mesh === m.object)?.[0]; if (id) return select(id); }
  const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3()); if (p && Math.abs(p.x) < W / 2 && Math.abs(p.z) < H / 2) { you.path = route(you.x, you.z, p.x, p.z); }
};
cv.addEventListener('wheel', e => { e.preventDefault(); if (overview && e.deltaY < 0) { setMap(false); dist = 24; } else dist = Math.min(34, Math.max(4.5, dist * (1 + e.deltaY * .0012))); }, { passive: false });
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); } addEventListener('resize', resize); resize();

/* ---------- floating labels ---------- */
const labels = new Map(), v3 = new THREE.Vector3(); let near = null;
function label(id, cls, title, sub, p, y) {
  let l = labels.get(id); if (!l) { l = { e: el('div', 'label', el('div')), key: '' }; $('#labels').append(l.e); labels.set(id, l); }
  const key = cls + title + sub; if (l.key !== key) { l.key = key; l.e.className = 'label ' + cls; l.e.firstChild.replaceChildren(el('b', '', title), ...(sub ? [el('span', '', sub)] : [])); l.w = 0; }
  v3.set(p.x, y, p.z).project(camera); l.on = v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1; l.e.style.display = l.on ? '' : 'none'; if (l.on) { l.x = (v3.x + 1) / 2 * innerWidth; l.y = (1 - v3.y) / 2 * innerHeight; if (!l.w) { l.w = l.e.firstChild.offsetWidth; l.h = l.e.firstChild.offsetHeight; } } l.seen = true;
}
function drawLabels() {
  for (const l of labels.values()) l.seen = false;
  for (const [id, p] of staff) {
    const a = byId(id); if (!a) continue; const d = Math.hypot(p.x - you.x, p.z - you.z), close = !overview && d < 3.2, live = a.status !== 'done';
    if (live || close && id === near || id === selected) label(id, a.status, a.title, group?.speaking.includes(id) ? 'Speaking' : group?.members.includes(id) ? '' : a.status === 'working' || a.status === 'needs' ? a.action : a.status === 'idle' ? 'Finished, your turn' : '', p, 1.85);
  }
  label('you', 'you', 'You', '', you, 1.75); for (const [id, l] of labels) if (!l.seen) { l.e.remove(); labels.delete(id); }
  // stack labels that would cover each other, lowest on screen first
  const put = []; for (const l of [...labels.values()].filter(l => l.on).sort((a, b) => b.y - a.y)) {
    let y = l.y; for (let n = 0, hit = true; hit && n < 12; n++) { hit = false; for (const q of put) if (Math.abs(q.x - l.x) < (q.w + l.w) / 2 + 3 && y > q.t - 3 && y - l.h < q.y + 3) { y = q.t - 4; hit = true; } }
    put.push({ x: l.x, w: l.w, y, t: y - l.h }); l.off = (l.off ?? 0) + (y - l.y - (l.off ?? 0)) * .25; l.e.style.transform = `translate(${l.x}px,${l.y + l.off}px)`;
  }
}

/* ---------- main loop ---------- */
let prev = performance.now(), shift = 0;
function frame(now) {
  const dt = Math.min(.05, (now - prev) / 1000), t = now / 1000; prev = now;
  const f = (keys.has('w') || keys.has('arrowup')) - (keys.has('s') || keys.has('arrowdown')), r = (keys.has('d') || keys.has('arrowright')) - (keys.has('a') || keys.has('arrowleft'));
  you.speed = keys.has('shift') ? 8 : 4.6; you.walking = false;
  if (f || r) {
    const n = Math.hypot(f, r), dx = (-Math.sin(yaw) * f + Math.cos(yaw) * r) / n * you.speed * dt, dz = (-Math.cos(yaw) * f - Math.sin(yaw) * r) / n * you.speed * dt;
    const stuck = isSolid(you.x, you.z); if (stuck || !isSolid(you.x + dx, you.z)) you.at(Math.min(21.6, Math.max(-21.6, you.x + dx)), you.z); if (stuck || !isSolid(you.x, you.z + dz)) you.at(you.x, Math.min(14.6, Math.max(-14.6, you.z + dz)));
    you.face = Math.atan2(dx, dz); you.walking = true;
  }
  you.step(dt, t, 'you'); near = null; let nd = 2.3;
  for (const [id, p] of staff) { const a = byId(id); p.step(dt, t, group?.speaking.includes(id) ? 'speak' : inMeet(id) ? 'talk' : a?.status); const d = Math.hypot(p.x - you.x, p.z - you.z); if (d < nd) { nd = d; near = id; } }
  const pr = $('#prompt'), show = near && !overview && near !== selected && !inMeet(near); pr.hidden = !show; if (show && pr.dataset.id !== near) { pr.dataset.id = near; pr.replaceChildren(el('b', '', 'E'), 'Talk to ' + byId(near).title); }
  const k = calm ? 1 : 1 - Math.exp(-dt * 6);
  // keep the view centred in the part of the window the side panels leave free
  const left = innerWidth > 900 ? 266 : 0, right = !$('#panel').hidden && innerWidth > 560 ? (selected === 'group' ? 484 : 424) : 0, want = (right - left) / 2;
  shift += (want - shift) * k; camera.setViewOffset(innerWidth, innerHeight, shift, 0, innerWidth, innerHeight);
  const aspect = Math.min(1, (innerWidth - left - right) / innerHeight / 1.62);
  const go = overview ? { x: 0, y: 0, z: .5, yaw: 0, pitch: 1.02, dist: 48 / aspect } : { x: you.x, y: .9, z: you.z, yaw, pitch, dist };
  if (!overview && inRoom() && !drag && !you.path.length && !you.walking && you.x > 4 && you.x < 12 && you.z > 2) Object.assign(go, { x: 8, y: 1.5, z: 6.4, yaw: 0, pitch: group ? .38 : .3, dist: group ? 14.5 : 11 });
  focus.x += (go.x - focus.x) * k; focus.y += (go.y - focus.y) * k; focus.z += (go.z - focus.z) * k; cam.yaw += (go.yaw - cam.yaw) * k; cam.pitch += (go.pitch - cam.pitch) * k; cam.dist += (go.dist - cam.dist) * k;
  camera.position.set(focus.x + Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, focus.y + Math.sin(cam.pitch) * cam.dist, focus.z + Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist); camera.lookAt(focus); camera.updateMatrixWorld();
  drawLabels(); renderer.render(scene, camera); requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => { if (all.length) { drawBoards(); drawRoster(); } }, 60e3);
