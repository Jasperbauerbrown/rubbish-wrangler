// SimRobot: JS port of the Python SimRobot in trashbot-control/server.py.
// This is the seam a ROS 2 bridge replaces: step(dt), telemetry(), command(msg).
// Pure module (no DOM, no Math.random): importable in Node, seedable for tests.
import { FIELD, OBSTACLES, raycast, CHASSIS_L, CHASSIS_W, INTAKE_W, ULTRASONIC, TOF, US_MIN, US_MAX, TOF_MAX, LIDAR_MAX } from './world.js';

export const LITTER_TYPES = ['can', 'bottle', 'cup', 'wrapper'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 36 V (10S) Li-ion e-bike pack open-circuit voltage vs state of charge (%): 28 V empty, 42 V full.
const OCV = [[0, 28.0], [5, 31.5], [10, 33.0], [20, 34.5], [50, 36.8], [80, 39.4], [90, 40.6], [100, 42.0]];
export function packOcv(soc) {
  const s = Math.max(0, Math.min(100, soc));
  for (let i = 1; i < OCV.length; i++) {
    if (s <= OCV[i][0]) {
      const [s0, v0] = OCV[i - 1], [s1, v1] = OCV[i];
      return v0 + (v1 - v0) * (s - s0) / (s1 - s0);
    }
  }
  return OCV[OCV.length - 1][1];
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

export class SimRobot {
  static FIELD = FIELD;
  static OBSTACLES = OBSTACLES;
  static CHASSIS_L = CHASSIS_L; static CHASSIS_W = CHASSIS_W; static INTAKE_W = INTAKE_W;
  static MAX_SPEED = 1.5;     // m/s at full command
  static LITTER_COUNT = 50;
  static MISS_RATE = 0.12;    // stochastic miss, echoing the 7 Nov field test
  static CAPACITY_AH = 13;
  static ACTIVE = 0.3;        // sweeper/conveyor speed above which they count as "running"
  // Sensor layout in the robot frame (x forward, y left, metres; angle deg CCW from forward).
  static ULTRASONIC = ULTRASONIC; static TOF = TOF; // layouts live in world.js (shared with the dashboard)
  static US_MIN = US_MIN; static US_MAX = US_MAX; static TOF_MAX = TOF_MAX; static LIDAR_MAX = LIDAR_MAX;

  constructor(opts = {}) {
    const seed = opts.seed ?? 42;
    this._noise = mulberry32(seed);
    this._rng = mulberry32((seed ^ 0x9E3779B9) >>> 0);
    this._init();
  }

  _init() {
    this.x = 2.0; this.y = 2.0; this.heading = 0.0; // deg, 0 = +x
    this.cmd_l = 0; this.cmd_r = 0; this.speed_l = 0; this.speed_r = 0;
    this.enabled = { left: true, right: true };
    this.sweeper_cmd = 0; this.sweeper_speed = 0;
    this.conveyor_cmd = 0; this.conveyor_speed = 0;
    this.estop_hardware = false; this.estop_locked = false;
    this.mode = 'manual';
    this.path = [[this.x, this.y]];
    this.ahUsed = 0; this.current = 0;
    this.gps_fix = true;
    this.accel_x = 0;
    this.scatterLitter(SimRobot.LITTER_COUNT);
  }

  _rand() { return this._rng(); }
  _gauss() {
    const u = Math.max(1e-12, this._noise()), v = this._noise();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // ----- litter -----
  scatterLitter(n) {
    const items = [];
    while (items.length < n) {
      const x = 1 + this._rand() * (FIELD - 2), y = 1 + this._rand() * (FIELD - 2);
      if (Math.hypot(x - this.x, y - this.y) < 1.8) continue;
      if (OBSTACLES.some(([bx, by, bw, bh]) => x > bx - 0.6 && x < bx + bw + 0.6 && y > by - 0.6 && y < by + bh + 0.6)) continue;
      items.push({ x, y, type: LITTER_TYPES[Math.floor(this._rand() * LITTER_TYPES.length)] });
    }
    this.setLitter(items);
  }

  /** Replace the litter list (used by scatter, and by tests to place items exactly). */
  setLitter(items) {
    this.litter = items.map((it) => ({ x: it.x, y: it.y, type: it.type || 'can', rolled: false }));
    this.litterTotal = this.litter.length;
    this.collected = 0; this.jam = 0; this._jamT = 0;
  }

  /** Robot-frame (forward, left) -> world. */
  toWorld(lx, ly) {
    const h = this.heading * Math.PI / 180, c = Math.cos(h), s = Math.sin(h);
    return [this.x + lx * c - ly * s, this.y + lx * s + ly * c];
  }

  _stepLitter(dt, v) {
    const running = this.sweeper_speed > SimRobot.ACTIVE && v > 0.1 && !this.estop_hardware;
    const h = this.heading * Math.PI / 180, c = Math.cos(h), s = Math.sin(h);
    const halfIntake = SimRobot.INTAKE_W / 2;
    const keep = [];
    for (const it of this.litter) {
      const dx = it.x - this.x, dy = it.y - this.y;
      const lx = dx * c + dy * s, ly = -dx * s + dy * c;
      const inZone = lx >= 0.35 && lx <= 0.60 && Math.abs(ly) <= halfIntake;
      if (!inZone) { it.rolled = false; keep.push(it); continue; }
      if (running && !it.rolled) {
        it.rolled = true;
        if (this._rand() >= SimRobot.MISS_RATE) {
          if (this.conveyor_speed > SimRobot.ACTIVE) this.collected++; else this.jam++;
          continue; // taken into the intake
        }
      }
      keep.push(it);
    }
    this.litter = keep;
    // a running conveyor clears jammed items one at a time
    if (this.jam > 0 && this.conveyor_speed > SimRobot.ACTIVE) {
      this._jamT += dt;
      while (this._jamT >= 0.25 && this.jam > 0) { this._jamT -= 0.25; this.jam--; this.collected++; }
    } else this._jamT = 0;
  }

  // ----- physics -----
  step(dt) {
    dt = clamp(dt, 0, 0.1);
    const M = SimRobot.MAX_SPEED, W = SimRobot.CHASSIS_W;
    const tgtL = (this.estop_hardware || !this.enabled.left) ? 0 : this.cmd_l * M;
    const tgtR = (this.estop_hardware || !this.enabled.right) ? 0 : this.cmd_r * M;
    const k = Math.min(1, dt * 4), vPrev = (this.speed_l + this.speed_r) / 2;
    this.speed_l += (tgtL - this.speed_l) * k;
    this.speed_r += (tgtR - this.speed_r) * k;
    this.sweeper_speed += (this.sweeper_cmd - this.sweeper_speed) * k;
    this.conveyor_speed += (this.conveyor_cmd - this.conveyor_speed) * k;
    const v = (this.speed_l + this.speed_r) / 2;
    const omega = (this.speed_r - this.speed_l) / W; // rad/s
    this.heading = (((this.heading + omega * 180 / Math.PI * dt) % 360) + 360) % 360;
    const hr = this.heading * Math.PI / 180;
    this.x += v * Math.cos(hr) * dt;
    this.y += v * Math.sin(hr) * dt;
    this._collide();
    this.accel_x = dt > 0 ? (v - vPrev) / dt / 9.81 : 0;
    const px = r3(this.x), py = r3(this.y);
    const last = this.path[this.path.length - 1];
    if (last[0] !== px || last[1] !== py) {
      this.path.push([px, py]);
      if (this.path.length > 2000) this.path = this.path.slice(-1000);
    }
    this._stepLitter(dt, v);
    // battery: charge drawn from the 13 Ah pack (SoC is Ah-based, not voltage-based); currents are at 36 V
    const fl = Math.abs(this.speed_l) / M, fr = Math.abs(this.speed_r) / M;
    this.current = 0.4 + 6 * (fl + fr) + 2.7 * Math.abs(this.sweeper_speed) + 1.3 * Math.abs(this.conveyor_speed);
    this.ahUsed = Math.min(SimRobot.CAPACITY_AH, this.ahUsed + this.current * dt / 3600);
  }

  _collide() {
    this.x = clamp(this.x, 0.5, FIELD - 0.5);
    this.y = clamp(this.y, 0.5, FIELD - 0.5);
    const R = 0.45; // treat the chassis as a circle against the boxes
    for (const [bx, by, bw, bh] of OBSTACLES) {
      const cx = clamp(this.x, bx, bx + bw), cy = clamp(this.y, by, by + bh);
      const dx = this.x - cx, dy = this.y - cy, d = Math.hypot(dx, dy);
      if (d < R) {
        if (d > 1e-9) { this.x = cx + dx / d * R; this.y = cy + dy / d * R; }
        else this.x = bx - R;
      }
    }
  }

  soc() { return clamp(100 * (1 - this.ahUsed / SimRobot.CAPACITY_AH), 0, 100); }
  voltage() { return clamp(packOcv(this.soc()) - this.current * 0.08, 26.0, 42.0); }

  /** Distance to first obstacle/wall along a world-frame angle from the chassis centre. */
  _raycast(angDeg, maxD) { return raycast(this.x, this.y, angDeg, maxD); }
  /** Same, from a point given in the robot frame, at an angle relative to the heading. */
  _rayFrom(lx, ly, relDeg, maxD) {
    const [ox, oy] = this.toWorld(lx, ly);
    return raycast(ox, oy, this.heading + relDeg, maxD);
  }

  _frontDown() {
    // forward-down ToF looks at the ground just ahead of the intake; litter shortens the reading
    let d = 0.35;
    const h = this.heading * Math.PI / 180, c = Math.cos(h), s = Math.sin(h);
    for (const it of this.litter) {
      const dx = it.x - this.x, dy = it.y - this.y;
      const lx = dx * c + dy * s, ly = -dx * s + dy * c;
      if (lx >= 0.45 && lx <= 0.95 && Math.abs(ly) <= 0.25) d = Math.min(d, 0.12 + 0.2 * (lx - 0.45) / 0.5);
    }
    return d;
  }

  telemetry() {
    const M = SimRobot.MAX_SPEED, N = this._noise;
    const lidar = [];
    for (let i = 0; i < 120; i++) {
      const ang = i * 3.0;
      const d = this._rayFrom(0, 0, ang, SimRobot.LIDAR_MAX);
      lidar.push([ang, r3(d + (N() * 0.02 - 0.01))]);
    }
    const us = SimRobot.ULTRASONIC.map(([lx, ly, a]) =>
      r2(clamp(this._rayFrom(lx, ly, a, SimRobot.US_MAX), SimRobot.US_MIN, SimRobot.US_MAX)));
    const tof = SimRobot.TOF.map(([lx, ly, a], i) =>
      i === 1 ? r3(this._frontDown()) : r3(this._rayFrom(lx, ly, a, SimRobot.TOF_MAX)));
    const v = (this.speed_l + this.speed_r) / 2;
    const yawRate = (this.speed_r - this.speed_l) / SimRobot.CHASSIS_W * 180 / Math.PI;
    const total = this.litterTotal, pct = total ? r1(this.collected / total * 100) : 0;
    return {
      t: Date.now() / 1000,
      mode: this.mode,
      gps: {
        x: r3(this.x), y: r3(this.y),
        lat: Math.round((40.3978 + this.y * 9e-6) * 1e6) / 1e6,
        lon: Math.round((-105.0750 + this.x * 7e-6) * 1e6) / 1e6,
        heading: r1(this.heading),
        speed: r2(Math.abs(v)),
        fix: this.gps_fix,
      },
      motors: {
        left: { speed: r2(this.speed_l / M), enabled: this.enabled.left },
        right: { speed: r2(this.speed_r / M), enabled: this.enabled.right },
      },
      sweeper: { speed: r2(this.sweeper_speed) },
      conveyor: { speed: r2(this.conveyor_speed) },
      lidar,
      ultrasonic: us,
      dist: { front_bottom: tof[0], front_side: tof[3] },
      imu: {
        accel: [r2(this.accel_x + this._gauss() * 0.02), r2(this._gauss() * 0.02), r2(1 + this._gauss() * 0.02)],
        gyro: [r1(this._gauss() * 0.5), r1(this._gauss() * 0.5), r1(yawRate + this._gauss() * 0.5)],
        yaw: r1(this.heading), pitch: 0.0, roll: 0.0,
      },
      battery: {
        v: r2(this.voltage()), soc: r1(this.soc()),
        a: r2(this.current), ah_used: r3(this.ahUsed), capacity_ah: SimRobot.CAPACITY_AH,
      },
      trash: r2(this.collected * 0.04), // kg estimate; kept so the original contract key survives
      path: this.path.slice(-500),
      cameras: [{ status: 'online', name: 'USB camera 1 (front)' }, { status: 'not simulated', name: 'USB camera 2' }],
      estop: { hardware: this.estop_hardware, locked: this.estop_locked },
      // ---- additive fields (original contract keys above are unchanged) ----
      tof,
      litter: {
        total, collected: this.collected, pct, jammed: this.jam > 0, jam_count: this.jam,
        items: this.litter.map((it) => [r2(it.x), r2(it.y), it.type]),
      },
      world: { field: FIELD, obstacles: OBSTACLES },
    };
  }

  // ----- commands -----
  command(msg) {
    const t = msg && msg.type;
    const blocked = this.estop_hardware || this.estop_locked;
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    if (t === 'drive') {
      if (blocked) return;
      this.cmd_l = clamp(num(msg.l), -1, 1); this.cmd_r = clamp(num(msg.r), -1, 1);
    } else if (t === 'sweeper') {
      if (blocked) return;
      this.sweeper_cmd = clamp(num(msg.speed), -1, 1);
    } else if (t === 'conveyor') {
      if (blocked) return;
      this.conveyor_cmd = clamp(num(msg.speed), -1, 1);
    } else if (t === 'driver_enable') {
      if (msg.id in this.enabled) this.enabled[msg.id] = msg.on === undefined ? true : !!msg.on;
    } else if (t === 'estop_press') {
      this.estop_hardware = true;
      this.cmd_l = this.cmd_r = this.sweeper_cmd = this.conveyor_cmd = 0;
      this.estop_locked = true;
    } else if (t === 'estop_release') {
      this.estop_hardware = false;
    } else if (t === 'estop_unlock') {
      if (!this.estop_hardware) this.estop_locked = false;
    } else if (t === 'mode') {
      this.mode = msg.mode || 'manual';
    } else if (t === 'reset') {
      this._init(); // RNG keeps advancing, so litter is re-scattered differently
    }
  }
}
