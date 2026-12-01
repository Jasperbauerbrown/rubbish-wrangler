// Dashboard for the Rubbish Wrangler simulator. Talks ONLY to a transport (never to the sim directly).
// Telemetry in, JSON commands out: same contract as trashbot-control/server.py.
import { createTransport } from './transport.js';
import { arcade } from './input.js';
import {
  FIELD, OBSTACLES, raycastHit, CHASSIS_L, CHASSIS_W, INTAKE_W,
  ULTRASONIC, ULTRASONIC_NAMES, TOF, TOF_NAMES, US_MAX, TOF_MAX, LIDAR_MAX,
} from './world.js';

const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const DEG = Math.PI / 180;

// ---------- theme / palette ----------
if (Q.get('theme') === 'light' || Q.get('theme') === 'dark') document.documentElement.dataset.theme = Q.get('theme');
if (Q.has('joy')) document.body.classList.add('force-joy');
let P = {};
function readPalette() {
  const cs = getComputedStyle(document.documentElement), g = (n) => cs.getPropertyValue(n).trim();
  P = {
    bg: g('--cv-bg'), field: g('--cv-field'), grid: g('--cv-grid'), obst: g('--cv-obst'), path: g('--cv-path'),
    ink: g('--ink'), muted: g('--muted'), gold: g('--gold'), ok: g('--ok'), bad: g('--bad'), info: g('--info'),
    green: g('--green-ink'), line: g('--line'),
  };
  dirty = true;
}
let dirty = true;

// ---------- transport ----------
const transport = createTransport(location.search);
let tel = null;
let sweepSet = 0, convSet = 0;
const send = (msg) => transport.send(msg);
transport.onTelemetry((t) => { tel = t; dirty = true; });
transport.onStatus((s) => {
  const el = $('conn');
  el.className = 'badge ' + (s === 'connected' ? 'on' : s === 'connecting' ? 'wait' : 'off');
  el.textContent = s === 'connected' ? (transport.label === 'local simulation' ? 'local sim' : 'connected') : s === 'connecting' ? 'connecting…' : 'disconnected';
  document.body.classList.toggle('disconnected', s !== 'connected');
  $('nodata').classList.toggle('hidden', s === 'connected' && !!tel);
  if (s !== 'connected') $('nodata').textContent = s === 'connecting' ? 'connecting to ' + transport.label + '…' : 'disconnected. Retrying every 2 s (' + transport.label + ')';
  dirty = true;
});

// ---------- canvas helpers ----------
const sizes = new WeakMap();
const ro = new ResizeObserver((entries) => {
  for (const e of entries) sizes.set(e.target, { w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) });
  dirty = true;
});
function fit(c) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let s = sizes.get(c);
  if (!s) { s = { w: Math.round(c.clientWidth), h: Math.round(c.clientHeight) }; }
  const w = Math.max(1, s.w), h = Math.max(1, s.h);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
['map', 'robot', 'lidar', 'gauges'].forEach((id) => ro.observe($(id)));

// ---------- litter glyphs ----------
function glyph(ctx, type, x, y, r, seed) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(seed);
  if (type === 'can') {
    ctx.fillStyle = '#B9C2C9'; ctx.strokeStyle = '#6D7A84'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#E8EDF0'; ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, 7); ctx.fill();
  } else if (type === 'bottle') {
    ctx.fillStyle = '#3FA7A0'; ctx.strokeStyle = '#1F6B66'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(-r * 0.6, -r * 1.2, r * 1.2, r * 2.0, r * 0.4); ctx.fill(); ctx.stroke();
    ctx.fillRect(-r * 0.25, r * 0.7, r * 0.5, r * 0.55);
  } else if (type === 'cup') {
    ctx.fillStyle = '#D9534F'; ctx.strokeStyle = '#8E2F2C'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(-r, -r * 0.8); ctx.lineTo(r, -r * 0.8); ctx.lineTo(r * 0.6, r * 0.9); ctx.lineTo(-r * 0.6, r * 0.9); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillRect(-r * 0.85, -r * 0.2, r * 1.7, r * 0.4);
  } else { // wrapper
    ctx.fillStyle = '#E26AA2'; ctx.strokeStyle = '#9B3C6C'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, -r * 1.1); ctx.lineTo(r * 1.1, 0); ctx.lineTo(0, r * 1.1); ctx.lineTo(-r * 1.1, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(-r * 0.5, 0); ctx.lineTo(r * 0.5, 0); ctx.stroke();
  }
  ctx.restore();
}
const spin = (x, y) => (x * 13.1 + y * 7.7) % 3.14;

// ---------- map ----------
const overlay = { lidar: true, us: true, tof: true };
$('ov-lidar').onchange = (e) => { overlay.lidar = e.target.checked; dirty = true; };
$('ov-us').onchange = (e) => { overlay.us = e.target.checked; dirty = true; };
$('ov-tof').onchange = (e) => { overlay.tof = e.target.checked; dirty = true; };

const worldOf = () => ({ field: (tel && tel.world && tel.world.field) || FIELD, obst: (tel && tel.world && tel.world.obstacles) || OBSTACLES });

function drawMap() {
  const { ctx, w, h } = fit($('map'));
  const { field, obst } = worldOf();
  const S = Math.min(w, h) / field, Y = (wy) => h - wy * S, X = (wx) => wx * S;
  ctx.fillStyle = P.bg; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = P.field; ctx.fillRect(0, 0, field * S, h);
  ctx.strokeStyle = P.grid; ctx.lineWidth = 1; ctx.beginPath();
  for (let m = 5; m < field; m += 5) { ctx.moveTo(X(m), 0); ctx.lineTo(X(m), h); ctx.moveTo(0, Y(m)); ctx.lineTo(field * S, Y(m)); }
  ctx.stroke();
  ctx.strokeRect(0.5, 0.5, field * S - 1, h - 1);
  ctx.fillStyle = P.muted; ctx.font = '10px "Segoe UI", sans-serif'; ctx.textAlign = 'left';
  for (let m = 5; m < field; m += 5) ctx.fillText(m + ' m', X(m) + 3, h - 4);
  ctx.fillStyle = P.obst;
  for (const [bx, by, bw, bh] of obst) ctx.fillRect(X(bx), Y(by + bh), bw * S, bh * S);
  if (!tel) return;
  const gx = tel.gps.x, gy = tel.gps.y, hd = tel.gps.heading, hr = hd * DEG;
  const toW = (lx, ly) => [gx + lx * Math.cos(hr) - ly * Math.sin(hr), gy + lx * Math.sin(hr) + ly * Math.cos(hr)];
  // litter (only when the telemetry carries it)
  if (tel.litter && tel.litter.items) {
    const r = Math.max(2.5, 0.16 * S);
    for (const [lx, ly, type] of tel.litter.items) glyph(ctx, type, X(lx), Y(ly), r, spin(lx, ly));
  }
  // path trace
  if (tel.path && tel.path.length > 1) {
    ctx.strokeStyle = P.path; ctx.globalAlpha = 0.9; ctx.lineWidth = 2; ctx.beginPath();
    tel.path.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))));
    ctx.stroke(); ctx.globalAlpha = 1;
  }
  // sensor overlays
  if (overlay.lidar && tel.lidar) {
    ctx.strokeStyle = P.info; ctx.globalAlpha = 0.16; ctx.lineWidth = 1; ctx.beginPath();
    for (const [ang, d] of tel.lidar) {
      const a = (hd + ang) * DEG, dd = Math.min(d, LIDAR_MAX);
      ctx.moveTo(X(gx), Y(gy)); ctx.lineTo(X(gx + Math.cos(a) * dd), Y(gy + Math.sin(a) * dd));
    }
    ctx.stroke(); ctx.globalAlpha = 1;
    ctx.fillStyle = P.info;
    for (const [ang, d] of tel.lidar) {
      if (d >= LIDAR_MAX - 0.1) continue;
      const a = (hd + ang) * DEG;
      ctx.fillRect(X(gx + Math.cos(a) * d) - 1, Y(gy + Math.sin(a) * d) - 1, 2, 2);
    }
  }
  if (overlay.us && tel.ultrasonic) {
    const half = 15 * DEG;
    ULTRASONIC.forEach(([lx, ly, a], i) => {
      const d = tel.ultrasonic[i]; if (d == null) return;
      const [ox, oy] = toW(lx, ly), wa = (hd + a) * DEG;
      ctx.fillStyle = d < 1 ? P.bad : P.gold; ctx.globalAlpha = 0.28;
      ctx.beginPath(); ctx.moveTo(X(ox), Y(oy));
      ctx.arc(X(ox), Y(oy), d * S, -(wa + half), -(wa - half)); // canvas y is flipped
      ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
    });
  }
  if (overlay.tof && tel.tof) {
    ctx.strokeStyle = P.ok; ctx.lineWidth = 1.5; ctx.beginPath();
    TOF.forEach(([lx, ly, a], i) => {
      if (i === 1) return; // forward-down looks at the ground, not along a ray
      const d = tel.tof[i]; if (d == null) return;
      const [ox, oy] = toW(lx, ly), wa = (hd + a) * DEG;
      ctx.moveTo(X(ox), Y(oy)); ctx.lineTo(X(ox + Math.cos(wa) * d), Y(oy + Math.sin(wa) * d));
    });
    ctx.stroke();
  }
  // robot
  ctx.save(); ctx.translate(X(gx), Y(gy)); ctx.rotate(-hr);
  const k = Math.max(1, 14 / (CHASSIS_L * S)); // keep it visible on small screens
  const L = CHASSIS_L * S * k, W = CHASSIS_W * S * k, IW = INTAKE_W * S * k;
  ctx.fillStyle = P.green; ctx.strokeStyle = P.bg; ctx.lineWidth = 1;
  ctx.fillRect(-L / 2, -W / 2, L, W); ctx.strokeRect(-L / 2, -W / 2, L, W);
  const sweeping = tel.sweeper && tel.sweeper.speed > 0.3;
  ctx.fillStyle = sweeping ? P.gold : P.muted; ctx.fillRect(L / 2, -IW / 2, Math.max(2, 0.08 * S * k), IW);
  ctx.fillStyle = P.bg; ctx.beginPath(); ctx.moveTo(L * 0.32, 0); ctx.lineTo(-L * 0.1, -W * 0.28); ctx.lineTo(-L * 0.1, W * 0.28); ctx.closePath(); ctx.fill();
  ctx.restore();
}

// ---------- 2-D LiDAR ----------
function drawLidar() {
  const { ctx, w, h } = fit($('lidar'));
  ctx.fillStyle = P.bg; ctx.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2, R = Math.min(cx, cy) - 8, scale = R / LIDAR_MAX;
  ctx.strokeStyle = P.grid; ctx.lineWidth = 1; ctx.fillStyle = P.muted; ctx.font = '10px "Segoe UI", sans-serif'; ctx.textAlign = 'left';
  for (let i = 1; i <= 4; i++) { ctx.beginPath(); ctx.arc(cx, cy, R * i / 4, 0, 7); ctx.stroke(); ctx.fillText(3 * i + ' m', cx + R * i / 4 * 0.707 + 2, cy - R * i / 4 * 0.707 - 2); }
  if (!tel || !tel.lidar) return;
  for (const [ang, d] of tel.lidar) {
    if (d >= LIDAR_MAX - 0.1) continue;
    const a = ang * DEG;
    ctx.fillStyle = d < 2 ? P.bad : P.info;
    ctx.fillRect(cx + Math.cos(a) * d * scale - 1.5, cy - Math.sin(a) * d * scale - 1.5, 3, 3);
  }
  ctx.fillStyle = P.green; ctx.fillRect(cx - 4, cy - 4, 8, 8);
  ctx.strokeStyle = P.gold; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + 16, cy); ctx.stroke();
}

// ---------- robot top-down ----------
function drawRobot() {
  const { ctx, w, h } = fit($('robot'));
  ctx.fillStyle = P.bg; ctx.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2, s = (Math.min(w / 2 - 22, h / 2 - 14)) / 3.2; // px per metre; 3.2 m radius shown
  const at = (lx, ly) => [cx + lx * s, cy - ly * s];
  ctx.strokeStyle = P.grid; ctx.lineWidth = 1; ctx.fillStyle = P.muted; ctx.font = '9px ui-monospace, Consolas, monospace'; ctx.textAlign = 'left';
  for (let m = 1; m <= 3; m++) { ctx.beginPath(); ctx.arc(cx, cy, m * s, 0, 7); ctx.stroke(); ctx.fillText(m + ' m', cx + m * s * 0.707 + 2, cy - m * s * 0.707); }
  const hw = CHASSIS_L / 2, hh = CHASSIS_W / 2;
  // wheels
  ctx.fillStyle = P.obst;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) { const [px, py] = at(sx * hw * 0.55, sy * (hh + 0.03)); ctx.fillRect(px - 0.12 * s, py - 0.06 * s, 0.24 * s, 0.12 * s); }
  // chassis
  const [x0, y0] = at(-hw, hh);
  ctx.fillStyle = P.green; ctx.globalAlpha = 0.9; ctx.fillRect(x0, y0, CHASSIS_L * s, CHASSIS_W * s); ctx.globalAlpha = 1;
  ctx.strokeStyle = P.muted; ctx.strokeRect(x0, y0, CHASSIS_L * s, CHASSIS_W * s);
  // intake
  const sweeping = tel && tel.sweeper && tel.sweeper.speed > 0.3;
  const [ix, iy] = at(hw, INTAKE_W / 2);
  ctx.fillStyle = sweeping ? P.gold : P.muted; ctx.fillRect(ix, iy, Math.max(3, 0.09 * s), INTAKE_W * s);
  ctx.fillStyle = P.bg; ctx.beginPath(); const [ax, ay] = at(0.3, 0), [bx, by] = at(-0.15, 0.17), [qx, qy] = at(-0.15, -0.17);
  ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(qx, qy); ctx.closePath(); ctx.fill();
  if (!tel) return;
  ctx.font = '9px ui-monospace, Consolas, monospace';
  // ultrasonic cones + readings at the corners
  if (tel.ultrasonic) ULTRASONIC.forEach(([lx, ly, a], i) => {
    const d = tel.ultrasonic[i], ar = a * DEG, half = 15 * DEG, near = d < 1;
    const [px, py] = at(lx, ly), dd = Math.min(d, 3.2) * s;
    ctx.fillStyle = near ? P.bad : P.gold; ctx.globalAlpha = 0.25;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.arc(px, py, dd, -(ar + half), -(ar - half)); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = near ? P.bad : P.gold; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(ar) * dd, py - Math.sin(ar) * dd); ctx.stroke();
    const tx = px + Math.cos(ar) * (dd + 4), ty = py - Math.sin(ar) * (dd + 4);
    ctx.fillStyle = P.ink; ctx.textAlign = Math.cos(ar) >= 0 ? 'left' : 'right';
    ctx.fillText('US-' + ULTRASONIC_NAMES[i] + ' ' + d.toFixed(2), clamp(tx, 4, w - 4), clamp(ty + (Math.sin(ar) > 0 ? -2 : 9), 10, h - 3));
  });
  // ToF beams
  if (tel.tof) TOF.forEach(([lx, ly, a], i) => {
    const d = tel.tof[i]; if (d == null) return;
    const [px, py] = at(lx, ly);
    ctx.strokeStyle = P.ok; ctx.lineWidth = 2;
    if (i === 1) { // forward-down: ground ahead of the intake
      ctx.beginPath(); ctx.arc(px + 0.3 * s, py, 3, 0, 7); ctx.stroke();
      ctx.fillStyle = P.ok; ctx.textAlign = 'left'; ctx.fillText('ToF-dn ' + d.toFixed(2), px + 0.3 * s + 7, py + 14);
      return;
    }
    const dd = Math.min(d, 3.2) * s, ar = a * DEG;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(ar) * dd, py - Math.sin(ar) * dd); ctx.stroke();
    ctx.fillStyle = P.ok; ctx.textAlign = Math.cos(ar) > 0.5 ? 'left' : 'center';
    ctx.fillText('ToF-' + TOF_NAMES[i] + ' ' + d.toFixed(2), clamp(px + Math.cos(ar) * (dd + 4), 4, w - 60), clamp(py - Math.sin(ar) * (dd + 4) + (Math.sin(ar) > 0 ? -3 : 11), 10, h - 3));
  });
}

// ---------- gauges ----------
function gauge(ctx, x, y, r, value, label, color) {
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
  ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.strokeStyle = P.grid; ctx.beginPath(); ctx.arc(x, y, r, a0, a1); ctx.stroke();
  const mid = (a0 + a1) / 2, a = a0 + (a1 - a0) * clamp((value + 1) / 2, 0, 1);
  ctx.strokeStyle = color; ctx.beginPath(); ctx.arc(x, y, r, Math.min(mid, a), Math.max(mid, a)); ctx.stroke();
  ctx.lineCap = 'butt';
  ctx.fillStyle = P.ink; ctx.font = '600 13px ui-monospace, Consolas, monospace'; ctx.textAlign = 'center';
  ctx.fillText(value.toFixed(2), x, y + 5);
  ctx.fillStyle = P.muted; ctx.font = '11px "Segoe UI", sans-serif';
  ctx.fillText(label, x, y + r + 16);
}
function drawGauges() {
  const c = $('gauges'), sz = sizes.get(c) || { w: c.clientWidth };
  const cols = sz.w >= 440 ? 4 : 2, cell = sz.w / cols, cellH = Math.round(clamp(cell * 0.95, 100, 130)), rows = 4 / cols;
  const want = rows * cellH + 'px';
  if (c.style.height !== want) { c.style.height = want; return; } // RO fires again with the new size
  const { ctx, w, h } = fit(c);
  ctx.fillStyle = P.bg; ctx.fillRect(0, 0, w, h);
  if (!tel) return;
  const r = Math.min(cell * 0.34, cellH * 0.33);
  const vals = [[tel.motors.left.speed, 'L motor', P.info], [tel.motors.right.speed, 'R motor', P.info], [tel.sweeper.speed, 'sweeper', P.ok], [tel.conveyor.speed, 'conveyor', P.gold]];
  vals.forEach(([v, label, col], i) => gauge(ctx, (i % cols + 0.5) * cell, Math.floor(i / cols) * cellH + cellH * 0.42, r, v, label, col));
}

// ---------- cameras ----------
const FOV = 70 * DEG, CAM_H = 0.5;
const camEls = [];
function buildCams(n) {
  const div = $('cams'); div.innerHTML = '';
  camEls.length = 0;
  for (let i = 0; i < n; i++) {
    const wrap = document.createElement('div'); wrap.className = 'cam';
    const c = document.createElement('canvas'); c.width = 240; c.height = 150;
    const label = document.createElement('span'); label.className = 'label';
    wrap.append(c, label); div.append(wrap);
    camEls.push({ c, label, ctx: c.getContext('2d'), state: '' });
  }
}
function drawCamView(ctx, w, h) {
  const { field, obst } = worldOf();
  const gx = tel.gps.x, gy = tel.gps.y, hd = tel.gps.heading;
  const hor = h * 0.5, Pj = (w / 2) / Math.tan(FOV / 2);
  const sky = ctx.createLinearGradient(0, 0, 0, hor); sky.addColorStop(0, '#6FA6D8'); sky.addColorStop(1, '#CFE3F1');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, hor);
  const gnd = ctx.createLinearGradient(0, hor, 0, h); gnd.addColorStop(0, '#8E9B70'); gnd.addColorStop(1, '#5E6B47');
  ctx.fillStyle = gnd; ctx.fillRect(0, hor, w, h - hor);
  const step = 3;
  for (let px = 0; px < w; px += step) {
    const off = Math.atan((w / 2 - (px + step / 2)) / Pj); // left of centre is positive (CCW)
    const hit = raycastHit(gx, gy, hd + off / DEG, 40, obst, field);
    const dp = Math.max(0.2, hit.d * Math.cos(off));
    const top = hor - ((hit.kind === 'box' ? 1.0 : 0.9) - CAM_H) * Pj / dp, bot = hor + CAM_H * Pj / dp;
    const fog = clamp(hit.d / 22, 0, 0.7);
    ctx.fillStyle = hit.kind === 'box' ? '#7A6A58' : '#4C6B52';
    ctx.fillRect(px, top, step, bot - top);
    ctx.fillStyle = `rgba(207,227,241,${fog})`; ctx.fillRect(px, top, step, bot - top);
  }
  if (tel.litter && tel.litter.items) {
    const hr = hd * DEG, seen = [];
    for (const it of tel.litter.items) {
      const dx = it[0] - gx, dy = it[1] - gy, dd = Math.hypot(dx, dy);
      if (dd > 9 || dd < 0.4) continue;
      let off = Math.atan2(dy, dx) - hr; off = Math.atan2(Math.sin(off), Math.cos(off));
      const dp = dd * Math.cos(off);
      if (Math.abs(off) > FOV / 2 + 0.1 || dp < 0.3) continue;
      if (raycastHit(gx, gy, hd + off / DEG, dd, obst, field).kind !== 'none') continue;
      seen.push([dd, off, dp, it[2], it[0], it[1]]);
    }
    seen.sort((a, b) => b[0] - a[0]);
    for (const [, off, dp, type, lx, ly] of seen) {
      const sx = w / 2 - Math.tan(off) * Pj, size = clamp(0.3 * Pj / dp, 2, 40), sy = hor + CAM_H * Pj / dp - size * 0.5;
      glyph(ctx, type, sx, sy, size * 0.5, spin(lx, ly));
    }
  }
  // the intake ramp at the bottom of the frame
  ctx.fillStyle = 'rgba(20,25,22,.75)'; ctx.fillRect(0, h - 8, w, 8);
  ctx.fillStyle = (tel.sweeper && tel.sweeper.speed > 0.3) ? '#D2AE5C' : '#6b736e'; ctx.fillRect(w * 0.2, h - 8, w * 0.6, 3);
}
function drawCams() {
  const cams = (tel && tel.cameras) || [{ status: 'online', name: 'USB camera 1 (front)' }, { status: 'not simulated', name: 'USB camera 2' }];
  if (camEls.length !== cams.length) buildCams(cams.length);
  cams.forEach((cam, i) => {
    const e = camEls[i], ctx = e.ctx, w = e.c.width, h = e.c.height;
    const name = cam.name || 'cam ' + (i + 1);
    const online = cam.status === 'online';
    const text = online ? name : name + ' · ' + (cam.status === 'offline' ? 'no signal' : cam.status);
    if (e.label.textContent !== text) e.label.textContent = text;
    if (online && tel) { e.state = ''; drawCamView(ctx, w, h); return; }
    if (e.state === cam.status) return; // static tile: draw once
    e.state = cam.status;
    ctx.fillStyle = '#101412'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#2A332E'; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = -h; k < w; k += 14) { ctx.moveTo(k, h); ctx.lineTo(k + h, 0); }
    ctx.stroke();
    ctx.fillStyle = '#8A948E'; ctx.font = '13px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(cam.status === 'offline' ? 'no signal' : 'not simulated', w / 2, h / 2 + 4);
  });
}

// ---------- sensors panel / header ----------
let lastSensors = 0;
const f = (v, n = 2) => (v == null ? '–' : Number(v).toFixed(n));
function drawSensors(now) {
  if (!tel || now - lastSensors < 200) return;
  lastSensors = now;
  const rows = [];
  const g = (t) => rows.push(`<div class="grp">${t}</div>`);
  const r = (k, v) => rows.push(`<div class="r"><span>${k}</span><span>${v}</span></div>`);
  g('RPLiDAR C1 (360°, ~12 m)');
  if (tel.lidar) { const m = tel.lidar.reduce((a, b) => (b[1] < a[1] ? b : a), tel.lidar[0]); r('nearest return', `${f(m[1])} m @ ${m[0]}°`); }
  g('4× VL53L0X time-of-flight (~2 m)');
  if (tel.tof) r('fwd / fwd-down / left / right', tel.tof.map((v) => f(v)).join(' / ') + ' m');
  else if (tel.dist) r('front-bottom / front-side', f(tel.dist.front_bottom, 3) + ' / ' + f(tel.dist.front_side, 3) + ' m');
  g('4× JSN-SR04T ultrasonic (0.25 to 4.5 m)');
  r('FL / RL / RR / FR', tel.ultrasonic.map((v) => f(v)).join(' / ') + ' m');
  g('BNO080 IMU');
  r('yaw / pitch / roll', `${f(tel.imu.yaw, 1)} / ${f(tel.imu.pitch, 1)} / ${f(tel.imu.roll, 1)}°`);
  r('accel x, y, z', tel.imu.accel.map((v) => f(v)).join(', ') + ' g');
  r('gyro x, y, z', tel.imu.gyro.map((v) => f(v, 1)).join(', ') + ' °/s');
  g('GT-U7 GPS');
  r('fix', tel.gps.fix ? 'yes' : 'no');
  r('lat, lon', `${tel.gps.lat}, ${tel.gps.lon}`);
  r('speed / heading', `${f(tel.gps.speed)} m/s / ${f(tel.gps.heading, 0)}°`);
  g('Drivers and power');
  r('drivers L / R enabled', `${tel.motors.left.enabled} / ${tel.motors.right.enabled}`);
  const b = tel.battery;
  r('pack (24 V LiFePO4, 8S 20 Ah)', `${f(b.v)} V, ${f(b.soc, 1)}%`);
  if (b.a != null) r('current draw', `${f(b.a, 1)} A`);
  $('sensors').innerHTML = rows.join('');
}

let lastEstop = false;
function drawHeader() {
  if (!tel) return;
  $('mode').textContent = tel.mode;
  $('gps-fix').textContent = tel.gps.fix ? 'fix' : 'no fix';
  $('batt').textContent = f(tel.battery.v) + ' V';
  $('soc').textContent = '(' + f(tel.battery.soc, 0) + '%)';
  const L = tel.litter;
  $('litter-hdr').textContent = L ? `${L.collected}/${L.total} (${Math.round(L.pct)}%)` : 'n/a';
  $('lit-n').textContent = L ? L.collected : '–';
  $('lit-t').textContent = L ? L.total : '–';
  $('lit-pct').textContent = L ? Math.round(L.pct) + '%' : '';
  $('lit-bar').style.width = (L ? L.pct : 0) + '%';
  const st = $('lit-status');
  st.classList.toggle('warn', !!(L && L.jammed));
  st.textContent = L && L.jammed ? `Jammed (${L.jam_count}). Start the conveyor to clear it.` : 'Needs the sweeper on, the conveyor on, and the robot moving forward.';
  $('jam-banner').classList.toggle('hidden', !(L && L.jammed));
  const b = $('estop-banner');
  if (tel.estop.hardware) { b.classList.remove('hidden'); b.textContent = 'E-STOP PRESSED. Click 1/2: release the hardware switch'; }
  else if (tel.estop.locked) { b.classList.remove('hidden'); b.textContent = 'E-STOP LOCKED. Click 2/2: software-unlock (no drive commands until done)'; }
  else b.classList.add('hidden');
  if (tel.estop.hardware && !lastEstop) { setSliders(0, 0); }
  lastEstop = tel.estop.hardware;
  $('nodata').classList.toggle('hidden', transport.status === 'connected');
}

// ---------- controls ----------
function setSliders(sw, cv) {
  sweepSet = sw; convSet = cv;
  $('sw').value = sw; $('cv').value = cv; $('sw-v').textContent = sw.toFixed(2); $('cv-v').textContent = cv.toFixed(2);
}
let latched = false; // a button-set drive command stays until stopped or overridden (as in the original)
$('btn-fwd').onclick = () => { stopDemo(); latched = true; send({ type: 'drive', l: 0.6, r: 0.6 }); };
$('btn-back').onclick = () => { stopDemo(); latched = true; send({ type: 'drive', l: -0.6, r: -0.6 }); };
$('btn-stop').onclick = () => { stopDemo(); latched = false; send({ type: 'drive', l: 0, r: 0 }); };
$('btn-estop').onclick = () => { stopDemo(); latched = false; send({ type: 'estop_press' }); };
$('btn-reset').onclick = () => { stopDemo(); latched = false; send({ type: 'reset' }); setSliders(0, 0); $('en-left').checked = $('en-right').checked = true; };
const bannerClick = () => { if (tel && tel.estop.hardware) send({ type: 'estop_release' }); else send({ type: 'estop_unlock' }); };
$('estop-banner').onclick = bannerClick;
$('estop-banner').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); bannerClick(); } };
$('en-left').onchange = (e) => send({ type: 'driver_enable', id: 'left', on: e.target.checked });
$('en-right').onchange = (e) => send({ type: 'driver_enable', id: 'right', on: e.target.checked });
$('sw').oninput = (e) => { stopDemo(); setSliders(+e.target.value, convSet); send({ type: 'sweeper', speed: sweepSet }); };
$('cv').oninput = (e) => { stopDemo(); setSliders(sweepSet, +e.target.value); send({ type: 'conveyor', speed: convSet }); };
$('btn-collect').onclick = () => {
  stopDemo();
  const on = sweepSet === 0 && convSet === 0;
  setSliders(on ? 0.8 : 0, on ? 0.6 : 0);
  send({ type: 'sweeper', speed: sweepSet }); send({ type: 'conveyor', speed: convSet });
};
setInterval(() => { $('btn-collect').textContent = sweepSet || convSet ? 'Stop collecting' : 'Start collecting'; }, 200);

// ---------- input: keyboard, virtual joystick, gamepad ----------
const keys = {};
const DRIVE_KEYS = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey || e.altKey || !DRIVE_KEYS.includes(k)) return;
  if (e.target instanceof HTMLInputElement && e.target.type === 'range' && k.startsWith('arrow')) return; // let sliders use arrows
  keys[k] = true; stopDemo(); e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; joy.vec = { x: 0, y: 0 }; });

const joy = { vec: { x: 0, y: 0 }, id: null };
const joyEl = $('joy'), knob = $('joy-knob');
function joyMove(e) {
  const r = joyEl.getBoundingClientRect(), R = r.width / 2 - 28;
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const len = Math.hypot(dx, dy);
  if (len > R) { dx = dx / len * R; dy = dy / len * R; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  joy.vec = { x: dx / R, y: -dy / R };
}
function joyEnd(e) {
  if (e.pointerId !== joy.id) return;
  joy.id = null; joy.vec = { x: 0, y: 0 }; knob.style.transform = '';
}
joyEl.addEventListener('pointerdown', (e) => { joy.id = e.pointerId; joyEl.setPointerCapture(e.pointerId); stopDemo(); joyMove(e); e.preventDefault(); });
joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joy.id) joyMove(e); });
joyEl.addEventListener('pointerup', joyEnd);
joyEl.addEventListener('pointercancel', joyEnd);

let padConnected = false;
window.addEventListener('gamepadconnected', () => { padConnected = true; $('pad-state').textContent = 'gamepad connected'; });
window.addEventListener('gamepaddisconnected', () => { padConnected = false; $('pad-state').textContent = ''; });
function padVec() {
  if (!navigator.getGamepads) return { x: 0, y: 0 };
  for (const p of navigator.getGamepads()) {
    if (!p || p.axes.length < 2) continue;
    let x = p.axes[0], y = -p.axes[1];
    const m = Math.hypot(x, y);
    if (m < 0.15) continue;
    const s = Math.min(1, (m - 0.15) / 0.85) / m; // radial deadzone
    return { x: x * s, y: y * s };
  }
  return { x: 0, y: 0 };
}
function keyVec() {
  let l = 0, r = 0; const k = keys;
  if (k.w || k.arrowup) { l += 1; r += 1; }
  if (k.s || k.arrowdown) { l -= 1; r -= 1; }
  if (k.a || k.arrowleft) { l -= 0.5; r += 0.5; }
  if (k.d || k.arrowright) { l += 0.5; r -= 0.5; }
  return { l: clamp(l, -1, 1), r: clamp(r, -1, 1) };
}
let lastDrive = { l: 0, r: 0 }, wasActive = false;
function inputTick() {
  let cmd = null;
  if (Math.hypot(joy.vec.x, joy.vec.y) > 0.08) cmd = arcade(joy.vec.x, joy.vec.y);
  else {
    const pv = padVec();
    if (pv.x || pv.y) { cmd = arcade(pv.x, pv.y); stopDemo(); }
    else { const kv = keyVec(); if (kv.l || kv.r) cmd = kv; }
  }
  if (cmd) {
    latched = false;
    if (Math.abs(cmd.l - lastDrive.l) > 0.01 || Math.abs(cmd.r - lastDrive.r) > 0.01) { lastDrive = cmd; send({ type: 'drive', l: cmd.l, r: cmd.r }); }
    wasActive = true;
  } else if (wasActive) {
    wasActive = false; lastDrive = { l: 0, r: 0 }; send({ type: 'drive', l: 0, r: 0 });
  }
}
setInterval(inputTick, 50);

// ---------- scripted demo (?demo=1): stops on the first user input ----------
let demo = null;
function startDemo() {
  demo = { target: null, since: 0, skip: new Set(), timer: null };
  setSliders(0.8, 0.6); send({ type: 'sweeper', speed: 0.8 }); send({ type: 'conveyor', speed: 0.6 });
  demo.timer = setInterval(() => {
    if (!tel || !tel.litter) return;
    const { field, obst } = worldOf(), g = tel.gps, now = performance.now();
    // greedy: nearest uncollected item with a clear line of sight; give up on one after 12 s
    if (!demo.target || !tel.litter.items.some((it) => it[0] === demo.target[0] && it[1] === demo.target[1]) || now - demo.since > 12000) {
      if (demo.target && now - demo.since > 12000) demo.skip.add(demo.target[0] + ',' + demo.target[1]);
      let best = null, bd = 1e9;
      for (const it of tel.litter.items) {
        if (demo.skip.has(it[0] + ',' + it[1])) continue;
        const dx = it[0] - g.x, dy = it[1] - g.y, d = Math.hypot(dx, dy);
        if (d < bd && raycastHit(g.x, g.y, Math.atan2(dy, dx) / DEG, d, obst, field).kind === 'none') { bd = d; best = it; }
      }
      demo.target = best; demo.since = now;
    }
    if (!demo.target) { send({ type: 'drive', l: -0.4, r: 0.4 }); return; }
    const dx = demo.target[0] - g.x, dy = demo.target[1] - g.y;
    let e = Math.atan2(dy, dx) / DEG - g.heading;
    e = ((e + 540) % 360) - 180;
    if (Math.abs(e) > 25) send({ type: 'drive', l: e > 0 ? -0.5 : 0.5, r: e > 0 ? 0.5 : -0.5 });
    else { const t = clamp(e / 25, -1, 1) * 0.35; send({ type: 'drive', l: 0.8 - t, r: 0.8 + t }); }
  }, 100);
}
function stopDemo() {
  if (!demo) return;
  clearInterval(demo.timer); demo = null;
  send({ type: 'drive', l: 0, r: 0 });
}
if (Q.get('demo')) { transport.onStatus((s) => { if (s === 'connected' && !demo && Q.get('demo')) { startDemo(); } }); }

// ---------- hints ----------
const HINT_KEY = 'rw-sim-hint-v1';
let introOpen = false;
function storeGet() { try { return localStorage.getItem(HINT_KEY); } catch (_) { return null; } }
function storeSet() { try { localStorage.setItem(HINT_KEY, '1'); } catch (_) { /* private mode etc. */ } }
function showIntro() { introOpen = true; $('intro').classList.remove('hidden'); $('intro-ok').focus(); updateFocusHint(); }
function hideIntro() { introOpen = false; $('intro').classList.add('hidden'); storeSet(); updateFocusHint(); }
$('intro-ok').onclick = hideIntro;
$('btn-hint').onclick = showIntro;
$('intro').addEventListener('keydown', (e) => { if (e.key === 'Escape') hideIntro(); });
if (Q.get('hint') !== '0' && !storeGet()) showIntro();

function updateFocusHint() {
  const need = !document.hasFocus() && !introOpen && !Q.get('demo');
  $('focus-hint').classList.toggle('hidden', !need);
}
window.addEventListener('focus', updateFocusHint);
window.addEventListener('blur', () => setTimeout(updateFocusHint, 0));
window.addEventListener('pointerdown', () => { window.focus(); updateFocusHint(); });
setInterval(updateFocusHint, 500);
updateFocusHint();

// ---------- render loop ----------
function frame(now) {
  requestAnimationFrame(frame);
  if (!dirty) return;
  dirty = false;
  drawHeader(); drawMap(); drawRobot(); drawLidar(); drawGauges(); drawCams(); drawSensors(now);
}
readPalette();
const mq = window.matchMedia('(prefers-color-scheme: dark)');
(mq.addEventListener ? mq.addEventListener('change', readPalette) : mq.addListener(readPalette));
buildCams(2);
transport.start();
requestAnimationFrame(frame);
if (Q.has('debug')) window.__rw = { transport, get tel() { return tel; } };
