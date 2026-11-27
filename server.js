// server.js  —  npm i express socket.io  &&  node server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;

const BUTTONS = 5;   // عدد الأزرار (واحد منها فخ)
const ENTRY = 10;    // رهان الدخول (عملات افتراضية)
const PENALTY = 20;  // غرامة الزر الخطأ
const rooms = {};

function publicState(r) {
  return {
    players: r.players.map(p => ({ id: p.id, name: p.name, hands: p.hands, coins: p.coins })),
    host: r.host, started: r.started, buttons: BUTTONS,
    pressed: r.pressed, turn: r.started ? (r.players[r.turn] || {}).id : null, pot: r.pot
  };
}
function send(code) { if (rooms[code]) io.to(code).emit('state', publicState(rooms[code])); }
function alive(r) { return r.players.filter(p => p.hands > 0); }
function newRound(r) { r.trap = Math.floor(Math.random() * BUTTONS); r.pressed = []; }
function nextTurn(r) {
  for (let i = 1; i <= r.players.length; i++) {
    const j = (r.turn + i) % r.players.length;
    if (r.players[j].hands > 0) { r.turn = j; return; }
  }
}
function checkWin(code, r) {
  const left = alive(r);
  if (left.length === 1) {
    left[0].coins += r.pot;
    io.to(code).emit('win', { name: left[0].name, pot: r.pot });
    r.started = false; r.pot = 0;
    return true;
  }
  return false;
}

io.on('connection', socket => {
  let code = null;

  socket.on('join', ({ room, name }) => {
    code = String(room || '').trim().toUpperCase().slice(0, 8);
    if (!code) return;
    if (!rooms[code]) rooms[code] = { players: [], host: socket.id, started: false, turn: 0, pressed: [], trap: 0, pot: 0 };
    const r = rooms[code];
    if (r.started) return socket.emit('msg', 'اللعبة بدأت، انتظر الجولة القادمة');
    if (r.players.length >= 6) return socket.emit('msg', 'الغرفة ممتلئة');
    r.players.push({ id: socket.id, name: String(name || 'لاعب').slice(0, 12), hands: 2, coins: 100 });
    socket.join(code);
    send(code);
  });

  socket.on('start', () => {
    const r = rooms[code];
    if (!r || r.host !== socket.id || r.started || r.players.length < 2) return;
    r.started = true; r.pot = 0; r.turn = 0;
    r.players.forEach(p => { p.hands = 2; const bet = Math.min(ENTRY, p.coins); p.coins -= bet; r.pot += bet; });
    newRound(r);
    io.to(code).emit('msg', 'بدأت اللعبة! الصندوق: ' + r.pot);
    send(code);
  });

  socket.on('press', i => {
    const r = rooms[code];
    if (!r || !r.started) return;
    const p = r.players[r.turn];
    if (!p || p.id !== socket.id || r.pressed.includes(i) || i < 0 || i >= BUTTONS) return;
    r.pressed.push(i);
    if (i === r.trap) {
      p.hands -= 1;
      const fine = Math.min(PENALTY, p.coins); p.coins -= fine; r.pot += fine;
      io.to(code).emit('chop', { id: p.id, name: p.name, out: p.hands === 0 });
      if (!checkWin(code, r)) { newRound(r); nextTurn(r); }
    } else {
      io.to(code).emit('safe', { name: p.name });
      nextTurn(r);
    }
    send(code);
  });

  socket.on('disconnect', () => {
    const r = rooms[code];
    if (!r) return;
    const idx = r.players.findIndex(p => p.id === socket.id);
    if (idx === -1) return;
    r.players.splice(idx, 1);
    if (!r.players.length) { delete rooms[code]; return; }
    if (r.host === socket.id) r.host = r.players[0].id;
    if (idx < r.turn) r.turn--;
    if (r.turn >= r.players.length) r.turn = 0;
    if (r.started && !checkWin(code, r) && r.players[r.turn].hands === 0) nextTurn(r);
    send(code);
  });
});

const PAGE = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>الزر الخطأ 3D</title>
<style>
 html,body{margin:0;height:100%;overflow:hidden;background:#000;font-family:system-ui,sans-serif;color:#eee}
 canvas{display:block;touch-action:none}
 .ui{position:fixed;left:0;right:0;text-align:center;pointer-events:none}
 #top{top:10px;font-size:18px;text-shadow:0 2px 6px #000}
 #msg{bottom:90px;font-size:22px;font-weight:bold;text-shadow:0 2px 8px #000}
 #startBtn{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);display:none}
 #join{position:fixed;inset:0;background:radial-gradient(#3a0d0d,#000);display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:5}
 input,button{font-size:18px;padding:12px;margin:6px;border-radius:12px;border:0;width:240px;text-align:center}
 button{background:#b0181f;color:#fff;font-weight:bold}
 #flash{position:fixed;inset:0;background:#c00;opacity:0;pointer-events:none;transition:opacity .5s}
</style>
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js"}}</script>
</head><body>
<div id="join">
 <h1>🔪 الزر الخطأ</h1>
 <input id="name" placeholder="اسمك">
 <input id="room" placeholder="رمز الغرفة (مثلاً ORAN1)">
 <button id="joinBtn">دخول</button>
</div>
<div id="top" class="ui"></div>
<div id="msg" class="ui"></div>
<button id="startBtn">ابدأ اللعبة</button>
<div id="flash"></div>
<script src="/socket.io/socket.io.js"></script>
<script type="module">
import * as THREE from 'three';
const socket = io();
const $ = id => document.getElementById(id);
let st = null, holdUntil = 0, camYaw = 0, dragYaw = 0;
const anims = [];

// --- المشهد ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070707);
scene.fog = new THREE.Fog(0x070707, 9, 22);
const cam = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 100);
const ren = new THREE.WebGLRenderer({ antialias: true });
ren.setPixelRatio(Math.min(devicePixelRatio, 2));
ren.setSize(innerWidth, innerHeight);
ren.shadowMap.enabled = true;
document.body.appendChild(ren.domElement);
addEventListener('resize', () => { cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); ren.setSize(innerWidth, innerHeight); });

const amb = new THREE.AmbientLight(0xffffff, 0.25); scene.add(amb);
const lamp = new THREE.SpotLight(0xffd9a0, 80, 20, Math.PI / 4, 0.5, 1.5);
lamp.position.set(0, 7, 0); lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024);
scene.add(lamp, lamp.target);
const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffe0a0 }));
bulb.position.set(0, 6.8, 0); scene.add(bulb);

const wood = new THREE.MeshStandardMaterial({ color: 0x6b3e1f, roughness: 0.7 });
const table = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 0.3, 48), wood);
table.position.y = -0.15; table.receiveShadow = true; scene.add(table);
const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.8, 2, 24), wood);
leg.position.y = -1.3; scene.add(leg);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x1a1a1a }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -2.3; floor.receiveShadow = true; scene.add(floor);

const seats = new THREE.Group(); scene.add(seats);
const btns = new THREE.Group(); scene.add(btns);
let handMeshes = {}, seatAngles = {};
const skin = new THREE.MeshStandardMaterial({ color: 0xe0b48a });

function label(line1, line2, color) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 100;
  const x = cv.getContext('2d');
  x.fillStyle = 'rgba(0,0,0,0.65)'; x.fillRect(0, 0, 256, 100);
  x.fillStyle = color; x.font = 'bold 30px sans-serif'; x.textAlign = 'center'; x.direction = 'rtl';
  x.fillText(line1, 128, 40); x.fillText(line2, 128, 85);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false }));
  s.scale.set(1.7, 0.66, 1); return s;
}

function buildPlayers() {
  seats.clear(); handMeshes = {}; seatAngles = {};
  const n = st.players.length;
  st.players.forEach((p, i) => {
    const a = (i / n) * Math.PI * 2; seatAngles[p.id] = a;
    const g = new THREE.Group();
    g.position.set(Math.sin(a) * 3.9, 0, Math.cos(a) * 3.9);
    g.lookAt(0, 0, 0);
    const out = st.started && p.hands === 0, turn = p.id === st.turn;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 1.4, 16),
      new THREE.MeshStandardMaterial({ color: out ? 0x444444 : (p.id === socket.id ? 0x8e1b1b : 0x2c3e50) }));
    body.position.y = 0.2; body.castShadow = true; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.35, 16, 16), out ? new THREE.MeshStandardMaterial({ color: 0x555555 }) : skin);
    head.position.y = out ? 0.9 : 1.2; head.castShadow = true; g.add(head);
    if (turn) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.05, 8, 32), new THREE.MeshBasicMaterial({ color: 0xf1c40f }));
      ring.rotation.x = Math.PI / 2; ring.position.y = -0.45; g.add(ring);
    }
    const hs = [];
    for (let k = 0; k < p.hands; k++) {
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 12), skin);
      h.scale.set(1, 0.6, 1.3); h.position.set(k ? 0.35 : -0.35, 0.12, 0.8); h.castShadow = true;
      g.add(h); hs.push(h);
    }
    handMeshes[p.id] = hs;
    const l2 = out ? '💀' : ('✋'.repeat(p.hands) + ' ' + p.coins + '🪙');
    const lb = label(p.name + (p.id === socket.id ? ' (أنت)' : ''), l2, turn ? '#f1c40f' : '#ffffff');
    lb.position.y = 2.1; g.add(lb);
    seats.add(g);
  });
}

function buildButtons() {
  btns.clear();
  if (!st.started) return;
  for (let i = 0; i < st.buttons; i++) {
    const a = (i / st.buttons) * Math.PI * 2, done = st.pressed.includes(i);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.15, 24), new THREE.MeshStandardMaterial({ color: 0x888888, metalness: 0.8, roughness: 0.3 }));
    base.position.set(Math.sin(a) * 1.3, 0.07, Math.cos(a) * 1.3);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.2, 24),
      new THREE.MeshStandardMaterial({ color: done ? 0x27ae60 : 0xc0392b, emissive: done ? 0x0a3d1f : 0x330000 }));
    top.position.set(base.position.x, done ? 0.17 : 0.25, base.position.z);
    top.castShadow = true;
    base.userData.i = i; top.userData.i = i; top.userData.done = done;
    btns.add(base, top);
  }
}

function apply(s) {
  st = s; buildPlayers(); buildButtons();
  $('top').textContent = '💰 الصندوق: ' + s.pot + '  ·  اللاعبون: ' + s.players.length;
  $('startBtn').style.display = (!s.started && s.host === socket.id && s.players.length > 1) ? 'block' : 'none';
  if (s.started && s.turn === socket.id) say('👉 دورك! اضغط زراً');
  else if (s.started) { const t = s.players.find(p => p.id === s.turn); if (t) say('دور ' + t.name + '...'); }
  else if (s.players.length < 2) say('انتظر لاعباً آخر...');
}
function say(t) { $('msg').textContent = t; }

// --- الصوت ---
let ac = null;
function tone(f, d, type, vol) {
  try {
    ac = ac || new AudioContext();
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.value = f; g.gain.value = vol || 0.2;
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + d);
    o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + d);
  } catch (e) {}
}

// --- اللمس ---
const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
let downX = 0, lastX = 0, dragging = false;
ren.domElement.addEventListener('pointerdown', e => { downX = lastX = e.clientX; dragging = true; });
ren.domElement.addEventListener('pointermove', e => { if (!dragging) return; dragYaw += (e.clientX - lastX) * 0.005; lastX = e.clientX; });
ren.domElement.addEventListener('pointerup', e => {
  dragging = false;
  if (Math.abs(e.clientX - downX) > 8 || !st || !st.started || st.turn !== socket.id) return;
  ptr.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ptr, cam);
  const hit = ray.intersectObjects(btns.children)[0];
  if (hit && !st.pressed.includes(hit.object.userData.i)) {
    btns.children.forEach(m => { if (m.userData.i === hit.object.userData.i && m.geometry.parameters.radiusTop === 0.33) m.position.y = 0.17; });
    tone(220, 0.1, 'square', 0.15);
    socket.emit('press', hit.object.userData.i);
  }
});

// --- الأحداث ---
$('joinBtn').onclick = () => {
  socket.emit('join', { room: $('room').value, name: $('name').value });
  $('join').style.display = 'none';
  tone(440, 0.1);
};
$('startBtn').onclick = () => socket.emit('start');
socket.on('msg', say);
socket.on('state', s => {
  const wait = holdUntil - Date.now();
  if (wait > 0) setTimeout(() => apply(s), wait); else apply(s);
});
socket.on('safe', d => { say('✅ ' + d.name + ' نجا!'); tone(660, 0.2); tone(880, 0.3); });
socket.on('chop', d => {
  holdUntil = Date.now() + 1800;
  say('😨 ...');
  amb.intensity = 0.05; lamp.intensity = 20;
  for (let k = 0; k < 4; k++) setTimeout(() => tone(60, 0.15, 'sine', 0.5), k * 220);
  const hs = handMeshes[d.id] || [], hand = hs[hs.length - 1];
  if (!hand) return;
  const wp = new THREE.Vector3(); hand.getWorldPosition(wp);
  const knife = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.04), new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 1, roughness: 0.2 }));
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 12), new THREE.MeshStandardMaterial({ color: 0x3b2314 }));
  grip.rotation.z = Math.PI / 2; grip.position.set(0.7, 0.15, 0);
  knife.add(blade, grip); knife.position.set(wp.x, 5, wp.z); knife.castShadow = true;
  scene.add(knife);
  let t = 0, hit = false;
  anims.push(dt => {
    t += dt;
    if (t < 0.9) return true;
    knife.position.y = Math.max(wp.y + 0.25, knife.position.y - dt * 18);
    if (!hit && knife.position.y <= wp.y + 0.26) {
      hit = true;
      say('🔪 قُطعت يد ' + d.name + (d.out ? ' 💀 وخرج!' : '!'));
      tone(90, 0.4, 'sawtooth', 0.4);
      $('flash').style.opacity = 0.6; setTimeout(() => $('flash').style.opacity = 0, 150);
      if (navigator.vibrate) navigator.vibrate([200, 80, 200]);
      shake = 0.5;
      const v = new THREE.Vector3((Math.random() - 0.5) * 4, 5, (Math.random() - 0.5) * 4);
      anims.push(dt2 => {
        v.y -= 12 * dt2; hand.position.addScaledVector(v, dt2); hand.rotation.x += dt2 * 10;
        hand.scale.multiplyScalar(0.97); return hand.scale.x > 0.05;
      });
    }
    if (t > 1.7) { scene.remove(knife); amb.intensity = 0.25; lamp.intensity = 80; return false; }
    return true;
  });
});
socket.on('win', d => {
  setTimeout(() => { say('🏆 الفائز: ' + d.name + ' وربح ' + d.pot + ' عملة'); [523, 659, 784, 1046].forEach((f, k) => setTimeout(() => tone(f, 0.3), k * 150)); }, 1900);
});

// --- الحلقة ---
let shake = 0, last = performance.now();
function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.05); last = now;
  for (let i = anims.length - 1; i >= 0; i--) if (!anims[i](dt)) anims.splice(i, 1);
  let target = 0;
  if (st && st.turn && seatAngles[st.turn] !== undefined) target = seatAngles[st.turn];
  else if (st && seatAngles[socket.id] !== undefined) target = seatAngles[socket.id];
  let diff = target - camYaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  camYaw += diff * Math.min(1, dt * 2);
  const yaw = camYaw + dragYaw;
  cam.position.set(Math.sin(yaw) * 7.5, 6, Math.cos(yaw) * 7.5);
  if (shake > 0) { cam.position.x += (Math.random() - 0.5) * shake; cam.position.y += (Math.random() - 0.5) * shake; shake -= dt; }
  cam.lookAt(0, 0, 0);
  if (!st || !st.started) seats.rotation.y = 0;
  ren.render(scene, cam);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
</script></body></html>`;

app.get('/', (req, res) => res.send(PAGE));
server.listen(PORT, () => console.log('http://localhost:' + PORT));
