import test from 'node:test';
import assert from 'node:assert/strict';
import { SimRobot, packOcv } from '../../simulator/app/sim.js';
import { raycast, rayBox } from '../../simulator/app/world.js';

const run = (sim, secs, dt = 0.02) => { for (let i = 0; i < Math.round(secs / dt); i++) sim.step(dt); };
const fresh = () => { const s = new SimRobot({ seed: 1 }); s.setLitter([]); return s; };

test('straight driving moves along the heading', () => {
  const s = fresh();
  s.command({ type: 'drive', l: 1, r: 1 });
  run(s, 2);
  assert.ok(s.x > 3.5, 'x advanced: ' + s.x);
  assert.ok(Math.abs(s.y - 2) < 1e-6);
  assert.ok(Math.abs(s.heading) < 1e-6 || Math.abs(s.heading - 360) < 1e-6);
  // heading 90 deg -> moves along +y
  const t = fresh(); t.heading = 90; t.command({ type: 'drive', l: 1, r: 1 }); run(t, 1);
  assert.ok(t.y > 2.5 && Math.abs(t.x - 2) < 1e-6);
  assert.ok(s.speed_l <= SimRobot.MAX_SPEED + 1e-9);
});

test('equal and opposite commands rotate in place', () => {
  const s = fresh();
  s.command({ type: 'drive', l: -0.5, r: 0.5 });
  run(s, 2);
  assert.ok(Math.abs(s.x - 2) < 1e-6 && Math.abs(s.y - 2) < 1e-6, 'no translation');
  assert.ok(s.heading > 10 && s.heading < 350, 'turned CCW: ' + s.heading);
});

test('e-stop rejects drive while pressed and until explicit unlock', () => {
  const s = fresh();
  s.command({ type: 'estop_press' });
  s.command({ type: 'drive', l: 1, r: 1 });
  run(s, 1);
  assert.equal(s.x, 2);
  s.command({ type: 'estop_release' });
  s.command({ type: 'drive', l: 1, r: 1 });
  run(s, 1);
  assert.equal(s.x, 2, 'still rejected after release');
  s.command({ type: 'sweeper', speed: 1 });
  assert.equal(s.sweeper_cmd, 0);
  s.command({ type: 'estop_unlock' });
  s.command({ type: 'drive', l: 1, r: 1 });
  run(s, 1);
  assert.ok(s.x > 2.3);
});

test('unlock is ignored while the hardware e-stop is still pressed', () => {
  const s = fresh();
  s.command({ type: 'estop_press' });
  s.command({ type: 'estop_unlock' });
  assert.equal(s.estop_locked, true);
});

test('e-stop zeroes a moving robot', () => {
  const s = fresh();
  s.command({ type: 'drive', l: 1, r: 1 }); run(s, 1);
  s.command({ type: 'estop_press' }); run(s, 3);
  assert.ok(Math.abs(s.speed_l) < 0.01);
});

test('disabling a driver zeroes that side', () => {
  const s = fresh();
  s.command({ type: 'drive', l: 1, r: 1 });
  s.command({ type: 'driver_enable', id: 'left', on: false });
  run(s, 3);
  assert.ok(Math.abs(s.speed_l) < 0.01, 'left ' + s.speed_l);
  assert.ok(s.speed_r > 1.4);
  assert.equal(s.telemetry().motors.left.enabled, false);
});

test('raycast distance to walls and obstacles', () => {
  const s = fresh();
  // robot at (2,2) heading 0: wall at x=20 -> 18 m; obstacle (6,6,2,2) not in the way
  assert.ok(Math.abs(s._raycast(0, 50) - 18) < 1e-9);
  assert.ok(Math.abs(s._raycast(180, 50) - 2) < 1e-9);
  assert.ok(Math.abs(s._raycast(270, 50) - 2) < 1e-9);
  // from (2,7) heading 0: obstacle face at x=6 -> 4 m
  s.y = 7;
  assert.ok(Math.abs(s._raycast(0, 50) - 4) < 1e-9);
  assert.equal(s._raycast(0, 3), 3, 'max range clamps');
  // diagonal to box corner region: 45 deg from (2,2) hits (6,6) corner at 4*sqrt2
  s.y = 2;
  assert.ok(Math.abs(s._raycast(45, 50) - 4 * Math.SQRT2) < 1e-6);
  assert.equal(rayBox(0, 0, 1, 0, 5, 5, 1, 1), Infinity);
  assert.equal(raycast(10, 10, 90, 50), 10);
});

test('sensor origins are offset to their mounting points', () => {
  const s = fresh(); s.y = 7; s.x = 4.5; // box face at x=6
  const t = s.telemetry();
  assert.ok(Math.abs(t.tof[0] - (6 - 4.95)) < 1e-3, 'front ToF starts at the front edge: ' + t.tof[0]);
  assert.equal(t.tof.length, 4);
  assert.equal(t.ultrasonic.length, 4);
});

const litterAhead = (s, lx, ly) => { const [x, y] = s.toWorld(lx, ly); s.setLitter([{ x, y, type: 'can' }]); };
const noMiss = () => { SimRobot.MISS_RATE = 0; };
const restore = () => { SimRobot.MISS_RATE = 0.12; };

test('litter: collected only with sweeper on, moving forward, inside the intake', () => {
  noMiss();
  try {
    const drive = (setup) => {
      const s = fresh(); s.command({ type: 'conveyor', speed: 1 });
      setup(s); s.command({ type: 'drive', l: 0.6, r: 0.6 }); run(s, 3); return s;
    };
    // happy path
    let s = drive((q) => { q.command({ type: 'sweeper', speed: 1 }); litterAhead(q, 1.6, 0.1); });
    assert.equal(s.telemetry().litter.collected, 1);
    assert.equal(s.litter.length, 0);
    // sweeper off
    s = drive((q) => { litterAhead(q, 1.6, 0); });
    assert.equal(s.collected, 0);
    // outside intake width (0.5 m wide -> |y| <= 0.25)
    s = drive((q) => { q.command({ type: 'sweeper', speed: 1 }); litterAhead(q, 1.6, 0.4); });
    assert.equal(s.collected, 0);
    // item behind
    s = drive((q) => { q.command({ type: 'sweeper', speed: 1 }); litterAhead(q, -1.6, 0); });
    assert.equal(s.collected, 0);
    // reversing over it does not collect
    s = fresh(); s.command({ type: 'conveyor', speed: 1 }); s.command({ type: 'sweeper', speed: 1 });
    litterAhead(s, -1.6, 0); s.x = 6; s.y = 10; litterAhead(s, -1.6, 0);
    s.command({ type: 'drive', l: -0.6, r: -0.6 }); run(s, 3);
    assert.equal(s.collected, 0);
    // stationary with sweeper on: nothing collected
    s = fresh(); s.command({ type: 'conveyor', speed: 1 }); s.command({ type: 'sweeper', speed: 1 });
    litterAhead(s, 0.45, 0); run(s, 2);
    assert.equal(s.collected, 0);
  } finally { restore(); }
});

test('litter: stochastic miss rate leaves some items', () => {
  const s = fresh();
  const items = [];
  for (let i = 0; i < 200; i++) items.push({ x: 2 + 1.5 + i * 0.0, y: 2, type: 'can' });
  // many separate passes through the same spot: miss rate should be between 5% and 25%
  let hit = 0;
  const n = 300;
  for (let i = 0; i < n; i++) {
    const q = new SimRobot({ seed: 100 + i }); q.setLitter([{ x: 3.6, y: 2, type: 'can' }]);
    q.command({ type: 'sweeper', speed: 1 }); q.command({ type: 'conveyor', speed: 1 });
    q.command({ type: 'drive', l: 0.6, r: 0.6 }); run(q, 3);
    hit += q.collected;
  }
  const miss = 1 - hit / n;
  assert.ok(miss > 0.05 && miss < 0.25, 'miss rate ' + miss);
});

test('litter: conveyor off jams, running conveyor clears the jam', () => {
  noMiss();
  try {
    const s = fresh();
    s.command({ type: 'sweeper', speed: 1 });
    litterAhead(s, 1.6, 0);
    s.command({ type: 'drive', l: 0.6, r: 0.6 }); run(s, 3);
    let t = s.telemetry();
    assert.equal(t.litter.jammed, true);
    assert.equal(t.litter.collected, 0);
    s.command({ type: 'drive', l: 0, r: 0 });
    s.command({ type: 'conveyor', speed: 1 }); run(s, 3);
    t = s.telemetry();
    assert.equal(t.litter.jammed, false);
    assert.equal(t.litter.collected, 1);
  } finally { restore(); }
});

test('reset re-scatters litter and restores state', () => {
  const s = new SimRobot({ seed: 5 });
  assert.equal(s.litter.length, SimRobot.LITTER_COUNT);
  assert.ok(s.litter.length >= 40 && s.litter.length <= 60);
  const before = JSON.stringify(s.litter.map((i) => [i.x, i.y]));
  s.command({ type: 'drive', l: 1, r: 1 }); run(s, 1);
  s.command({ type: 'estop_press' });
  s.command({ type: 'reset' });
  assert.equal(s.x, 2); assert.equal(s.estop_locked, false); assert.equal(s.ahUsed, 0);
  assert.equal(s.litter.length, SimRobot.LITTER_COUNT);
  assert.notEqual(JSON.stringify(s.litter.map((i) => [i.x, i.y])), before);
});

test('seeded runs are reproducible', () => {
  const a = new SimRobot({ seed: 9 }), b = new SimRobot({ seed: 9 });
  assert.deepEqual(a.litter, b.litter);
});

test('litter is not placed inside obstacles', () => {
  const s = new SimRobot({ seed: 3 });
  for (const it of s.litter) for (const [bx, by, bw, bh] of SimRobot.OBSTACLES)
    assert.ok(!(it.x > bx && it.x < bx + bw && it.y > by && it.y < by + bh));
});

test('battery SoC falls with load (more load, faster) and is clamped', () => {
  const idle = fresh(); run(idle, 60);
  const busy = fresh();
  busy.command({ type: 'sweeper', speed: 1 }); busy.command({ type: 'conveyor', speed: 1 });
  busy.command({ type: 'drive', l: 0, r: 0.0 });
  run(busy, 60);
  const mover = fresh();
  mover.command({ type: 'sweeper', speed: 1 }); mover.command({ type: 'conveyor', speed: 1 });
  mover.command({ type: 'drive', l: 1, r: -1 }); run(mover, 60); // spin in place: full drive load
  assert.ok(idle.soc() < 100);
  assert.ok(busy.soc() < idle.soc());
  assert.ok(mover.soc() < busy.soc());
  // visible but slow: <= 3% per minute at full load, > 0.05% idle
  assert.ok(100 - mover.soc() < 3 && 100 - idle.soc() > 0.04, `${100 - mover.soc()} ${100 - idle.soc()}`);
  // clamp
  mover.ahUsed = 999; mover.step(0.02);
  assert.equal(mover.soc(), 0);
  assert.ok(mover.telemetry().battery.soc >= 0);
  const full = fresh(); assert.equal(full.soc(), 100);
});

test('battery voltage follows 36 V Li-ion curve (28-42 V), SoC independent of voltage', () => {
  assert.equal(packOcv(100), 42.0);
  assert.equal(packOcv(0), 28.0);
  let prev = 0;
  for (let soc = 0; soc <= 100; soc += 5) { const v = packOcv(soc); assert.ok(v > prev, soc + '% -> ' + v); prev = v; }
  assert.ok(Math.abs(packOcv(50) - 36.8) < 0.01);
  const s = fresh(); s.step(0.02);
  const v = s.telemetry().battery.v;
  assert.ok(v > 40 && v <= 42.0);
  assert.equal(s.telemetry().battery.capacity_ah, 13);
});

test('telemetry has all original contract keys', () => {
  const t = new SimRobot({ seed: 2 }).telemetry();
  for (const k of ['t', 'mode', 'gps', 'motors', 'sweeper', 'conveyor', 'lidar', 'ultrasonic', 'dist', 'imu', 'battery', 'trash', 'path', 'cameras', 'estop'])
    assert.ok(k in t, 'missing ' + k);
  for (const k of ['x', 'y', 'lat', 'lon', 'heading', 'speed', 'fix']) assert.ok(k in t.gps, 'gps.' + k);
  assert.deepEqual(Object.keys(t.motors.left).sort(), ['enabled', 'speed']);
  assert.ok('left' in t.motors && 'right' in t.motors);
  assert.ok('speed' in t.sweeper && 'speed' in t.conveyor);
  assert.equal(t.lidar.length, 120); assert.equal(t.lidar[0].length, 2);
  assert.equal(t.ultrasonic.length, 4);
  assert.ok('front_bottom' in t.dist && 'front_side' in t.dist);
  for (const k of ['accel', 'gyro', 'yaw', 'pitch', 'roll']) assert.ok(k in t.imu, 'imu.' + k);
  assert.ok('v' in t.battery && 'soc' in t.battery);
  assert.ok(Array.isArray(t.path) && Array.isArray(t.path[0]));
  assert.ok(Array.isArray(t.cameras) && 'status' in t.cameras[0]);
  assert.ok('hardware' in t.estop && 'locked' in t.estop);
  // additive
  assert.ok(t.litter.total >= 40 && 'collected' in t.litter && 'pct' in t.litter && 'jammed' in t.litter);
  assert.doesNotThrow(() => JSON.stringify(t));
});

test('robot cannot drive through an obstacle', () => {
  const s = fresh(); s.x = 4; s.y = 7;
  s.command({ type: 'drive', l: 1, r: 1 }); run(s, 4);
  assert.ok(s.x <= 6 - 0.44, 'stopped at box face: ' + s.x);
});

import { arcade } from '../../simulator/app/input.js';
import { LocalSimTransport, WebSocketTransport, createTransport } from '../../simulator/app/transport.js';

test('arcade mix', () => {
  assert.deepEqual(arcade(0, 1), { l: 1, r: 1 });
  assert.deepEqual(arcade(0, -1), { l: -1, r: -1 });
  assert.deepEqual(arcade(1, 0), { l: 1, r: -1 });   // spin right
  const q = arcade(-1, 0); assert.deepEqual(q, { l: -1, r: 1 }); // spin left
  const m = arcade(1, 1); assert.equal(m.l, 1); assert.equal(m.r, 0); // saturates, keeps ratio
  assert.deepEqual(arcade(0, 0), { l: 0, r: 0 });
});

test('LocalSimTransport runs the sim and routes commands', async () => {
  const t = new LocalSimTransport({ seed: 1 });
  const frames = []; t.onTelemetry((x) => frames.push(x));
  t.start();
  t.send({ type: 'drive', l: 1, r: 1 });
  await new Promise((r) => setTimeout(r, 600));
  t.stop();
  assert.ok(frames.length >= 5, 'telemetry rate: ' + frames.length);
  assert.ok(frames.at(-1).gps.x > 2.2);
});

test('transport selection by URL', () => {
  assert.ok(createTransport('').constructor === LocalSimTransport);
  assert.ok(createTransport('?ws=ws://127.0.0.1:8765/ws') instanceof WebSocketTransport);
});

test('WebSocketTransport fails gracefully with no server', async () => {
  const t = new WebSocketTransport('ws://127.0.0.1:1/ws');
  const st = []; t.onStatus((s) => st.push(s));
  t.start();
  await new Promise((r) => setTimeout(r, 800));
  t.stop();
  assert.ok(st.includes('disconnected'), st.join());
  assert.doesNotThrow(() => t.send({ type: 'drive', l: 0, r: 0 }));
});

test('full-load current stays under the 20 A BMS / firmware drive cap', () => {
  const s = fresh();
  s.command({ type: 'sweeper', speed: 1 }); s.command({ type: 'conveyor', speed: 1 });
  s.command({ type: 'drive', l: 1, r: -1 }); run(s, 5);
  const a = s.telemetry().battery.a;
  assert.ok(a > 10 && a <= 20, 'current ' + a);
});
