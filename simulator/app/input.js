// Pure input helpers (no DOM) so they can be unit-tested in Node.
/** Arcade mix: forward/turn stick (x right, y up, each -1..1) -> left/right wheel commands.
 *  Turning right (x > 0) speeds up the left wheel and slows the right one. Ratios are preserved when saturating. */
export function arcade(x, y) {
  const l = y + x, r = y - x;
  const m = Math.max(1, Math.abs(l), Math.abs(r));
  return { l: l / m, r: r / m };
}
