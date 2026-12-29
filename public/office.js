import * as THREE from 'three';
import { Sound } from '/sound.js';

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
const sound = new Sound(); // set up further down
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('office.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem('office.' + k, JSON.stringify(v));

/* ---------- floor plan (metres) ---------- */
const W = 44, H = 30;
const ROOMS = {
  coding: { x0: -22, x1: 4, z0: -15, z1: -2, door: [-9, 3], wallZ: -2, cols: [-19.5, -16, -12.5, -9, -5.5, -2, 1.5], rows: [-12.4, -8.8, -5.3], floor: '#6fa39a', edge: '#2f6f69' },
  review: { x0: 4, x1: 22, z0: -15, z1: -2, door: [13, 3], wallZ: -2, cols: [6.4, 9.7, 13, 16.3, 19.6], rows: [-12.4, -8.8, -5.3], floor: '#e0ae5a', edge: '#a86f1c' },
  research: { x0: -22, x1: -8, z0: 2, z1: 15, door: [-15, 3], wallZ: 2, cols: [-19.9, -16.6, -13.3, -10], rows: [5.6, 9, 12.4], floor: '#a283b3', edge: '#65407a' },
  ops: { x0: -8, x1: 4, z0: 2, z1: 15, door: [-2, 3], wallZ: 2, cols: [-5.8, -2, 1.8], rows: [5.6, 9, 12.4], floor: '#cf7f62', edge: '#8f3c26' },
  meeting: { x0: 4, x1: 12, z0: 2, z1: 15, door: [10.6, 2], wallZ: 2, floor: '#7f95ab', edge: '#3f5872', name: 'Meeting room', color: '#46607a' },
  lounge: { x0: 12, x1: 22, z0: 2, z1: 15, door: [17, 3], wallZ: 2, floor: '#d9cfae', edge: '#6d6a45', name: 'Lounge', color: '#6d6a45' } };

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
const scene = new THREE.Scene(); scene.background = new THREE.Color('#3b4668'); scene.fog = new THREE.Fog('#3b4668', 62, 125);
const camera = new THREE.PerspectiveCamera(42, 1, .1, 200);
scene.add(new THREE.HemisphereLight('#ffe6cc', '#7a5a4a', 1.55));
const sun = new THREE.DirectionalLight('#ffc98f', 1.9); sun.position.set(-20, 32, 16); sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -.0004; sun.shadow.normalBias = .04;
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 26, bottom: -26, near: 1, far: 80 }); scene.add(sun);

/* Every static box goes into one instanced mesh, so the whole building is a single draw call. */
const boxes = [];
const box = (x, y, z, w, h, d, color, ry = 0) => boxes.push([x, y + h / 2, z, w, h, d, color, ry]);
const balls = [], glows = []; // soft round things, and things that give light
const ball = (x, y, z, r, color, sy = 1) => balls.push([x, y, z, r, r * sy, r, color, 0]), glow = (x, y, z, w, h, d, color) => glows.push([x, y, z, w, h, d, color, 0]);
const lampLight = (x, y, z, power = 14, far = 9, color = '#ffb866') => { const l = new THREE.PointLight(color, power, far, 1.6); l.position.set(x, y, z); scene.add(l); return l; };
function bakeBoxes() {
  for (const [list, g, m] of [[balls, new THREE.SphereGeometry(1, 14, 10), new THREE.MeshLambertMaterial()], [glows, new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial()]]) {
    const im = new THREE.InstancedMesh(g, m, list.length), o = new THREE.Object3D(), c = new THREE.Color();
    list.forEach(([x, y, z, w, h, d, color], i) => { o.position.set(x, y, z); o.scale.set(w, h, d); o.updateMatrix(); im.setMatrixAt(i, o.matrix); im.setColorAt(i, c.set(color)); });
    im.castShadow = im.receiveShadow = list === balls; im.frustumCulled = false; scene.add(im);
  }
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
const WALL = '#f3dcc0', CAP = '#6b4a3a', WOOD = '#c98f58', PLANK = ['#b98255', '#c18a5c', '#b07a4e', '#c79263', '#ba8558'];
box(0, -.6, 0, W + 1.2, .5, H + 1.2, '#5a4038'); box(0, -.14, 0, W, .1, H, '#8a5f40');
for (let z = -14.75; z < 15; z += .5) for (let x = -22 - hash('p' + z) % 30 / 10; x < 22; x += 3.2) { const a = Math.max(-22, x), b = Math.min(22, x + 3.17); if (b - a > .1) box((a + b) / 2, -.06, z, b - a, .06, .475, PLANK[hash('q' + x + z) % 5]); }
box(0, -.75, 0, 150, .1, 150, '#4b6a56'); // the garden, with trees behind and beside the house
for (let i = 0; i < 46; i++) { const h = hash('tree' + i), back = i < 26, x = back ? -40 + i * 3.2 + h % 10 / 8 : (i % 2 ? 1 : -1) * (27 + h % 13), z = back ? -20 - h % 14 : -16 + (i - 26) * 1.9, k = .8 + h % 7 / 8, g = ['#3f6b52', '#4c7a58', '#5a8a5c', '#c9793f'][h % 4]; box(x, -.7, z, .4 * k, 1.5 * k, .4 * k, '#5b4034'); ball(x, 1.8 * k, z, 1.35 * k, g); ball(x + .7 * k, 1.3 * k, z + .3, .9 * k, g); ball(x - .6 * k, 2.4 * k, z, .85 * k, g); }
const wallX = (x0, x1, z, h = 1.1, solidWall = true) => { if (x1 - x0 < .05) return; box((x0 + x1) / 2, 0, z, x1 - x0, h, .16, WALL); box((x0 + x1) / 2, h, z, x1 - x0, .06, .2, CAP); if (solidWall) block(x0, z - .08, x1, z + .08); };
const wallZ = (x, z0, z1, h = 1.1) => { box(x, 0, (z0 + z1) / 2, .16, h, z1 - z0, WALL); box(x, h, (z0 + z1) / 2, .2, .06, z1 - z0, CAP); block(x - .08, z0, x + .08, z1); };
wallX(-22, 22, -15, 3.4); wallX(-22, 22, 15, .5); wallZ(-22, -15, 15, 1.1); wallZ(22, -15, 15, 1.1);
wallZ(4, -15, -2); wallZ(-8, 2, 15); wallZ(4, 2, 15); wallZ(12, 2, 15);
const slots = {};
for (const [id, r] of Object.entries(ROOMS)) {
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2, rw = r.x1 - r.x0 - 1.5, rd = r.z1 - r.z0 - 1.7;
  if (id !== 'lounge') { box(cx, 0, cz, rw, .015, rd, r.edge); box(cx, .012, cz, rw - .5, .012, rd - .5, '#f6e3c5'); box(cx, .02, cz, rw - .75, .012, rd - .75, r.floor); }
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
    if (h % 5 === 1) { box(x - .74, .79, z - .2, .16, .03, .16, CAP); box(x - .74, .82, z - .2, .03, .3, .03, CAP); glow(x - .74, 1.16, z - .2, .11, .08, .11, '#ffd58a'); }
    else if (h % 3 === 0) box(x - .75, .79, z - .05, .11, .13, .11, ['#c2410c', '#2563a8', '#f3c64e'][h % 7 % 3]);
    if (h % 4 === 1) { box(x + .76, .79, z - .15, .16, .14, .16, '#a8573a'); box(x + .76, .93, z - .15, .22, .22, .22, '#4d8a55'); }
    if (h % 4 === 2) box(x - .72, .79, z + .05, .28, .06 + h % 5 * .02, .36, '#f5f2e8', .15);
    box(x, .42, z + .95, .52, .08, .5, color); box(x, .5, z + 1.2, .5, .5, .07, color); box(x, .06, z + .95, .07, .36, .07, CAP); box(x, 0, z + .95, .44, .06, .44, CAP);
    block(x - .95, z - .42, x + .95, z + .42);
    slots[id].push({ dept: id, x, z: z + .92, desk: [x, z], face: Math.PI, sit: true });
  }
}
const plant = (x, z, s = 1) => { box(x, 0, z, .5 * s, .4 * s, .5 * s, '#c4683f'); box(x, .4 * s, z, .56 * s, .07 * s, .56 * s, '#d67d50'); box(x, .45 * s, z, .1, .35 * s, .1, '#7b5a3a'); for (const [a, b, c, k] of [[0, 1, 0, .34], [.22, .82, .08, .24], [-.22, .85, -.06, .25], [.04, .8, .22, .22], [-.02, 1.28, 0, .22]]) ball(x + a * s, b * s, z + c * s, k * s, ['#5d9a5b', '#6fae66', '#4c8650'][hash('l' + a + x) % 3]); block(x - .3 * s, z - .3 * s, x + .3 * s, z + .3 * s); };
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

/* cosy extras */
const loungeFire = [];
{ // windows with an evening sky on the back wall
  for (const x of [-20, -16.2, -1.6, 1.9, 6.2, 20.1]) {
    const w = 1.9, s = screen(w, 1.5, 190, 150), g = s.g, sky = g.createLinearGradient(0, 0, 0, 150); sky.addColorStop(0, '#2f3f78'); sky.addColorStop(.55, '#c0648a'); sky.addColorStop(1, '#ffb45e'); g.fillStyle = sky; g.fillRect(0, 0, 190, 150);
    g.fillStyle = '#fff6da'; for (let i = 0; i < 9; i++) g.fillRect(hash('s' + i + x) % 190, hash('t' + i + x) % 60, 2, 2); g.fillStyle = '#4a4470'; g.beginPath(); g.moveTo(0, 150); for (let i = 0; i <= 190; i += 19) g.lineTo(i, 112 + hash('m' + i + x) % 26); g.lineTo(190, 150); g.fill();
    s.mesh.position.set(x, 1.95, -14.9); for (const [dx, dy, bw, bh] of [[0, .78, w + .2, .1], [0, -.82, w + .35, .12], [-w / 2, 0, .1, 1.6], [w / 2, 0, .1, 1.6], [0, 0, .05, 1.5], [0, 0, w, .05]]) box(x + dx, 1.95 + dy - bh / 2, -14.87, bw, bh, .1, '#8a5a3c');
    for (const e of [-1, 1]) box(x + e * (w / 2 + .17), 1.05, -14.82, .3, 1.85, .1, '#c8573d');
  }
  // fairy lights along the back wall and over the hall
  const string = (x0, x1, y, z, n, sag) => { const parts = Math.round((x1 - x0) / 3.6); for (let p = 0; p < parts; p++) for (let i = 0; i < n; i++) { const u = i / n, x = x0 + (p + u) * (x1 - x0) / parts; glow(x, y - Math.sin(u * Math.PI) * sag, z, .055, .07, .055, ['#ffdf9a', '#ffc36b', '#ffe9bd', '#ff9d73'][(i + p) % 4]); } };
  string(-21.8, 21.8, 3.32, -14.8, 9, .3); for (const [a, b] of [[-21.8, -10.6], [-7.4, 11.4], [14.6, 21.8]]) string(a, b, 1.55, -2, 8, .22); for (const [a, b] of [[-21.8, -16.6], [-13.4, -3.6], [-.4, 4.4], [18.6, 21.8]]) string(a, b, 1.55, 2, 8, .22);
  for (const [a, b] of [[-21.8, -10.6], [-7.4, 11.4], [14.6, 21.8]]) for (let i = 0, n = Math.round((b - a) / 3.6); i <= n; i++) box(a + i * (b - a) / n, 1.1, -2, .05, .5, .05, CAP);
  for (const [a, b] of [[-21.8, -16.6], [-13.4, -3.6], [-.4, 4.4], [18.6, 21.8]]) for (let i = 0, n = Math.round((b - a) / 3.6); i <= n; i++) box(a + i * (b - a) / n, 1.1, 2, .05, .5, .05, CAP);
  // hall runner
  box(0, 0, 0, 38, .015, 1.9, '#9c3f33'); box(0, .012, 0, 37.6, .012, 1.5, '#f2d6a8'); box(0, .02, 0, 37.4, .012, 1.3, '#b9503f');
  // fireplace in the lounge
  const fx = 21.5, fz = 10.6; box(fx, 0, fz, .8, 1.5, 2.3, '#a5604a'); for (let y = 0; y < 5; y++) for (let k = 0; k < 4; k++) box(fx - .41, .1 + y * .29, fz - .88 + k * .58 + (y % 2) * .1, .03, .2, .46, ['#b87058', '#94523f', '#c07c62'][hash('br' + y + k) % 3]); box(fx - .06, 1.5, fz, 1.05, .12, 2.6, '#7a4c33'); box(fx - .4, 0, fz, .12, .85, 1.1, '#2a1a18'); box(fx + .1, 1.62, fz, .5, 1.5, 1.2, '#a5604a'); box(fx - .5, 0, fz, .5, .06, 1.7, '#6f6460');
  box(fx - .55, .06, fz - .1, .12, .12, .7, '#5b3a28', .25); box(fx - .55, .14, fz + .05, .12, .12, .7, '#6b4630', -.3); for (const [k, w, c] of [[-.18, .16, '#ff7a2e'], [.16, .14, '#ff8f3a'], [0, .2, '#ffb545'], [.02, .11, '#ffe79a']]) { const m = new THREE.Mesh(new THREE.ConeGeometry(w, w * 3, 8).translate(0, w * 1.5, 0), new THREE.MeshBasicMaterial({ color: c })); m.position.set(fx - .56 - (w < .12 ? .12 : 0), .16, fz + k); scene.add(m); loungeFire.push(m); }
  glow(fx - .15, 1.72, fz - .9, .06, .1, .06, '#ffe2a0'); glow(fx - .15, 1.72, fz + .9, .06, .1, .06, '#ffe2a0'); box(fx - .15, 1.62, fz, .1, .42, .5, '#e8c07a'); block(20.7, fz - 1.2, 22, fz + 1.2);
  // cushions, blanket, bean bags, floor lamps, a teapot on the table
  for (const [x, z, c] of [[15.5, 7, '#f0b24a'], [18.5, 7, '#d9634a'], [15.5, 10.2, '#e9d9b8'], [18.5, 10.2, '#6fa39a']]) ball(x, .62, z, .2, c, .85); box(17.9, .465, 7.2, .8, .03, .92, '#e9a65a');
  for (const [x, z, c] of [[19.4, 13.7, '#d9634a'], [13.5, 11.9, '#5f8fa3'], [-20.9, 13.6, '#a283b3'], [-19.6, 14.1, '#e0ae5a']]) { ball(x, .22, z, .46, c, .62); ball(x + .06, .5, z + .16, .28, c, .8); block(x - .3, z - .3, x + .3, z + .3); }
  const lamp = (x, z) => { box(x, 0, z, .36, .05, .36, CAP); box(x, 0, z, .05, 1.5, .05, CAP); glow(x, 1.62, z, .24, .2, .24, '#ffd48a'); block(x - .1, z - .1, x + .1, z + .1); };
  lamp(12.7, 3); lamp(-8.7, 3); lamp(-21.4, 5.2); lamp(4.6, 14.3); lamp(3.4, -2.7); lamp(21.4, -2.8);
  for (const [x, z] of [[7.4, 8.2], [8.7, 10.1]]) { box(x, .79, z, .15, .15, .15, '#e9785f'); } box(8, .79, 9, .5, .03, .5, '#8a5a3c'); ball(8, .87, 9, .2, '#f5efe2', .5); ball(8, .94, 9, .165, '#e8a23c', .3); ball(8.06, .985, 9.03, .05, '#fff', .6); box(8.16, .95, 9, .02, .02, .36, '#7a4c33', .5);
  box(21.2, 1.09, 7, .24, .1, .24, '#c8573d');
  lampLight(20.2, 1.1, fz, 26, 10, '#ff8f45'); lampLight(17, 2.6, 6, 12, 9); lampLight(8, 2.8, 8.5, 14, 9); lampLight(-15, 2.8, 8.6, 14, 11); lampLight(-2, 2.8, 8.6, 12, 10); lampLight(-15, 3, -8.8, 14, 11); lampLight(-3, 3, -8.8, 14, 11); lampLight(13, 3, -8.8, 16, 12);
}
for (let i = loungeSpots.length - 1; i >= 0; i--) if (!loungeSpots[i].sit && isSolid(loungeSpots[i].x, loungeSpots[i].z)) loungeSpots.splice(i, 1);

const boardA = screen(9, 2.5, 1440, 400), boardB = screen(8.4, 2.5, 1344, 400), meetScreen = screen(3.7, 2.1, 1110, 630);
boardA.mesh.position.set(-9, 1.95, -14.88); boardB.mesh.position.set(13, 1.95, -14.88); meetScreen.mesh.position.set(6.8, 2, 2.16);
box(6.8, .85, 2.08, 3.9, 2.25, .1, '#23302f');
bakeBoxes();

/* ---------- characters: big-headed cartoon people with ink outlines ---------- */
const toonSteps = new THREE.DataTexture(new Uint8Array([150, 205, 255]), 3, 1, THREE.RedFormat); toonSteps.needsUpdate = true;
const mats = {}; const mat = c => mats[c] ??= new THREE.MeshToonMaterial({ color: c, gradientMap: toonSteps });
// The outline is the same shape drawn inside out, pushed a little along its normals.
const ink = new THREE.MeshBasicMaterial({ color: '#2b1d1a', side: THREE.BackSide }); ink.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normalize(normal) * 0.013;'); };
const xf = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
function merge(list) { // several shapes as one mesh, to keep draw calls low
  const parts = list.map(g => g.index ? g.toNonIndexed() : g), out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal']) { const a = new Float32Array(parts.reduce((n, p) => n + p.attributes[k].array.length, 0)); let o = 0; for (const p of parts) { a.set(p.attributes[k].array, o); o += p.attributes[k].array.length; } out.setAttribute(k, new THREE.BufferAttribute(a, 3)); }
  return out;
}
const HR = .3; // head radius
const sph = (r, w = 18, h = 12, ...a) => new THREE.SphereGeometry(r, w, h, ...a), cap = (tilt = -.35, k = .5) => xf(sph(HR + .022, 24, 12, 0, Math.PI * 2, 0, Math.PI * k), 0, .01, -.012, tilt);
// A cone standing on the head, pointing along (yaw, pitch).
const spike = (yaw, pitch, len, r, at = HR - .03) => { const d = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)), g = new THREE.ConeGeometry(r, len, 7).translate(0, len / 2 - .03, 0); return g.applyMatrix4(new THREE.Matrix4().compose(d.clone().multiplyScalar(at), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d), new THREE.Vector3(1, 1, 1))); };
const HAIRDO = {
  short: merge([cap(), ...[-.5, -.17, .17, .5].map(a => spike(a, .62, .13, .085))]),
  bob: merge([cap(-.3, .52), xf(sph(.13), -.25, -.1, -.03, 0, 0, 0, .7, 1.5, 1.1), xf(sph(.13), .25, -.1, -.03, 0, 0, 0, .7, 1.5, 1.1), xf(sph(.24), 0, -.07, -.13)]),
  bun: merge([cap(-.4), xf(sph(.13), 0, .32, -.1)]),
  long: merge([cap(-.35), xf(sph(.26), 0, -.16, -.12, 0, 0, 0, 1, 1.35, .75)]),
  tails: merge([cap(-.35), xf(sph(.11), -.36, .02, -.06, 0, 0, .3, .85, 1.6, .85), xf(sph(.11), .36, .02, -.06, 0, 0, -.3, .85, 1.6, .85)]),
  curls: merge([[0, .3, -.02], [-.17, .25, .05], [.17, .25, .05], [-.27, .1, -.05], [.27, .1, -.05], [0, .22, -.2], [-.17, .1, -.22], [.17, .1, -.22], [0, -.02, -.27], [0, .27, .13]].map(p => xf(sph(.135, 12, 9), ...p))),
  storm: merge([cap(-.38, .5), ...[[-.2, .16, -.02, .1, .34, -1.25, .5], [-.06, .26, -.02, .11, .4, -1.15, .3], [.1, .25, -.04, .11, .38, -1.2, -.1], [.22, .13, -.06, .1, .34, -1.45, -.35], [-.15, .02, -.15, .11, .36, -1.75, .35], [.04, .06, -.18, .13, .46, -1.7, .1], [.17, -.04, -.14, .1, .34, -1.95, -.2]].map(([x, y, z, w, len, a, b]) => xf(new THREE.ConeGeometry(w, len, 9).translate(0, len / 2 - .04, 0), x, y, z, a, 0, b)),
    xf(sph(.12), -.1, .2, .19, 0, 0, .35, 1.7, .55, .65), xf(sph(.1), .12, .17, .21, 0, 0, -.55, 1.5, .5, .6), xf(sph(.06), .26, .03, .15, 0, 0, -1.2, 1.6, .6, .7)]) };
const geo = {
  head: xf(sph(HR, 26, 18), 0, 0, 0, 0, 0, 0, 1, .94, .96), body: xf(new THREE.CapsuleGeometry(.155, .16, 5, 14), 0, 0, 0, 0, 0, 0, 1.08, 1, .92),
  arm: new THREE.CapsuleGeometry(.055, .15, 4, 10).translate(0, -.1, 0), hand: sph(.062, 12, 9).translate(0, -.225, 0), leg: new THREE.CapsuleGeometry(.07, .12, 4, 10).translate(0, -.12, 0), shoe: xf(sph(.085, 12, 9), 0, -.265, .03, 0, 0, 0, .95, .65, 1.35),
  eyes: merge([-1, 1].map(s => xf(sph(.043, 12, 10), s * .11, -.02, .268, 0, s * .35, 0, .85, 1.35, .45))), shine: merge([-1, 1].map(s => xf(sph(.016, 8, 6), s * .11 + .014, .012, .29))),
  whites: merge([-1, 1].map(s => xf(sph(.055, 14, 10), s * .11, -.02, .258, 0, s * .35, 0, 1, 1.25, .45))), iris: merge([-1, 1].map(s => xf(sph(.034, 12, 9), s * .106, -.024, .278, 0, s * .3, 0, .95, 1.3, .4))), pupil: merge([-1, 1].map(s => xf(sph(.016, 8, 6), s * .105, -.024, .29, 0, 0, 0, 1, 1.4, .5))),
  smile: xf(new THREE.TorusGeometry(.05, .009, 6, 14, Math.PI), 0, -.105, .268, .25, 0, Math.PI), blush: merge([-1, 1].map(s => xf(sph(.04, 10, 8), s * .175, -.1, .222, 0, s * .6, 0, 1.1, .65, .3))),
  brows: merge([-1, 1].map(s => xf(new THREE.BoxGeometry(.085, .018, .02), s * .11, .072, .276, 0, s * .35, s * -.14))),
  coat: new THREE.CylinderGeometry(.165, .255, .3, 24, 1, true).translate(0, -.15, 0), hem: xf(new THREE.TorusGeometry(.255, .012, 6, 30), 0, -.3, 0, Math.PI / 2), seam: merge([xf(new THREE.BoxGeometry(.018, .22, .02), 0, .03, .148), ...[-1, 1].map(s => xf(new THREE.BoxGeometry(.02, .016, .02), s * .05, .06, .146))]),
  bolt: merge([xf(new THREE.BoxGeometry(.035, .085, .02), -.262, .16, .165, 0, -.95, .5), xf(new THREE.BoxGeometry(.035, .085, .02), -.268, .1, .17, 0, -.95, .5)]), cuff: xf(new THREE.TorusGeometry(.058, .012, 6, 16), 0, -.18, 0, Math.PI / 2),
  tail: xf(new THREE.BoxGeometry(.1, .5, .025), 0, -.25, 0),
  glasses: merge([...[-1, 1].map(s => xf(new THREE.TorusGeometry(.068, .011, 6, 18), s * .11, -.02, .295, 0, s * .3, 0)), xf(new THREE.BoxGeometry(.05, .012, .012), 0, -.01, .312)]),
  phones: merge([xf(new THREE.TorusGeometry(HR + .045, .02, 8, 24, Math.PI), 0, 0, -.02), ...[-1, 1].map(s => xf(new THREE.CylinderGeometry(.085, .085, .06, 16), s * .325, -.01, -.02, 0, 0, Math.PI / 2))]),
  beanie: merge([xf(sph(HR + .045, 22, 10, 0, Math.PI * 2, 0, Math.PI * .42), 0, .03, -.02, -.2), xf(new THREE.TorusGeometry(HR + .012, .038, 8, 26), 0, .125, -.02, Math.PI / 2 - .2), xf(sph(.06, 10, 8), 0, .4, -.1)]),
  scarf: merge([xf(new THREE.TorusGeometry(.15, .048, 8, 20), 0, 0, 0, Math.PI / 2), xf(new THREE.BoxGeometry(.075, .17, .035), .08, -.09, .145, 0, 0, .1)]),
  puff: sph(1, 12, 9), ring: new THREE.RingGeometry(.36, .45, 32), hit: new THREE.BoxGeometry(.9, 1.6, .9) };
const RING = { working: '#3ecf8e', needs: '#ff6a2b', idle: '#5aa9ff', done: '#b9aa98', you: '#ffd24a' };
const ringMat = Object.fromEntries(Object.entries(RING).map(([k, c]) => [k, new THREE.MeshBasicMaterial({ color: c })]));
const trimMat = new THREE.MeshBasicMaterial({ color: '#5ff0ff' }); // glowing trim
const hitMat = new THREE.MeshBasicMaterial({ visible: false }), shineMat = new THREE.MeshBasicMaterial({ color: '#fff' });
const SKIN = ['#ffd9b8', '#eab88a', '#b97a4e', '#8a5635', '#f6caa0'], HAIR = ['#33262a', '#6b4128', '#b8702f', '#e3b54f', '#4a4e63', '#a8432f', '#d97b93', '#5b8a8f'], PANTS = ['#4a5a78', '#6b5546', '#4d6455', '#75657f'], EXTRA = [null, 'glasses', 'phones', 'beanie', 'scarf', null];
class Person {
  constructor(id, shirt, size = 1) {
    const h = hash(id), hero = id === 'you', g = this.g = new THREE.Group(); g.rotation.order = 'YXZ';
    const add = (k, m, x = 0, y = 0, z = 0, p = g, line) => { const gm = typeof k === 'string' ? geo[k] : k, o = new THREE.Mesh(gm, m); o.position.set(x, y, z); o.castShadow = true; p.add(o); if (line) { const l = new THREE.Mesh(gm, ink); o.add(l); } return o; };
    const cloth = mat(hero ? '#263a75' : shirt), trousers = mat(hero ? '#2a2c45' : PANTS[h % 4]), skin = mat(hero ? '#e2ad80' : SKIN[(h >>> 3) % 5]), hair = mat(hero ? '#b4cdf5' : HAIR[(h >>> 6) % 8]), dark = mat('#2b2433'), extra = hero ? null : EXTRA[(h >>> 13) % 6];
    add('body', cloth, 0, .6, 0, g, true); const head = this.head = new THREE.Group(); head.position.y = 1.08; g.add(head);
    add('head', skin, 0, 0, 0, head, true); add(HAIRDO[hero ? 'storm' : extra === 'beanie' ? ['bob', 'long', 'tails'][(h >>> 9) % 3] : ['short', 'bob', 'bun', 'long', 'tails', 'curls'][(h >>> 9) % 6]], hair, 0, 0, 0, head, true);
    this.eyes = new THREE.Group(); head.add(this.eyes);
    if (hero) {
      add('whites', shineMat, 0, 0, 0, this.eyes); add('iris', mat('#2fa9c9'), 0, 0, 0, this.eyes); add('pupil', dark, 0, 0, 0, this.eyes); add('brows', mat('#7f8aa6'), 0, 0, 0, head);
      const pale = mat('#6fdcf5'); add('bolt', trimMat, 0, 0, 0, head); add('seam', trimMat, 0, .6, 0); add('scarf', pale, 0, .77, 0, g, true);
      this.coat = add('coat', cloth, 0, .53, 0, g, true); add('hem', trimMat, 0, 0, 0, this.coat);
      this.tails = [-.06, .06].map(x => add('tail', pale, x, .8, -.17, g, true)); // the ends of the scarf stream out behind
    } else {
      add('eyes', dark, 0, 0, 0, this.eyes); add('shine', shineMat, 0, 0, 0, this.eyes); add('blush', mat('#f2958a'), 0, 0, 0, head);
      const pop = mat(['#f6c453', '#e9785f', '#6fb7b0', '#f3ead8'][(h >>> 17) % 4]); if (extra === 'scarf') add('scarf', pop, 0, .77, 0, g, true); else if (extra) add(extra, extra === 'glasses' ? dark : pop, 0, 0, 0, head, extra !== 'glasses');
    }
    add('smile', dark, 0, 0, 0, head);
    this.arms = [-.2, .2].map(x => { const a = add('arm', cloth, x, .74, 0, g, true); add('hand', skin, 0, 0, 0, a, true); if (hero) add('cuff', trimMat, 0, 0, 0, a); return a; });
    this.legs = [-.085, .085].map(x => { const l = add('leg', trousers, x, .33, 0, g, true); add('shoe', mat(hero ? '#20243c' : '#3a2f33'), 0, 0, 0, l, true); return l; });
    this.ring = new THREE.Mesh(geo.ring, ringMat.done); this.ring.rotation.x = -Math.PI / 2; g.add(this.ring);
    this.hit = new THREE.Mesh(geo.hit, hitMat); this.hit.position.y = .8; this.hit.userData.id = id; g.add(this.hit);
    g.scale.setScalar(size); scene.add(g); this.phase = h % 100; this.path = []; this.face = 0; this.sit = 0; this.lean = 0; this.speed = 2.6;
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
    const ease = k => Math.min(1, dt * k), live = calm ? 0 : 1, p = t + this.phase, sit = !moving && this.spot?.sit && pose !== 'needs' ? 1 : 0; this.sit += (sit - this.sit) * ease(8);
    const dash = moving && this.speed > 6 ? 1 : 0; this.lean += (dash - this.lean) * ease(9); this.g.rotation.x = this.lean * .32; // sprinting
    const swing = moving ? Math.sin(p * Math.min(this.speed, 6) * 3.2) : 0, hop = moving ? Math.abs(swing) * .045 : pose === 'needs' ? Math.abs(Math.sin(p * 4)) * .06 : 0;
    this.g.position.y = .17 * this.sit + hop * live; this.ring.position.y = .06 - .17 * this.sit - hop * live; this.ring.visible = this.lean < .3;
    if (this.tails && moving && Math.sign(swing) !== this.foot) { this.foot = Math.sign(swing); sound.play('step', this.speed > 6, !(this.x > 12 && this.z > 2)); } // rugs are softer than the lounge floor
    this.legs.forEach((l, i) => l.rotation.x = (i ? -1 : 1) * swing * .8 - 1.5 * this.sit);
    this.arms.forEach((a, i) => {
      const s = i ? 1 : -1; let r = s * swing * .7, z = s * .16;
      if (dash) { r = s * swing * 1.25; z = s * .22; }
      else if (!moving && pose === 'working') { r = -1.2 + Math.sin(p * 13 + i * 2.4) * .16 * live; z = -s * .12; }
      else if (!moving && pose === 'needs' && i) { r = -2.9; z = .35 + Math.sin(p * 7) * .35 * live; }
      else if (!moving && pose === 'speak') r = -.95 + Math.sin(p * 4 + i * 1.7) * .35 * live;
      else if (!moving && this.sit > .5) r = -.6;
      a.rotation.x += (r - a.rotation.x) * ease(14); a.rotation.z += (z - a.rotation.z) * ease(14);
    });
    if (this.coat) { this.coat.rotation.x = this.lean * .45 + (moving ? .1 + Math.sin(p * 12) * .05 * live : 0); }
    this.tails?.forEach((l, i) => { l.rotation.x = .2 + (moving ? .55 : 0) + this.lean * .5 + Math.sin(p * (moving ? 11 : 1.7) + i) * (moving ? .14 : .04) * live; l.rotation.z = (i ? 1 : -1) * .13; });
    this.head.position.y = 1.08 + (moving ? 0 : Math.sin(p * 1.8) * .008 * live);
    this.head.rotation.x = -this.lean * .3 + (!moving && pose === 'working' ? .1 + Math.sin(p * 1.3) * .05 * live : 0);
    this.head.rotation.y = !moving && pose !== 'working' ? Math.sin(p * .5) * .3 * live : 0;
    this.eyes.scale.y = live && (p * .9) % 4 < .12 ? .1 : 1; this.eyes.position.y = this.eyes.scale.y < 1 ? -.018 : 0; // blink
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
  const copyTo = async (b, text) => { const was = b.textContent; try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Could not copy'; } setTimeout(() => b.textContent = was, 2000); };
  if (a.kind === 'session') { const b = el('button', '', 'Copy'); b.title = 'Copies: claude --resume ' + a.id; b.onclick = () => copyTo(b, 'claude --resume ' + a.id); out.push(el('div', 'sid', el('span', 'meta', 'Session ID'), el('code', '', a.id), b)); }
  const par = a.parent && byId(a.parent); if (par) { const b = el('button', '', 'Works for: ' + par.title); b.style.marginTop = '8px'; b.onclick = () => { select(par.id); visit(par.id); }; out.push(b); }
  if (a.status === 'working' || a.status === 'needs') out.push(el('div', 'now ' + a.status, el('b', '', a.status === 'needs' ? 'Waiting on you: ' : 'Now: '), a.action));
  const acts = el('div', 'acts'), btn = (t, f, cls) => { const b = el('button', cls, t); b.onclick = () => f(b); acts.append(b); };
  const inMeeting = meetingId === a.id;
  if (group?.members.includes(a.id)) { btn('Back to the meeting', () => { select('group'); takeFloor(); }, 'main'); btn('Send back to desk', () => postMeeting('leave', { id: a.id })); }
  else if (a.kind === 'session' && inRoom() && !inMeeting) btn('Bring into this meeting', () => bring([a.id]), 'main');
  else if (staff.has(a.id)) btn(inMeeting ? 'End meeting' : a.kind === 'session' ? 'Call to meeting room to talk' : 'Call to meeting room', () => { if (inMeeting) { meetingId = null; refresh(); if (a.status === 'idle' && !a.open) postChat(a.id, 'done'); } else meet(a.id); }, inMeeting ? '' : 'main');
  if (inMeeting && a.kind === 'session') acts.append(picker('Add another agent…'));
  if (a.status === 'working' && a.office) btn('Stop', () => postChat(a.id, 'stop'));
  if (a.status === 'idle' && !a.open && !inMeeting) btn('Mark as done', () => postChat(a.id, 'done'));
  if (inMeeting) btn(showMore ? 'Back to chat' : 'Show details', () => { showMore = !showMore; drawPanel(true); });
  if (a.kind === 'session' && !a.open && a.status !== 'working') btn('Copy command with folder', b => { const q = s => `'${s.replace(/'/g, `'\\''`)}'`; copyTo(b, `cd ${q(d.cwd)} && claude --resume ${a.id}`); });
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
const MODES = { talk: 'Just talk (no changes)', research: 'Read and search the web', work: 'Can do work (and use your browser)' };
function meet(id) {
  const a = byId(id); meetingId = id; showMore = false; chatMode = 'talk'; refresh(); takeFloor();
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

/* ---------- skills: type / to see what this project has ---------- */
async function getSkills(q) { const r = await fetch('/api/skills?' + new URLSearchParams(q)).catch(() => null); return r?.ok ? r.json() : { list: [], elsewhere: [] }; }
const LOGIN = { name: 'login', about: 'Switch the Claude account the office uses', from: 'office' };
function slash(ta, source) { // `source` says whose skills to show, or null
  const box = el('ul', 'slash'); box.hidden = true; box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', 'Skills'); let list = [], at = 0, key = '', found = null;
  const close = () => { box.hidden = true; }, pick = s => { close(); ta.value = `/${s.name} `; ta.dispatchEvent(new Event('input')); close(); ta.focus(); };
  const draw = () => {
    const w = /^\/(\S*)$/.exec(ta.value)?.[1].toLowerCase(); if (w === undefined || document.activeElement !== ta) return close();
    list = [...(found?.list ?? []), LOGIN].filter(s => s.name.toLowerCase().includes(w)); at = Math.min(at, Math.max(0, list.length - 1));
    const none = found && !found.list.some(s => s.from === 'project'), src = source();
    box.replaceChildren(...list.map((s, i) => { const o = el('li', i === at ? 'on' : '', el('b', '', '/' + s.name), el('span', '', s.about)); o.setAttribute('role', 'option'); o.setAttribute('aria-selected', i === at); o.onpointerdown = e => { e.preventDefault(); pick(s); }; return o; }),
      ...(none || !src ? [el('li', 'why', !src ? 'Choose one agent to see its skills.' : 'This branch has no skills of its own.' + (found.elsewhere.length ? ` Found on ${found.elsewhere.join(', ')}.` : ''))] : []));
    box.hidden = !box.children.length; box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  ta.addEventListener('input', async () => { at = 0; if (!ta.value.startsWith('/')) return close(); const q = source(), k = JSON.stringify(q); if (k !== key) { key = k; found = null; const f = q ? await getSkills(q) : null; if (key !== k) return; found = f; } draw(); });
  ta.addEventListener('blur', () => { close(); key = ''; });
  ta.addEventListener('keydown', e => {
    if (box.hidden || !list.length || e.isComposing) return; const k = e.key; if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(k) || k === 'Enter' && (e.metaKey || e.ctrlKey)) return;
    if (k === 'Enter' && ta.value === '/' + list[at].name) return close(); // already typed in full: send it
    e.preventDefault(); e.stopImmediatePropagation(); if (k === 'Escape') close(); else if (k === 'Enter' || k === 'Tab') pick(list[at]); else { at = (at + (k === 'ArrowDown' ? 1 : list.length - 1)) % list.length; draw(); }
  }, true);
  return el('div', 'typing', box, ta);
}

/* ---------- the Claude account ---------- */
let acct = null, acctErr = '';
const acctKey = () => acct?.loggedIn && acct.email ? `${acct.email} / ${acct.org}` : '', acctName = () => acctKey() ? acct.email + (acct.org && !acct.org.includes(acct.email) ? `, ${acct.org}` : '') : 'no account';
async function loadAcct() { const r = await fetch('/api/account').catch(() => null); if (r?.ok) setAcct(await r.json()); }
function setAcct(v) { acct = v; if ($('#account').open) drawAcct(); if (selected === 'group' && group) drawGroup(); else drawChat(); }
async function postAcct(what) { const r = await fetch('/api/account/' + what, { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-office': '1' }, body: '{}' }).catch(() => null); acctErr = r?.ok ? '' : (await r?.json().catch(() => null))?.error ?? 'Could not reach the office server.'; drawAcct(); }
function openAcct() { const d = $('#account'); acctErr = ''; drawAcct(); if (!d.open) d.showModal(); loadAcct(); }
function drawAcct() {
  const d = $('#account'), h = el('h1', '', 'Claude account'), close = el('button', '', 'Close'), go = el('button', 'main', acct?.loggedIn ? 'Switch account' : 'Sign in'), stop = el('button', '', 'Cancel sign-in'); h.id = 'acct-t'; close.onclick = () => d.close(); go.onclick = () => { go.disabled = true; postAcct('login'); }; stop.onclick = () => postAcct('cancel');
  const err = el('p', 'cerr', acctErr || acct?.error || ''); err.setAttribute('role', 'alert');
  d.replaceChildren(h, el('p', '', !acct ? 'Checking…' : acct.loggedIn ? el('b', '', acctName()) : 'Nobody is signed in.', acct?.loggedIn && acct.plan ? ` (${acct.plan} plan)` : ''),
    el('p', 'chint', acct?.signing ? 'Finish signing in on the Claude page in your browser. It starts with the account that browser is using, so switch there first if you want another one.' : 'Claude opens its own sign-in page in your browser. The office never sees your password. Your terminal uses the same account, so it changes there too.'), el('p', 'chint', acct?.version ? `Claude Code ${acct.version}. Updates are picked up with the next message.` : ''), err, el('div', 'crow end', close, acct?.signing ? stop : go));
}
// Buttons under an error that has a way on.
function wayOn(m, act) {
  const b = (t, f, c = '') => { const x = el('button', c, t); x.type = 'button'; x.onclick = async () => { x.disabled = true; await f(); x.disabled = false; }; return x; };
  if (m.kind === 'limit') return el('div', 'wayon', b('Switch account', openAcct), ...(act.limit ? [b('Continue', act.limit, 'main')] : []));
  if (m.kind === 'account') return el('div', 'wayon', el('p', 'chint', acctKey() ? `This session began on another account. If you continue, the whole conversation, including any code in it, goes through ${acctName()}.` : 'Sign in first.'), b('Switch account', openAcct), ...(acctKey() ? [b('Continue on this account', act.account, 'main')] : []));
  return '';
}

let hireForm = null;
async function openHire() {
  const d = $('#hire'); if (d.open) return; const list = await fetch('/api/projects').then(r => r.json()).catch(() => null);
  if (!hireForm) {
    const f = el('form'), radios = el('div', 'types'), F = hireForm = { f, type: 'coding', touched: false };
    const field = (label, c, id) => { c.id = id; const l = el('label', '', label); l.htmlFor = id; return el('div', 'field', l, c); };
    for (const [k, t] of Object.entries(TASKS)) { const i = el('input'); i.type = 'radio'; i.name = 'type'; i.value = k; i.checked = k === 'coding'; i.onchange = () => pick(k); radios.append(el('label', '', i, el('b', '', t.name), el('span', '', t.hint))); }
    radios.setAttribute('role', 'radiogroup'); radios.setAttribute('aria-label', 'Kind of work');
    F.project = el('select'); F.text = el('textarea'); F.text.rows = 4; F.text.oninput = () => F.touched = !!F.text.value.trim(); F.text.onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) f.requestSubmit(); };
    F.mode = el('select'); for (const [k, t] of Object.entries(MODES)) { const o = el('option', '', t); o.value = k; F.mode.append(o); }
    F.model = el('select'); for (const [k, t] of [['', 'Your default'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']]) { const o = el('option', '', t); o.value = k; F.model.append(o); }
    F.copy = el('input'); F.copy.type = 'checkbox'; F.note = el('p', 'chint'); F.err = el('p', 'cerr'); F.err.setAttribute('role', 'alert'); F.go = el('button', 'main', 'Start');
    F.trust = el('input'); F.trust.type = 'checkbox'; F.trustRow = el('label', 'check', F.trust, 'I trust this folder. Its own Claude settings and hooks may run commands.');
    F.copyRow = el('label', 'check', F.copy, 'Give it its own copy of the project (git worktree)'); F.project.onchange = () => { F.trust.checked = false; loadBranches(); hint(); loadSkills(); }; F.mode.onchange = F.copy.onchange = () => { hint(); loadSkills(); };
    F.branch = el('input'); F.branch.setAttribute('list', 'h-branches'); F.branch.autocomplete = 'off'; F.branch.spellcheck = false; F.names = el('datalist'); F.names.id = 'h-branches'; F.branchRow = field('Start from branch', F.branch, 'h-branch'); F.branchRow.append(F.names); F.branch.onchange = () => { hint(); loadSkills(); };
    F.skill = el('select'); F.skillRow = field('Use a skill', F.skill, 'h-skill'); F.skillNote = el('p', 'chint'); F.skill.onchange = () => { const s = F.skill.value; F.skill.value = ''; if (!s) return; F.text.value = `/${s} ` + (F.touched ? F.text.value.replace(/^\/\S+\s*/, '') : ''); F.touched = true; F.mode.value = 'work'; hint(); F.text.focus(); };
    const src = F.src = () => F.project.value ? { project: F.project.value, ...(!F.branchRow.hidden && F.branch.value.trim() ? { branch: F.branch.value.trim() } : {}) } : null;
    const loadSkills = F.loadSkills = async () => { const q = src(), k = F.skillKey = JSON.stringify(q); if (!q) return; const s = await getSkills(q); if (F.skillKey !== k) return; const first = el('option', '', s.list.length ? 'Choose…' : 'None on this branch'); first.value = ''; F.skill.replaceChildren(first, ...s.list.map(x => { const o = el('option', '', '/' + x.name); o.value = x.name; o.title = x.about; return o; })); F.skill.disabled = !s.list.length; F.skillNote.textContent = s.elsewhere.length ? `This branch has no skills of its own. ${s.elsewhere.join(', ')} ${s.elsewhere.length > 1 ? 'have' : 'has'} some: give the agent its own copy and start from there.` : ''; };
    const loadBranches = F.loadBranches = async () => { const p = F.project.value; F.branch.value = ''; F.names.replaceChildren(); const r = await fetch('/api/branches?' + new URLSearchParams({ project: p })).catch(() => null), l = r?.ok ? await r.json() : []; if (F.project.value === p) F.names.replaceChildren(...l.map(b => { const o = el('option'); o.value = b.name; o.label = b.when; return o; })); };
    const cancel = el('button', '', 'Cancel'), h = el('h1', '', 'New agent'); h.id = 'hire-t'; cancel.type = 'button'; cancel.onclick = () => d.close();
    f.append(h, radios, field('Task', F.text, 'h-text'), el('div', 'cols', field('Project', F.project, 'h-project'), field('What it may do', F.mode, 'h-mode'), field('Model', F.model, 'h-model')), F.copyRow, el('div', 'cols two', F.skillRow, F.branchRow), F.skillNote, F.trustRow, F.note, F.err, el('div', 'crow end', cancel, F.go)); d.append(f); const spot = F.text.parentNode; spot.append(slash(F.text, src));
    const hint = () => {
      const p = F.list?.find(x => x.path === F.project.value), work = F.mode.value === 'work'; F.copyRow.hidden = !work || !p?.git; F.trustRow.hidden = !p || p.trusted; const copy = !F.copyRow.hidden && F.copy.checked, from = F.branch.value.trim(); F.branchRow.hidden = !copy; F.branch.placeholder = p?.branch ? `${p.branch} (now)` : '';
      F.note.textContent = !p ? '' : copy ? `It starts from ${from.startsWith('origin/') ? `the latest ${from.slice(7)} on GitHub` : `the last commit on ${from || p.branch}`}, on its own branch. It gets a clone of your installed packages (.venv, node_modules), which can take half a minute. Uncommitted changes and local .env files are not in it.`
        : work ? `It can run commands and change files in ${p.name}${p.branch ? `, on ${p.branch}` : ''}. Auto mode checks each step.` + (p.open ? ` ${p.open === 1 ? 'Another session is' : p.open + ' other sessions are'} open in this folder.` : '')
        : F.mode.value === 'research' ? 'It can read files in the project and search the web, but not change anything.' : 'It can read files in the project but not change anything.';
      F.note.classList.toggle('warn', work && !copy && !!p?.open);
    };
    const pick = F.pick = k => { F.type = k; const t = TASKS[k]; if (!F.touched) F.text.value = t.text; F.text.placeholder = EXAMPLE[k]; F.mode.value = t.mode; F.copy.checked = !!t.copy; hint(); loadSkills(); if (d.open) { F.text.focus(); if (k === 'review' && !F.touched) F.text.setSelectionRange(26, 26); } };
    f.onsubmit = async e => {
      e.preventDefault(); if (/^\/login\s*$/.test(F.text.value)) { F.text.value = ''; F.touched = false; d.close(); return openAcct(); } if (F.go.disabled) return; F.go.disabled = true; F.err.textContent = '';
      const r = await fetch('/api/new', { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-office': '1' }, body: JSON.stringify({ type: F.type, project: F.project.value, text: F.text.value, mode: F.mode.value, model: F.model.value, trust: F.trust.checked, copy: !F.copyRow.hidden && F.copy.checked, branch: F.branchRow.hidden ? '' : F.branch.value.trim() }) }).catch(() => null);
      const j = await r?.json().catch(() => null); F.go.disabled = false; if (!r?.ok) { F.err.textContent = j?.error ?? 'Could not reach the office server.'; return; }
      F.text.value = ''; F.touched = false; d.close(); all = (await fetch('/api/state').then(x => x.json())).agents; refresh(); select(j.id); if (F.type === 'meeting' && !group) meet(j.id);
    };
  }
  const F = hireForm, was = F.project.value; F.list = list ?? []; F.err.textContent = list ? '' : 'Could not reach the office server.';
  const opt = p => { const o = el('option', '', p.nick ? `${p.nick} (${p.name})` : p.repo ? `${p.name} (${p.repo})` : p.name); o.value = p.path; o.title = p.path; return o; }, group = (name, l) => { const g = el('optgroup', '', ...l.map(opt)); g.label = name; return g; };
  const rest = F.list.filter(p => !p.used), groups = [...new Set(rest.map(p => p.group))].sort();
  F.trust.checked = false; F.project.replaceChildren(...[group('Used in the last 30 days', F.list.filter(p => p.used)), ...groups.map(g => group(g, rest.filter(p => p.group === g)))].filter(g => g.children.length)); if (F.list.some(p => p.path === was)) F.project.value = was;
  F.loadBranches(); d.showModal(); F.pick(F.type); F.text.focus();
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
async function bring(ids) { const all = meetingId ? [meetingId, ...ids] : ids; if (await postMeeting('join', { ids: all })) return; meetingId = null; select('group'); $('#chat textarea')?.focus({ preventScroll: true }); if (!(you.x > 4 && you.x < 12 && you.z > 2)) takeFloor(); }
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
    const form = el('form', '', slash(ta, () => gTo ? { agent: gTo } : null), el('div', 'crow three', to, order, mode), el('div', 'crow end', more, stop, go)); err.setAttribute('role', 'alert'); ta.rows = 3; ta.placeholder = 'Ask the room…'; ta.setAttribute('aria-label', 'Message to the meeting'); ta.value = drafts.get('group') ?? ''; ta.oninput = () => drafts.set('group', ta.value);
    for (const [s, l, os] of [[mode, 'What they may do', { talk: 'Just talk', research: 'Read + web', work: 'Can do work' }], [order, 'How they answer', { turn: 'In turn', once: 'All at once' }]]) { s.setAttribute('aria-label', l); for (const [v, t] of Object.entries(os)) { const o = el('option', '', t); o.value = v; s.append(o); } }
    to.setAttribute('aria-label', 'Who should answer'); to.onchange = () => { gTo = to.value; drawGroup(); }; mode.onchange = () => { gMode = mode.value; drawGroup(); }; order.onchange = () => { gOrder = order.value; drawGroup(); };
    more.type = stop.type = 'button'; stop.onclick = () => postMeeting('stop'); more.title = 'One more round: each agent responds to what the others said'; more.onclick = async () => { gErr = await postMeeting('say', { discuss: true, mode: gMode === 'work' ? 'talk' : gMode, order: 'turn' }); if (group && selected === 'group') drawGroup(); };
    ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } else if (e.key === 'Escape') ta.blur(); };
    form.onsubmit = async e => { e.preventDefault(); const text = ta.value.trim(); if (text === '/login') { ta.value = ''; drafts.delete('group'); return openAcct(); } if (!text || go.disabled) return; go.disabled = true; gErr = await postMeeting('say', { text, to: gTo || undefined, mode: gMode, order: gOrder }); if (!gErr) { drafts.delete('group'); ta.value = ''; } if (group && selected === 'group') drawGroup(); };
    root.replaceChildren(el('div', 'clog'), el('p', 'chint'), err, form);
  }
  const log = root.querySelector('.clog'), q = c => root.querySelector(c), atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60, busy = group.busy;
  if (gTo && !group.members.includes(gTo)) gTo = ''; if (!gTo && gMode === 'work' || gTo && byId(gTo)?.open && gMode === 'work') gMode = 'talk';
  const say = (id, node) => { const h = el('div', 'from', nm(id)); if (byId(id)) h.style.color = `color-mix(in srgb, ${DEPTS[deptOf(byId(id))].color} 75%, black)`; return el('div', 'msg agent', h, node); };
  const kids = group.messages.map(m => m.who === 'agent' ? say(m.from, md(m.text)) : m.who === 'you' ? el('div', 'msg you', ...(m.to ? [el('div', 'from', 'To ' + nm(m.to))] : []), m.text) : el('div', 'msg ' + m.who, m.from ? `${nm(m.from)}: ${m.text}` : m.text, m.kind && m === group.messages.findLast(x => x.from === m.from) && !group.busy ? wayOn(m, { account: async () => { gErr = await postChat(m.from, 'allow', { account: acctKey() }) || 'Allowed. Ask your question again.'; drawGroup(); } }) : ''));
  if (!group.messages.some(m => m.who === 'you')) kids.push(el('p', 'meta', 'Everyone keeps the memory of their own work and hears what is said here.'));
  for (const id of group.speaking) { const c = chats.get(id); kids.push(say(id, c?.partial ? md(c.partial) : el('span', 'meta', (c?.step || 'Thinking') + '…'))); }
  log.replaceChildren(...kids); if (atEnd || log.count !== group.messages.length && log.count === undefined) log.scrollTop = log.scrollHeight; log.count = group.messages.length;
  const tk = group.members.join(); if (q('.to').key !== tk) { q('.to').key = tk; const o0 = el('option', '', 'Everyone'); o0.value = ''; q('.to').replaceChildren(o0, ...mem.map(a => { const o = el('option', '', a.title); o.value = a.id; return o; })); }
  q('.to').value = gTo; q('.mode').value = gMode; q('.mode').options[2].disabled = !gTo || !!byId(gTo)?.open; q('.order').value = gOrder; q('.order').disabled = busy || !!gTo; q('.to').disabled = q('.mode').disabled = q('.go').disabled = busy; q('.stop').hidden = !busy; q('.again').hidden = busy || mem.length < 2 || !group.messages.some(m => m.who === 'agent'); q('.cerr').textContent = gErr;
  const opened = mem.filter(a => a.open).length;
  q(':scope > .chint').textContent = (gMode === 'work' ? `Only ${nm(gTo)} answers. It can run commands and change files in ${byId(gTo)?.project}.` : (gTo ? 'Only one agent answers, but the others will hear it. ' : gOrder === 'turn' ? `All ${mem.length} answer, each hearing the ones before. ` : `All ${mem.length} answer at the same time, without hearing each other this round. `) + (gMode === 'research' ? 'They can read files and search the web.' : 'They can read files but not change anything.')) + (opened ? ` ${opened === 1 ? 'One is' : opened + ' are'} open in a terminal, so a copy answers.` : '');
}
function drawChat() {
  if (selected !== meetingId) return;
  const a = meetingId && byId(meetingId), root = $('#chat'); if (!a) return;
  if (a.kind !== 'session') { chatFor = null; const par = a.parent && byId(a.parent); root.replaceChildren(el('p', 'meta', a.kind === 'subagent' ? 'Helpers report to the session that started them and cannot be messaged.' + (par ? ' Open “' + par.title + '” to talk to it.' : '') : 'Only Claude Code sessions can be messaged.')); return; }
  if (chatFor !== a.id) {
    chatFor = a.id; const id = a.id, ta = el('textarea'), err = el('p', 'cerr'), mode = el('select'), go = el('button', 'main', 'Send'), stop = el('button', '', 'Stop'), form = el('form', '', slash(ta, () => ({ agent: id })), el('div', 'crow', mode, stop, go));
    err.setAttribute('role', 'alert'); ta.rows = 3; ta.value = drafts.get(id) ?? ''; ta.placeholder = 'Ask about its work…'; ta.setAttribute('aria-label', 'Message'); ta.oninput = () => drafts.set(id, ta.value);
    for (const [v, t] of Object.entries(MODES)) { const o = el('option', '', t); o.value = v; mode.append(o); } mode.setAttribute('aria-label', 'What it may do'); mode.onchange = () => { chatMode = mode.value; drawChat(); };
    stop.type = 'button'; stop.onclick = () => postChat(id, 'stop');
    ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } else if (e.key === 'Escape') ta.blur(); };
    form.onsubmit = async e => { e.preventDefault(); const text = ta.value.trim(); if (text === '/login') { ta.value = ''; drafts.delete(id); return openAcct(); } if (!text || go.disabled) return; go.disabled = true; chatErr = await postChat(id, 'send', { text, mode: chatMode }); if (!chatErr) { drafts.delete(id); if (chatFor === id) ta.value = ''; } drawChat(); };
    root.replaceChildren(el('div', 'clog'), el('p', 'chint'), err, form);
  }
  const c = chats.get(a.id) ?? { messages: [], busy: false }, log = root.querySelector('.clog'), asked = c.messages.findLast(m => m.who === 'you'), open = a.open, can = { work: `It can run commands and change files in ${a.project}. Auto mode checks each step.`, research: 'It can read files and search the web, but not change anything.', talk: 'It can read files but not change anything.' }[chatMode], atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (open && chatMode === 'work') chatMode = 'talk'; if (c.messages.at(-1)?.kind && !acct) loadAcct();
  const msg = m => { const d = el('div', 'msg ' + m.who, m.who === 'agent' ? md(m.text) : m.text); return d; }, kids = c.messages.map(msg);
  if (!kids.length) kids.push(el('p', 'meta', 'It remembers the whole session. Ask what it did, why, or what is left.'));
  const end = c.messages.at(-1), goOn = async () => { chatErr = await postChat(a.id, 'continue', { account: acctKey() }); drawChat(); }; if (end?.kind && !c.busy) kids.push(wayOn(end, { limit: goOn, account: goOn }));
  if (c.busy) kids.push(el('div', 'msg agent', c.partial ? md(c.partial) : el('span', 'meta', (c.step || 'Thinking') + '…')), ...(c.partial && c.step !== 'Replying' ? [el('div', 'msg note', c.step + '…')] : []));
  log.replaceChildren(...kids); if (atEnd || c.busy !== log.wasBusy) log.scrollTop = log.scrollHeight; log.wasBusy = c.busy;
  const [mode, stop, go] = root.querySelectorAll('.crow > *'); mode.value = chatMode; mode.options[2].disabled = !!open; mode.disabled = c.busy; stop.hidden = !c.busy; go.disabled = c.busy; root.querySelector('.cerr').textContent = chatErr;
  root.querySelector(':scope > .chint').textContent = open ? 'This session is open in a terminal, so a copy of it answers. The open one will not see this chat.' : asked?.copy ? 'You are talking to a copy, made while the session was open. ' + can : can;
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
  if (!firstLoad) for (const a of all) { const o = old.get(a.id); if (o === a.status) continue; if (a.status === 'needs') { toast(a, 'needs you'); sound.play('needs'); } else if (o === 'working' && inMeet(a.id)) continue; else if (o === 'working') { if (a.kind !== 'subagent') sound.play('done'); toast(a, a.kind === 'subagent' ? 'handed in its work' : a.status === 'done' ? 'finished' : 'finished, your turn'); } else if (!o && a.status === 'working') toast(a, 'started work'); }
  firstLoad = false; $('#loading').hidden = true;
};
es.addEventListener('account', e => setAcct(JSON.parse(e.data)));
es.addEventListener('chat', e => { const { id, chat } = JSON.parse(e.data); chats.set(id, chat); if (id === meetingId) drawChat(); else if (selected === 'group' && group?.speaking.includes(id)) drawGroup(); });
es.addEventListener('meeting', e => {
  const was = group, first = was === null && !es.met; es.met = true; group = JSON.parse(e.data); if (group) meetingId = null;
  $('#btn-meet').hidden = !group; if (group) $('#btn-meet').textContent = `Meeting (${group.members.length})`;
  if (!group && selected === 'group') { selected = null; chatFor = null; $('#panel').classList.remove('group', 'meeting'); }
  if (was && !group) { const b = el('button', '', 'Meeting over.' + (was.messages.some(m => m.who === 'agent') ? ' Notes are saved in ~/.agent-office/meetings.' : '')); b.onclick = () => b.remove(); $('#toasts').append(b); setTimeout(() => b.remove(), 6000); }
  if (all.length) refresh(); else if (first && group) selected = 'group';
});
/* ---------- sound ---------- */
let snd = { on: true, music: 50, fx: 60, ...load('sound', {}) };
function setSound(v) {
  snd = { ...snd, ...v }; save('sound', snd); for (const k of ['music', 'fx']) sound.setVol(k, snd.on ? (snd[k] / 100) ** 1.5 * 1.4 : 0);
  $('#btn-sound').textContent = snd.on ? 'Sound' : 'Sound off'; if ($('#sound').open) drawSound();
}
function drawSound() {
  const d = $('#sound'); if (!d.children.length) {
    const h = el('h1', '', 'Sound'), on = el('button', 'onoff'), close = el('button', 'main', 'Close'); h.id = 'sound-t'; close.onclick = () => d.close(); on.onclick = () => setSound({ on: !snd.on });
    const row = (k, t) => { const l = el('label', 'vol', t), i = el('input'), o = el('output'); i.type = 'range'; i.min = 0; i.max = 100; i.dataset.k = k; i.oninput = () => setSound({ [k]: +i.value, on: true }); if (k === 'fx') i.onchange = () => sound.play('click'); l.append(i, o); return l; };
    d.append(h, row('music', 'Music'), row('fx', 'Effects'), el('p', 'chint', 'The music plays softer in the work rooms and in meetings, and stops while this tab is hidden. Alerts still sound.'), el('div', 'crow end', on, close));
  }
  for (const i of d.querySelectorAll('input')) { i.value = snd[i.dataset.k]; i.nextSibling.textContent = snd.on ? snd[i.dataset.k] + '%' : 'off'; } d.querySelector('.onoff').textContent = snd.on ? 'Turn all sound off' : 'Turn sound on';
}
function openSound() { drawSound(); $('#sound').showModal(); }
// Browsers allow sound only after the first click or key press.
const wake = () => { sound.start(); sound.ctx.resume(); }; addEventListener('pointerdown', wake, { once: true, capture: true }); addEventListener('keydown', wake, { once: true, capture: true });
addEventListener('click', e => { if (e.target.closest?.('button,select,summary,.types label,.check')) sound.play('click'); else if (e.target.id === 'view') sound.play('tap'); }, true);
const hush = () => sound.setAwake(!document.hidden); document.addEventListener('visibilitychange', hush); hush();
setInterval(() => {
  const lounge = you.x > 12 && you.z > 2, hall = Math.abs(you.z) < 2, talk = inRoom() && !$('#chat').hidden, d = Math.hypot(you.x - 21, you.z - 10.6);
  sound.setPlace({ music: talk ? .3 : lounge ? 1 : overview || hall ? .8 : .45, tone: talk ? .25 : lounge || hall || overview ? 1 : .3, fire: overview ? 0 : Math.max(0, 1 - d / 9) }); sound.tick();
}, 200);

let listOn = load('list', true); // the staff list on the left; your choice is remembered
function showList(v) { listOn = v; save('list', v); $('#roster').hidden = !v; const b = $('#btn-list'); b.textContent = v ? 'Hide list' : 'Show list'; b.setAttribute('aria-expanded', v); }
$('#btn-meet').onclick = () => { select('group'); $('#chat textarea')?.focus({ preventScroll: true }); takeFloor(); };
es.onerror = () => { if (firstLoad) $('#loading').textContent = 'Waiting for the office server. Run npm start in the agent-office folder.'; else if (!$('#off')) { const d = el('button', '', 'Lost the office server. Reconnecting…'); d.id = 'off'; $('#toasts').append(d); } };
es.onopen = () => $('#off')?.remove();
$('#window').onchange = e => { windowDays = +e.target.value; save('days', windowDays); refresh(); e.target.blur(); };
$('#btn-report').onclick = openReport; $('#btn-new').onclick = openHire; $('#btn-acct').onclick = openAcct; $('#btn-sound').onclick = openSound; setSound({}); $('#btn-list').onclick = () => showList(!listOn); showList(listOn); $('#btn-map').onclick = () => setMap(!overview);

/* ---------- you: movement and camera ---------- */
// a cat asleep by the fire
const cat = new THREE.Group(); { const o = mat('#8d8a99'), w = mat('#f6eee2'), d = mat('#3a2f38'), add = (g, m, line) => { const x = new THREE.Mesh(g, m); x.castShadow = true; if (line) x.add(new THREE.Mesh(g, ink)); cat.add(x); };
  add(merge([xf(sph(.24), 0, .17, 0, 0, 0, 0, 1.25, .75, .95), xf(sph(.15), .3, .15, .14, 0, 0, 0, 1, .85, 1), ...[-1, 1].map(s => xf(new THREE.ConeGeometry(.055, .11, 4), .3 + s * .08, .29, .11, 0, 0, s * -.2)), xf(new THREE.TorusGeometry(.27, .045, 8, 20, 2.6), 0, .07, .03, Math.PI / 2, 0, -.2)]), o, true);
  add(xf(sph(.06), .34, .11, .25, 0, 0, 0, 1, .7, 1), w); add(merge([xf(sph(.018, 8, 6), .355, .125, .308), ...[-1, 1].map(s => xf(new THREE.BoxGeometry(.05, .01, .01), .31 + s * .06, .18, .275, 0, 0, s * .2))]), d);
  cat.position.set(19.5, .06, 9.9); cat.rotation.y = -.5; cat.scale.setScalar(1.35); scene.add(cat); }
const you = new Person('you', '#263a75'); you.at(-9, 0); you.ring.material = ringMat.you; you.speed = 5; you.hit.visible = false;

/* smoke-puff dash: double-tap Shift */
const smoke = Array.from({ length: 44 }, () => { const m = new THREE.Mesh(geo.puff, mat('#e9eef7')); m.visible = false; scene.add(m); return { m, life: 0, v: new THREE.Vector3() }; }); let nextPuff = 0, lastShift = 0, vanish = null;
function puff(x, z) {
  for (let i = 0; i < 18; i++) { const s = smoke[nextPuff++ % smoke.length], a = i / 18 * Math.PI * 2, k = .6 + Math.random() * .9; s.m.position.set(x + Math.cos(a) * .15, .25 + Math.random() * .9, z + Math.sin(a) * .15); s.v.set(Math.cos(a) * k, .3 + Math.random() * .8, Math.sin(a) * k); s.size = .16 + Math.random() * .16; s.life = 1; s.m.visible = true; }
}
function dash() {
  if (vanish) return; const dx = Math.sin(you.face), dz = Math.cos(you.face), free = (x, z) => !isSolid(x, z) && Math.abs(x) < 21.6 && Math.abs(z) < 14.6; let d = 0;
  while (d < 4 && free(you.x + dx * (d + .1), you.z + dz * (d + .1))) d += .1; // never through a wall or a desk
  if (d < .3) return; sound.play('dash'); you.path = []; vanish = { x: you.x + dx * d, z: you.z + dz * d, t: .15 }; if (calm) return;
  puff(you.x, you.z); you.g.visible = false;
}
function stepSmoke(dt) {
  if (vanish && (vanish.t -= dt) <= 0) { you.at(vanish.x, vanish.z); if (!calm) puff(you.x, you.z); you.g.visible = true; vanish = null; }
  for (const s of smoke) if (s.life > 0) { s.life -= dt * 1.7; s.m.visible = s.life > 0; s.m.position.addScaledVector(s.v, dt); s.v.multiplyScalar(1 - dt * 2.5); s.m.scale.setScalar(Math.max(.001, s.size * Math.sin(Math.max(0, s.life) ** .6 * Math.PI))); }
}

/* a baby dragon that follows you, and lands beside you when you stop */
const pet = { g: new THREE.Group(), still: 0, land: 0, v: 0, wings: [] }; {
  const skin = mat('#7fd6b4'), cream = mat('#fff3d6'), fluff = mat('#f4f7ff'), horn = mat('#f3b86a'), dark = mat('#2b2433'), add = (g, m, line, to = pet.g) => { const x = new THREE.Mesh(g, m); x.castShadow = true; if (line) x.add(new THREE.Mesh(g, ink)); to.add(x); return x; };
  add(merge([xf(sph(.17), 0, .2, 0, .25, 0, 0, .95, 1, 1.1), xf(sph(.185), 0, .45, .13, 0, 0, 0, 1.08, .92, 1), xf(sph(.1), 0, .4, .27, 0, 0, 0, 1.15, .75, .9), ...[0, 1, 2, 3].map(i => xf(sph(.09 - i * .015), 0, .16 + i * i * .018, -.2 - i * .1)), ...[-1, 1].flatMap(s => [xf(sph(.055), s * .1, .05, .1, 0, 0, 0, 1, .8, 1.4), xf(sph(.06), s * .12, .05, -.08, 0, 0, 0, 1, .8, 1.4), xf(new THREE.ConeGeometry(.045, .15, 6), s * .2, .5, .06, 0, 0, s * -1.2)])]), skin, true);
  add(xf(sph(.13), 0, .19, .075, .25, 0, 0, .85, 1, .8), cream); add(merge([-1, 1].map(s => xf(new THREE.ConeGeometry(.03, .12, 7), s * .08, .65, .07, -.3, 0, s * -.25))), horn, true);
  add(merge([[0, .62, .03, .075], [0, .55, -.07, .08], [0, .44, -.1, .075], [0, .34, -.13, .07], [-.05, .23, -.5, .07], [.05, .23, -.5, .07], [0, .29, -.53, .075]].map(([x, y, z, w]) => xf(sph(w, 10, 8), x, y, z))), fluff, true);
  add(merge([-1, 1].map(s => xf(sph(.042, 12, 9), s * .1, .48, .275, 0, s * .4, 0, .9, 1.25, .5))), dark); add(merge([-1, 1].map(s => xf(sph(.015, 8, 6), s * .1 + .012, .507, .298))), shineMat); add(merge([-1, 1].map(s => xf(sph(.03, 8, 6), s * .15, .41, .27, 0, s * .6, 0, 1.1, .6, .4))), mat('#f2958a'));
  const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.quadraticCurveTo(.12, .2, .36, .2); shape.quadraticCurveTo(.31, .11, .33, .03); shape.quadraticCurveTo(.24, .06, .21, -.05); shape.quadraticCurveTo(.12, .01, 0, -.07);
  for (const s of [-1, 1]) { const w = new THREE.Group(); w.position.set(s * .1, .3, -.04); add(xf(new THREE.ExtrudeGeometry(shape, { depth: .02, bevelEnabled: false }), 0, 0, 0, 0, s < 0 ? Math.PI : 0, 0), horn, true, w); pet.g.add(w); pet.wings.push(w); }
  pet.g.position.set(-10, 1.2, -.6); scene.add(pet.g);
}
function stepPet(dt, t) {
  const g = pet.g, o = g.position, side = you.face - 2.3, tx = you.x + Math.sin(side) * 1.05, tz = you.z + Math.cos(side) * 1.05, dx = tx - o.x, dz = tz - o.z, d = Math.hypot(dx, dz), k = 1 - Math.exp(-dt * 3.2), live = calm ? 0 : 1;
  o.x += dx * k; o.z += dz * k; pet.still = d < .25 ? pet.still + dt : 0;
  const was = pet.down, down = pet.still > 1.2 && !isSolid(o.x, o.z) ? 1 : 0; pet.down = down; if (down && was === 0) sound.play('chirp'); pet.land += (down - pet.land) * (1 - Math.exp(-dt * 4)); const fly = 1 - pet.land;
  o.y = .03 + fly * (1.05 + Math.sin(t * 2.6) * .09 * live); let a = ((d > .3 ? Math.atan2(dx, dz) : Math.atan2(you.x - o.x, you.z - o.z)) - g.rotation.y) % (Math.PI * 2); if (a > Math.PI) a -= Math.PI * 2; if (a < -Math.PI) a += Math.PI * 2; g.rotation.y += a * (1 - Math.exp(-dt * 7));
  g.rotation.x = Math.min(.35, d * .12) * fly; pet.wings.forEach((w, i) => { const s = i ? 1 : -1; w.rotation.z = s * (fly * (.25 + Math.sin(t * 15) * .6 * live) - pet.land * .15); w.rotation.y = s * pet.land * .75; });
}
let overview = true, yaw = 0, pitch = .66, dist = 11, follow = null; const keys = new Set(), focus = new THREE.Vector3(0, 0, 0), cam = { yaw: 0, pitch: 1.02, dist: 50 };
function setMap(v) { overview = v; $('#btn-map').textContent = v ? 'Walk around' : 'Overview'; } setMap(true);
function walkTo(x, z) { you.path = route(you.x, you.z, x, z); follow = null; setMap(false); }
// In a meeting you stand at the near end of the table, facing it, so nobody is hidden.
const FLOOR = [8, 12.1]; function takeFloor() { walkTo(...FLOOR); }
function visit(id) { const s = staff.get(id)?.spot ?? deskOf.get(id); if (s) { walkTo(s.x + 1.1, s.z + .5); } }
const typing = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || $('#report').open || $('#hire').open || $('#account').open || $('#sound').open;
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return; const k = e.key.toLowerCase();
  if (/^(w|a|s|d|arrow.*)$/.test(k) && !(k.startsWith('arrow') && e.target.closest?.('#panel,#roster'))) { keys.add(k); you.path = []; if (overview) setMap(false); e.preventDefault(); }
  else if (k === 'shift') { if (!e.repeat) { const n = performance.now(); if (n - lastShift < 320 && !overview) { dash(); lastShift = 0; } else lastShift = n; } keys.add(k); } else if (k === 'e' && near) select(near); else if (k === 'm') setMap(!overview); else if (k === 'l') showList(!listOn); else if (k === 'k') setSound({ on: !snd.on }); else if (k === 'r') openReport(); else if (k === 'n') { e.preventDefault(); openHire(); } else if (k === 'escape') select(null);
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
    if (live || close && id === near || id === selected) label(id, a.status, a.title, group?.speaking.includes(id) ? 'Speaking' : group?.members.includes(id) ? '' : a.status === 'working' || a.status === 'needs' ? a.action : a.status === 'idle' ? 'Finished, your turn' : '', p, 1.72);
  }
  label('you', 'you', 'You', '', you, 1.78); for (const [id, l] of labels) if (!l.seen) { l.e.remove(); labels.delete(id); }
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
  if ((f || r) && !vanish) {
    const n = Math.hypot(f, r), dx = (-Math.sin(yaw) * f + Math.cos(yaw) * r) / n * you.speed * dt, dz = (-Math.cos(yaw) * f - Math.sin(yaw) * r) / n * you.speed * dt;
    const stuck = isSolid(you.x, you.z); if (stuck || !isSolid(you.x + dx, you.z)) you.at(Math.min(21.6, Math.max(-21.6, you.x + dx)), you.z); if (stuck || !isSolid(you.x, you.z + dz)) you.at(you.x, Math.min(14.6, Math.max(-14.6, you.z + dz)));
    you.face = Math.atan2(dx, dz); you.walking = true;
  }
  if (inRoom() && !you.path.length && !you.walking && Math.hypot(you.x - FLOOR[0], you.z - FLOOR[1]) < .4) you.face = Math.PI;
  you.step(dt, t, 'you'); stepSmoke(dt); stepPet(dt, t); near = null; let nd = 2.3;
  for (const [id, p] of staff) { const a = byId(id); p.step(dt, t, group?.speaking.includes(id) ? 'speak' : inMeet(id) ? 'talk' : a?.status); const d = Math.hypot(p.x - you.x, p.z - you.z); if (d < nd) { nd = d; near = id; } }
  const pr = $('#prompt'), show = near && !overview && near !== selected && !inMeet(near); pr.hidden = !show; if (show && pr.dataset.id !== near) { pr.dataset.id = near; pr.replaceChildren(el('b', '', 'E'), 'Talk to ' + byId(near).title); }
  const k = calm ? 1 : 1 - Math.exp(-dt * 6);
  // keep the view centred in the part of the window the side panels leave free
  const left = innerWidth > 900 && listOn ? 266 : 0, right = !$('#panel').hidden && innerWidth > 560 ? (selected === 'group' ? 484 : 424) : 0, want = (right - left) / 2;
  shift += (want - shift) * k; camera.setViewOffset(innerWidth, innerHeight, shift, 0, innerWidth, innerHeight);
  const aspect = Math.min(1, (innerWidth - left - right) / innerHeight / 1.62);
  const go = overview ? { x: 0, y: 0, z: .5, yaw: 0, pitch: 1.02, dist: 48 / aspect } : { x: you.x, y: .9, z: you.z, yaw, pitch, dist };
  if (!overview && inRoom() && !drag && !you.path.length && !you.walking && you.x > 4 && you.x < 12 && you.z > 2) Object.assign(go, { x: 8, y: 1.5, z: 6.4, yaw: 0, pitch: group ? .38 : .3, dist: group ? 14.5 : 11 });
  focus.x += (go.x - focus.x) * k; focus.y += (go.y - focus.y) * k; focus.z += (go.z - focus.z) * k; cam.yaw += (go.yaw - cam.yaw) * k; cam.pitch += (go.pitch - cam.pitch) * k; cam.dist += (go.dist - cam.dist) * k;
  camera.position.set(focus.x + Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, focus.y + Math.sin(cam.pitch) * cam.dist, focus.z + Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist); camera.lookAt(focus); camera.updateMatrixWorld();
  if (!calm) { loungeFire.forEach((m, i) => { m.scale.set(1, .85 + Math.sin(t * (7 + i * 2.3) + i) * .22, 1); m.rotation.z = Math.sin(t * 5 + i * 2) * .1; }); cat.scale.y = 1.35 * (1 + Math.sin(t * 1.6) * .035); }
  drawLabels(); renderer.render(scene, camera); requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => { if (all.length) { drawBoards(); drawRoster(); } }, 60e3);
