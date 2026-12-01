// Pure world geometry shared by the simulator and the dashboard (camera view).
// No DOM, no randomness. Field is FIELD x FIELD metres, origin bottom-left, y up.
export const FIELD = 20.0;
export const OBSTACLES = [[6.0, 6.0, 2.0, 2.0], [14.0, 12.0, 2.0, 2.0]]; // [x, y, w, h]

/** Analytic ray vs axis-aligned box (slab method). Returns entry distance or Infinity. */
export function rayBox(ox, oy, dx, dy, bx, by, bw, bh) {
  let t0 = -Infinity, t1 = Infinity;
  if (Math.abs(dx) < 1e-12) {
    if (ox < bx || ox > bx + bw) return Infinity;
  } else {
    let a = (bx - ox) / dx, b = (bx + bw - ox) / dx;
    if (a > b) { const s = a; a = b; b = s; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
  }
  if (Math.abs(dy) < 1e-12) {
    if (oy < by || oy > by + bh) return Infinity;
  } else {
    let a = (by - oy) / dy, b = (by + bh - oy) / dy;
    if (a > b) { const s = a; a = b; b = s; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
  }
  if (t1 < t0 || t1 < 0) return Infinity;
  return t0 < 0 ? 0 : t0; // origin inside the box -> distance 0
}

/** Distance from an interior point to the field boundary along (dx, dy). */
export function rayWall(ox, oy, dx, dy, field = FIELD) {
  let best = Infinity;
  if (dx > 1e-9) best = Math.min(best, (field - ox) / dx);
  else if (dx < -1e-9) best = Math.min(best, -ox / dx);
  if (dy > 1e-9) best = Math.min(best, (field - oy) / dy);
  else if (dy < -1e-9) best = Math.min(best, -oy / dy);
  return Math.max(0, best);
}

/** First hit along a world-frame angle (deg, CCW from +x): {d, kind} with kind 'wall' | 'box' | 'none'. */
export function raycastHit(ox, oy, angDeg, maxD, obstacles = OBSTACLES, field = FIELD) {
  const a = angDeg * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a);
  let d = rayWall(ox, oy, dx, dy, field), kind = 'wall';
  for (const [bx, by, bw, bh] of obstacles) {
    const t = rayBox(ox, oy, dx, dy, bx, by, bw, bh);
    if (t < d) { d = t; kind = 'box'; }
  }
  if (d > maxD) return { d: maxD, kind: 'none' };
  return { d, kind };
}

export function raycast(ox, oy, angDeg, maxD, obstacles = OBSTACLES, field = FIELD) {
  return raycastHit(ox, oy, angDeg, maxD, obstacles, field).d;
}

// ---- Robot geometry and sensor layout (robot frame: x forward, y left, metres; angles deg CCW from forward) ----
export const CHASSIS_L = 0.9;   // frame length
export const CHASSIS_W = 0.7;   // frame width / track
export const INTAKE_W = 0.5;    // collection width at the front
// 4x JSN-SR04T ultrasonic, one at each corner
export const ULTRASONIC = [[0.45, 0.35, 45], [-0.45, 0.35, 135], [-0.45, -0.35, 225], [0.45, -0.35, 315]];
export const ULTRASONIC_NAMES = ['FL', 'RL', 'RR', 'FR'];
// 4x VL53L0X time-of-flight: forward, forward-down (ground ahead of the intake), left, right
export const TOF = [[0.45, 0.0, 0], [0.45, 0.0, 0], [0.0, 0.35, 90], [0.0, -0.35, -90]];
export const TOF_NAMES = ['fwd', 'fwd-down', 'left', 'right'];
export const US_MIN = 0.25, US_MAX = 4.5, TOF_MAX = 2.0, LIDAR_MAX = 12.0; // RPLiDAR C1 ~12 m
