// Cursor Quest's weapon pendulum, ported from the game's AxeSwing.ts so a blade here swings as it does there.

export const CURSOR_SCALE = 1.75;

export const STEP = 1 / 60;
const STEP_EARLY = 0.1;
const MAX_FRAME = 0.1;
const MAX_HAND_SPEED = 4000;

export type Pose = { pivotX: number; pivotY: number; dirX: number; dirY: number; headSpeed: number };

export class Swing {
  private headX = 0;
  private headY = 0;
  private velX = 0;
  private velY = 0;
  private prevX = 0;
  private prevY = 0;
  private frameX = 0;
  private frameY = 0;
  private owed = 0;
  private ready = false;
  private readonly rod: number;
  private readonly gain: number;

  constructor(len: number, private gravity: number, private damp: number) {
    this.rod = len * CURSOR_SCALE;
    this.gain = CURSOR_SCALE ** 0.84;
  }

  reset(): void {
    this.ready = false;
  }

  // Moves the hand without swinging the blade, for a pointer that jumps (a new touch, a section scrolled back in).
  rebase(pivotX: number, pivotY: number): void {
    if (!this.ready) return;
    const dx = pivotX - this.frameX;
    const dy = pivotY - this.frameY;
    this.headX += dx;
    this.headY += dy;
    this.prevX += dx;
    this.prevY += dy;
    this.frameX = pivotX;
    this.frameY = pivotY;
  }

  // Sets the blade moving while the hand is still, for a sword that arrives with some swing in it.
  shove(velX: number, velY: number): void {
    this.velX += velX;
    this.velY += velY;
  }

  // Fixed 60 Hz steps along the frame's path, so the swing feels the same at any refresh rate.
  update(pivotX: number, pivotY: number, dt: number, steps: Pose[]): Pose {
    steps.length = 0;
    if (!this.ready) {
      this.headX = pivotX;
      this.headY = pivotY + this.rod;
      this.velX = this.velY = 0;
      this.prevX = this.frameX = pivotX;
      this.prevY = this.frameY = pivotY;
      this.owed = 0;
      this.ready = true;
    }
    const span = Math.min(Math.max(dt, 0), MAX_FRAME);
    const fromX = this.frameX;
    const fromY = this.frameY;
    let at = -this.owed;
    this.owed += span;
    while (this.owed >= STEP * (1 - STEP_EARLY)) {
      at += STEP;
      this.owed -= STEP;
      const f = span > 0 ? Math.min(1, Math.max(0, at / span)) : 1;
      steps.push(this.step(fromX + (pivotX - fromX) * f, fromY + (pivotY - fromY) * f, STEP));
    }
    this.frameX = pivotX;
    this.frameY = pivotY;
    return this.owed > 1e-6 ? this.lookAhead(pivotX, pivotY, this.owed) : this.pose(this.prevX, this.prevY);
  }

  private step(pivotX: number, pivotY: number, dt: number): Pose {
    let pivotVelX = (pivotX - this.prevX) / dt;
    let pivotVelY = (pivotY - this.prevY) / dt;
    const hand = Math.hypot(pivotVelX, pivotVelY);
    if (hand > MAX_HAND_SPEED) {
      pivotVelX *= MAX_HAND_SPEED / hand;
      pivotVelY *= MAX_HAND_SPEED / hand;
    }

    const damp = Math.exp(-this.damp * dt);
    this.velX *= damp;
    this.velY = this.velY * damp + this.gravity * dt;
    this.headX += this.velX * dt;
    this.headY += this.velY * dt;

    const dx = this.headX - pivotX;
    const dy = this.headY - pivotY;
    const d = Math.hypot(dx, dy) || 1;
    const nx = dx / d;
    const ny = dy / d;
    this.headX = pivotX + nx * this.rod;
    this.headY = pivotY + ny * this.rod;
    const radial = (this.velX - pivotVelX) * nx + (this.velY - pivotVelY) * ny;
    this.velX -= radial * nx;
    this.velY -= radial * ny;

    this.prevX = pivotX;
    this.prevY = pivotY;
    return this.pose(pivotX, pivotY);
  }

  private lookAhead(pivotX: number, pivotY: number, dt: number): Pose {
    const { headX, headY, velX, velY, prevX, prevY } = this;
    const pose = this.step(pivotX, pivotY, dt);
    Object.assign(this, { headX, headY, velX, velY, prevX, prevY });
    return pose;
  }

  private pose(pivotX: number, pivotY: number): Pose {
    const d = Math.hypot(this.headX - pivotX, this.headY - pivotY) || 1;
    return {
      pivotX,
      pivotY,
      dirX: (this.headX - pivotX) / d,
      dirY: (this.headY - pivotY) / d,
      headSpeed: Math.hypot(this.velX, this.velY) * this.gain,
    };
  }
}

// Where along a→b (0 to 1) the segment first comes within `reach` of (cx, cy), or null if it never does.
export function firstTouch(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, reach: number): number | null {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;
  const c = fx * fx + fy * fy - reach * reach;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (a === 0 || disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

// Where along a→b (0 to 1) the segment first comes within `pad` of the box, or null if it never does.
export function firstEntry(ax: number, ay: number, bx: number, by: number, box: { left: number; top: number; right: number; bottom: number }, pad: number): number | null {
  let enter = 0;
  let exit = 1;
  for (const [a, d, lo, hi] of [[ax, bx - ax, box.left - pad, box.right + pad], [ay, by - ay, box.top - pad, box.bottom + pad]]) {
    if (d === 0) {
      if (a < lo || a > hi) return null;
      continue;
    }
    const t1 = (lo - a) / d;
    const t2 = (hi - a) / d;
    enter = Math.max(enter, Math.min(t1, t2));
    exit = Math.min(exit, Math.max(t1, t2));
  }
  return enter <= exit ? enter : null;
}
