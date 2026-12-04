"use client";

import { useEffect, useRef } from "react";
import { CURSOR_SCALE, STEP, Swing, firstEntry, firstTouch, type Pose } from "@/lib/swing";

const ART = "/assets/img/cursor-quest/play";
const PLAYABLE = "(prefers-reduced-motion: no-preference)";

// What the sword can break inside the section it is placed in.
const TEXT = "h2, .lede";
const BOXES = ".btn, .status, .trailer__video";
const CLICKABLE = "a, button, video, .swordplay__planted";

// The numbers below are the game's own (gearSwing.ts, blades.ts, MELEE, the worn sword), in its arrow units.
const HAND = { x: 11 * CURSOR_SCALE, y: 13.233 * CURSOR_SCALE };
const SWORD = { len: 68, gravity: 1250, damp: 2.6, orbit: 26 * CURSOR_SCALE, grip: 5 * CURSOR_SCALE };
const BLADE = { from: 46 * CURSOR_SCALE, to: 61.94 * CURSOR_SCALE + 10, radius: 6.02 * CURSOR_SCALE };
const STRIKE = { speed: 850, innerShare: 0.5, cooldownMs: 320, damage: 30, critChance: 0.05, critDamage: 1.5 };
const RESPAWN_MS = 2600;

const HEAL_MS = 6000;
const GRAVITY = 1500;
const MAX_PARTICLES = 400;
const CLIP_PAD = 12;

type Box = { left: number; top: number; right: number; bottom: number };
type Vec = { x: number; y: number };
type Glyph = { el: HTMLElement; left: number; top: number; x: number; y: number; r: number; gone: boolean };
type Split = { node: Text; parts: Node[] };
type TextTarget = { el: HTMLElement; font: string; color: string; glyphs: Glyph[]; gone: number; lastHit: number; box: Box };
type Bite = { edge: number; at: number; half: number; depth: number; jag: number };
type BoxTarget = {
  el: HTMLElement; rect: Box; maxHp: number; hp: number; readyAt: number; lastHit: number; downUntil: number;
  bites: Bite[]; canBite: boolean; cracks: HTMLElement | null; chip: string; crack: string;
};
type Particle = { el: HTMLElement; x: number; y: number; vx: number; vy: number; turn: number; spin: number; age: number; life: number };

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function isDark(color: string): boolean {
  const [r, g, b] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
}

// The box's outline with each bite notched out of it, padded so the hard shadow survives the clip.
function clipFor(w: number, h: number, bites: Bite[]): string {
  const edges = [
    { ox: 0, oy: 0, ux: 1, uy: 0, nx: 0, ny: 1 },
    { ox: w, oy: 0, ux: 0, uy: 1, nx: -1, ny: 0 },
    { ox: w, oy: h, ux: -1, uy: 0, nx: 0, ny: -1 },
    { ox: 0, oy: h, ux: 0, uy: -1, nx: 1, ny: 0 },
  ];
  const points: string[] = [];
  edges.forEach((e, i) => {
    const at = (along: number, inset: number) =>
      points.push(`${(e.ox + e.ux * along + e.nx * inset).toFixed(1)}px ${(e.oy + e.uy * along + e.ny * inset).toFixed(1)}px`);
    at(-CLIP_PAD, -CLIP_PAD);
    for (const b of bites.filter((b) => b.edge === i).sort((p, q) => p.at - q.at)) {
      at(b.at - b.half, -CLIP_PAD);
      at(b.at - b.half * 0.3, b.depth * b.jag);
      at(b.at + b.half * 0.35, b.depth);
      at(b.at + b.half, -CLIP_PAD);
    }
  });
  return `polygon(${points.join(", ")})`;
}

export function SwordPlay() {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const scope = root?.closest("section");
    if (!root || !scope || !matchMedia(PLAYABLE).matches) return;

    const hero = root.querySelector<HTMLElement>(".swordplay__hero")!;
    const sword = root.querySelector<HTMLElement>(".swordplay__sword")!;
    const fx = root.querySelector<HTMLElement>(".swordplay__fx")!;
    const planted = root.querySelector<HTMLElement>(".swordplay__planted")!;

    fx.inert = true;
    const swing = new Swing(SWORD.len, SWORD.gravity, SWORD.damp);
    const steps: Pose[] = [];
    const timers = new Set<number>();
    const particles: Particle[] = [];
    const splits: Split[] = [];
    const texts: TextTarget[] = [];
    const boxes: BoxTarget[] = [];
    const pointer = { x: 0, y: 0 };
    const poster = new Image();
    let last: Pose | null = null;
    let live = false;
    let armed = false;
    let jumped = false;
    let onScreen = true;
    let frame = 0;
    let then = 0;

    const later = (run: () => void, ms: number) => {
      const id = window.setTimeout(() => { timers.delete(id); run(); }, ms);
      timers.add(id);
    };
    const flash = (el: HTMLElement, className: string, ms: number) => {
      el.classList.add(className);
      later(() => el.classList.remove(className), ms);
    };
    const origin = () => {
      const box = scope.getBoundingClientRect();
      return { x: box.left + scope.clientLeft, y: box.top + scope.clientTop };
    };
    const boxOf = (el: Element, o: Vec): Box => {
      const r = el.getBoundingClientRect();
      return { left: r.left - o.x, top: r.top - o.y, right: r.right - o.x, bottom: r.bottom - o.y };
    };

    const collect = () => {
      for (const el of scope.querySelectorAll<HTMLElement>(TEXT)) {
        const glyphs: Glyph[] = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        while (walker.nextNode()) nodes.push(walker.currentNode as Text);
        for (const node of nodes) {
          const parts = [...node.data].map((ch) => {
            if (!ch.trim()) return document.createTextNode(ch);
            const span = document.createElement("span");
            span.textContent = ch;
            glyphs.push({ el: span, left: 0, top: 0, x: 0, y: 0, r: 0, gone: false });
            return span;
          });
          if (!parts.length) continue;
          node.replaceWith(...parts);
          splits.push({ node, parts });
        }
        const style = getComputedStyle(el);
        texts.push({ el, font: style.font, color: style.color, glyphs, gone: 0, lastHit: 0, box: { left: 0, top: 0, right: 0, bottom: 0 } });
      }
      for (const el of scope.querySelectorAll<HTMLElement>(BOXES)) {
        const style = getComputedStyle(el);
        const video = el instanceof HTMLVideoElement;
        if (video && el.poster) poster.src = el.poster;
        const maxHp = STRIKE.damage * (video ? 10 : el.matches(".btn") ? 5 : 3);
        const dark = video || isDark(style.backgroundColor);
        boxes.push({
          el, rect: { left: 0, top: 0, right: 0, bottom: 0 }, maxHp, hp: maxHp, readyAt: 0, lastHit: 0, downUntil: 0,
          bites: [], canBite: style.clipPath === "none", cracks: null,
          chip: video ? "var(--sable)" : style.backgroundColor, crack: dark ? "var(--argent)" : "var(--sable)",
        });
      }
    };

    const measure = () => {
      const o = origin();
      for (const t of texts) {
        t.box = boxOf(t.el, o);
        for (const g of t.glyphs) {
          const b = boxOf(g.el, o);
          g.left = b.left;
          g.top = b.top;
          g.x = (b.left + b.right) / 2;
          g.y = (b.top + b.bottom) / 2;
          g.r = Math.max(4, (b.right - b.left) * 0.45);
        }
      }
      for (const x of boxes) {
        x.rect = boxOf(x.el, o);
        if (x.cracks) place(x.cracks, x.rect);
      }
    };

    const place = (el: HTMLElement, box: Box) => {
      el.style.left = `${box.left}px`;
      el.style.top = `${box.top}px`;
      el.style.width = `${box.right - box.left}px`;
      el.style.height = `${box.bottom - box.top}px`;
    };

    const fling = (el: HTMLElement, vx: number, vy: number, spin: number, life: number) => {
      if (particles.length >= MAX_PARTICLES) return;
      fx.append(el);
      particles.push({ el, x: 0, y: 0, vx, vy, turn: 0, spin, age: 0, life });
    };

    const burst = (el: HTMLElement, className: string, x: number, y: number) => {
      el.className = className;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.addEventListener("animationend", () => el.remove(), { once: true });
      fx.append(el);
    };
    const star = (x: number, y: number) => {
      const img = document.createElement("img");
      img.src = `${ART}/hit-star.webp`;
      img.alt = "";
      img.style.setProperty("--turn", `${rand(0, 360)}deg`);
      burst(img, "swordplay__star", x, y);
    };
    const damageNumber = (x: number, y: number, amount: number, crit: boolean) => {
      const span = document.createElement("span");
      span.textContent = String(amount);
      burst(span, crit ? "swordplay__damage swordplay__damage--crit" : "swordplay__damage", x, y);
    };

    const knock = (t: TextTarget, g: Glyph, v: Vec, now: number) => {
      g.gone = true;
      g.el.style.visibility = "hidden";
      t.gone++;
      t.lastHit = now;
      const bit = document.createElement("span");
      bit.className = "swordplay__bit";
      bit.textContent = g.el.textContent;
      bit.style.font = t.font;
      bit.style.color = t.color;
      bit.style.left = `${g.left}px`;
      bit.style.top = `${g.top}px`;
      fling(bit, clamp(v.x * 0.3, -700, 700) + rand(-120, 120), clamp(v.y * 0.3, -700, 700) - rand(120, 260), rand(-14, 14), rand(0.9, 1.4));
    };

    const regrow = (t: TextTarget) => {
      t.glyphs.forEach((g, i) => {
        if (!g.gone) return;
        g.gone = false;
        g.el.style.visibility = "";
        g.el.style.animationDelay = `${i * 4}ms`;
        flash(g.el, "is-sp-regrown", 320 + i * 4);
      });
      t.gone = 0;
    };

    const chips = (x: BoxTarget, at: Vec, v: Vec) => {
      for (let i = 0; i < 5; i++) {
        const chip = document.createElement("i");
        const size = rand(7, 14);
        chip.className = "swordplay__chip";
        chip.style.left = `${at.x - size / 2}px`;
        chip.style.top = `${at.y - size / 2}px`;
        chip.style.width = chip.style.height = `${size}px`;
        chip.style.background = i % 3 === 2 ? "var(--sable)" : x.chip;
        chip.style.clipPath = `polygon(${rand(0, 40)}% 0, 100% ${rand(20, 70)}%, ${rand(30, 80)}% 100%, 0 ${rand(40, 90)}%)`;
        fling(chip, clamp(v.x * 0.25, -500, 500) + rand(-220, 220), clamp(v.y * 0.25, -500, 500) - rand(120, 360), rand(-18, 18), rand(0.5, 0.9));
      }
    };

    const bite = (x: BoxTarget, at: Vec) => {
      if (!x.canBite) return;
      const w = x.rect.right - x.rect.left;
      const h = x.rect.bottom - x.rect.top;
      const px = at.x - x.rect.left;
      const py = at.y - x.rect.top;
      const gaps = [py, w - px, h - py, px];
      const edge = gaps.indexOf(Math.min(...gaps));
      const len = edge % 2 ? h : w;
      const half = Math.min(rand(9, 16), len / 2 - 3);
      const along = clamp([px, py, w - px, h - py][edge], half + 2, len - half - 2);
      const deepest = Math.min(w, h) * 0.45;
      const near = x.bites.find((b) => b.edge === edge && Math.abs(b.at - along) < b.half + half);
      if (near) {
        near.depth = Math.min(deepest, near.depth + 5);
        near.half = Math.min(len / 2 - 3, near.half + 3);
      } else {
        x.bites.push({ edge, at: along, half, depth: Math.min(deepest, rand(7, 13)), jag: rand(0.5, 0.9) });
      }
      x.el.style.clipPath = clipFor(w, h, x.bites);
      if (x.cracks) x.cracks.style.clipPath = x.el.style.clipPath;
    };

    const crack = (x: BoxTarget, at: Vec) => {
      if (!x.cracks) {
        x.cracks = document.createElement("div");
        x.cracks.className = "swordplay__cracks";
        place(x.cracks, x.rect);
        fx.prepend(x.cracks);
      }
      const size = clamp((x.rect.bottom - x.rect.top) * 1.3, 56, 150);
      const mark = document.createElement("i");
      mark.style.left = `${at.x - x.rect.left - size / 2}px`;
      mark.style.top = `${at.y - x.rect.top - size / 2}px`;
      mark.style.width = mark.style.height = `${size}px`;
      mark.style.background = x.crack;
      mark.style.maskImage = `url(${ART}/crack-${Math.random() < 0.5 ? "a" : "b"}.webp)`;
      mark.style.transform = `rotate(${rand(0, 360)}deg)`;
      x.cracks.append(mark);
    };

    const pieceOf = (x: BoxTarget, w: number, h: number): (() => HTMLElement) => {
      if (!(x.el instanceof HTMLVideoElement)) {
        const copy = x.el.cloneNode(true) as HTMLElement;
        copy.removeAttribute("id");
        copy.classList.remove("is-sp-hit", "is-sp-struck");
        copy.style.cssText = `position:absolute;left:0;top:0;margin:0;width:${w}px;height:${h}px;transform:none;animation:none;transition:none;${x.canBite ? "clip-path:none;" : ""}`;
        return () => copy.cloneNode(true) as HTMLElement;
      }
      const video = x.el;
      const still = document.createElement("canvas");
      const ratio = Math.min(2, devicePixelRatio);
      still.width = w * ratio;
      still.height = h * ratio;
      const source = video.readyState >= 2 ? video : poster.complete && poster.naturalWidth ? poster : null;
      if (source) still.getContext("2d")!.drawImage(source, 0, 0, still.width, still.height);
      return () => {
        const screen = document.createElement("div");
        screen.className = "swordplay__screen";
        const canvas = document.createElement("canvas");
        canvas.width = still.width;
        canvas.height = still.height;
        canvas.getContext("2d")!.drawImage(still, 0, 0);
        screen.append(canvas);
        return screen;
      };
    };

    const smash = (x: BoxTarget, at: Vec, v: Vec, now: number) => {
      const { left, top } = x.rect;
      const w = x.rect.right - left;
      const h = x.rect.bottom - top;
      const cx = clamp(at.x - left, w * 0.15, w * 0.85);
      const cy = clamp(at.y - top, h * 0.15, h * 0.85);
      const around = 2 * (w + h);
      const on = (s: number): [number, number] =>
        s < w ? [s, 0] : s < w + h ? [w, s - w] : s < 2 * w + h ? [w - (s - w - h), h] : [0, h - (s - 2 * w - h)];
      const corners = [w, w + h, 2 * w + h, around, around + w, around + w + h, around + 2 * w + h];
      const count = 6 + Math.floor(rand(0, 3));
      const cuts = Array.from({ length: count }, (_, i) => ((i + rand(0.2, 0.8)) / count) * around);
      const piece = pieceOf(x, w, h);

      cuts.forEach((from, i) => {
        const to = i + 1 < count ? cuts[i + 1] : cuts[0] + around;
        const points: [number, number][] = [[cx, cy], on(from), ...corners.filter((c) => c > from && c < to).map((c) => on(c % around)), on(to % around)];
        const mx = points.reduce((sum, p) => sum + p[0], 0) / points.length;
        const my = points.reduce((sum, p) => sum + p[1], 0) / points.length;
        const away = Math.hypot(mx - cx, my - cy) || 1;
        const speed = rand(140, 380);
        const shard = document.createElement("div");
        shard.className = "swordplay__shard";
        place(shard, x.rect);
        shard.style.clipPath = `polygon(${points.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(", ")})`;
        shard.style.transformOrigin = `${mx}px ${my}px`;
        shard.append(piece());
        fling(shard, ((mx - cx) / away) * speed + clamp(v.x * 0.25, -400, 400), ((my - cy) / away) * speed + clamp(v.y * 0.25, -400, 400) - 120, rand(-7, 7), rand(0.8, 1.2));
      });

      for (let i = 0; i < 3; i++) star(left + rand(0, w), top + rand(0, h));
      if (x.el instanceof HTMLVideoElement) x.el.pause();
      x.cracks?.remove();
      x.cracks = null;
      x.el.classList.add("is-sp-smashed");
      x.downUntil = now + RESPAWN_MS;
    };

    const mend = (x: BoxTarget) => {
      x.hp = x.maxHp;
      x.downUntil = 0;
      x.bites = [];
      x.cracks?.remove();
      x.cracks = null;
      x.el.style.clipPath = "";
      x.el.classList.remove("is-sp-smashed");
      flash(x.el, "is-sp-back", 260);
    };

    // The game asks less speed of a hit near the hilt than at the tip, so the gate rises along the blade.
    const lands = (speed: number, along: number) =>
      speed >= STRIKE.speed * (STRIKE.innerShare + (1 - STRIKE.innerShare) * along);

    const blade = (p: Pose) => ({
      ax: p.pivotX + p.dirX * BLADE.from, ay: p.pivotY + p.dirY * BLADE.from,
      bx: p.pivotX + p.dirX * BLADE.to, by: p.pivotY + p.dirY * BLADE.to,
    });

    const strike = (from: Pose | null, to: Pose, now: number) => {
      const b = blade(to);
      const was = from ? blade(from) : b;
      const pointAt = (t: number, s = b) => ({ x: s.ax + (s.bx - s.ax) * t, y: s.ay + (s.by - s.ay) * t });
      const speedAt = (t: number) => {
        const p = pointAt(t);
        const q = pointAt(t, was);
        return { x: (p.x - q.x) / STEP, y: (p.y - q.y) / STEP };
      };

      for (const t of texts) {
        if (t.gone === t.glyphs.length || firstEntry(b.ax, b.ay, b.bx, b.by, t.box, BLADE.radius) === null) continue;
        for (const g of t.glyphs) {
          if (g.gone) continue;
          const along = firstTouch(b.ax, b.ay, b.bx, b.by, g.x, g.y, g.r + BLADE.radius);
          if (along !== null && lands(to.headSpeed, along)) knock(t, g, speedAt(along), now);
        }
      }

      for (const x of boxes) {
        if (x.downUntil || now < x.readyAt) continue;
        const along = firstEntry(b.ax, b.ay, b.bx, b.by, x.rect, BLADE.radius);
        if (along === null || !lands(to.headSpeed, along)) continue;
        const at = pointAt(along);
        at.x = clamp(at.x, x.rect.left, x.rect.right);
        at.y = clamp(at.y, x.rect.top, x.rect.bottom);
        const v = speedAt(along);
        const crit = Math.random() < STRIKE.critChance;
        const amount = STRIKE.damage * (crit ? STRIKE.critDamage : 1);
        x.hp -= amount;
        x.readyAt = now + STRIKE.cooldownMs;
        x.lastHit = now;
        star(at.x, at.y);
        damageNumber(at.x, at.y - 18, amount, crit);
        chips(x, at, v);
        if (x.hp <= 0) {
          smash(x, at, v, now);
          continue;
        }
        bite(x, at);
        crack(x, at);
        flash(x.el, "is-sp-hit", 90);
        flash(x.el, "is-sp-struck", 260);
      }
    };

    const drift = (dt: number) => {
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life) {
          p.el.remove();
          particles.splice(i, 1);
          continue;
        }
        p.vy += GRAVITY * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.turn += p.spin * dt;
        p.el.style.transform = `translate(${p.x}px, ${p.y}px) rotate(${p.turn}rad)`;
        p.el.style.opacity = String(Math.min(1, (1 - p.age / p.life) / 0.35));
      }
    };

    const recover = (now: number) => {
      let pending = false;
      for (const t of texts) {
        if (!t.gone) continue;
        if (now - t.lastHit > (t.gone === t.glyphs.length ? RESPAWN_MS : HEAL_MS)) regrow(t);
        else pending = true;
      }
      for (const x of boxes) {
        if (x.downUntil ? now >= x.downUntil : x.hp < x.maxHp && now - x.lastHit > HEAL_MS) mend(x);
        else if (x.downUntil || x.hp < x.maxHp) pending = true;
      }
      return pending;
    };

    const seat = () => {
      const o = origin();
      const x = pointer.x - o.x;
      const y = pointer.y - o.y;
      hero.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      return { x, y };
    };

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - then) / 1000);
      then = now;

      if (live) {
        const at = seat();
        if (armed) {
          if (jumped) {
            swing.rebase(at.x + HAND.x, at.y + HAND.y);
            last = null;
            jumped = false;
          }
          const pose = swing.update(at.x + HAND.x, at.y + HAND.y, dt, steps);
          for (const step of steps) {
            strike(last, step, now);
            last = step;
          }
          sword.style.transform =
            `translate(${pose.dirX * SWORD.orbit}px, ${pose.dirY * SWORD.orbit}px) ` +
            `rotate(${Math.atan2(pose.dirY, pose.dirX) + Math.PI / 2}rad) ` +
            `translate(-50%, calc(-100% + ${SWORD.grip}px))`;
        }
      }

      drift(dt);
      const pending = recover(now);
      frame = (live && onScreen) || pending || particles.length ? requestAnimationFrame(tick) : 0;
    };

    const run = () => {
      if (frame) return;
      then = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const point = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      const over = e.pointerType === "mouse" && e.target instanceof Element && e.target.closest(CLICKABLE);
      hero.classList.toggle("is-pointer", Boolean(over));
    };
    const video = scope.querySelector("video");
    const wake = () => {
      live = true;
      seat();
      root.classList.add("is-live");
      scope.classList.add("is-swordplay-live");
      run();
    };
    const enter = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      // Chrome's overflow button keeps the system cursor and can't be styled, so its menu is emptied to hide it.
      video?.setAttribute("controlslist", "nodownload noplaybackrate noremoteplayback");
      video?.setAttribute("disablepictureinpicture", "");
      point(e);
      measure();
      swing.reset();
      last = null;
      wake();
    };
    // A finger has no hover: the arrow stays where it last touched, and scrolling the page under it swings the sword.
    const touch = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || !armed) return;
      point(e);
      jumped = true;
      wake();
    };
    const leave = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      live = false;
      root.classList.remove("is-live");
      scope.classList.remove("is-swordplay-live");
    };
    const take = (e: PointerEvent) => {
      if (armed || e.button !== 0) return;
      e.preventDefault();
      armed = true;
      collect();
      measure();
      swing.reset();
      last = null;
      root.classList.add("is-armed");
      scope.classList.add("is-swordplay-armed");
      hero.classList.remove("is-pointer");
      if (e.pointerType !== "mouse") {
        point(e);
        wake();
      }
      const o = origin();
      const box = boxOf(planted, o);
      star((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    };

    const resized = new ResizeObserver(measure);
    resized.observe(scope);
    const seen = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      jumped = true;
      if (onScreen && live) run();
    });
    seen.observe(scope);
    scope.addEventListener("pointerdown", touch);
    scope.addEventListener("pointerenter", enter);
    scope.addEventListener("pointermove", point);
    scope.addEventListener("pointerleave", leave);
    planted.addEventListener("pointerdown", take);

    return () => {
      resized.disconnect();
      seen.disconnect();
      scope.removeEventListener("pointerdown", touch);
      scope.removeEventListener("pointerenter", enter);
      scope.removeEventListener("pointermove", point);
      scope.removeEventListener("pointerleave", leave);
      planted.removeEventListener("pointerdown", take);
      cancelAnimationFrame(frame);
      for (const id of timers) clearTimeout(id);
      for (const x of boxes) {
        x.el.style.clipPath = "";
        x.el.classList.remove("is-sp-smashed", "is-sp-hit", "is-sp-struck", "is-sp-back");
      }
      for (const { node, parts } of splits) {
        parts[0].parentNode?.insertBefore(node, parts[0]);
        for (const part of parts) part.parentNode?.removeChild(part);
      }
      fx.replaceChildren();
      video?.removeAttribute("controlslist");
      video?.removeAttribute("disablepictureinpicture");
      root.classList.remove("is-live", "is-armed");
      scope.classList.remove("is-swordplay-live", "is-swordplay-armed");
    };
  }, []);

  const corner = (
    <svg viewBox="0 0 24 24" width="24" height="24">
      <path d="M4 22V4H22" fill="none" stroke="#15110e" strokeWidth="6.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 22V4H22" fill="none" stroke="#fffdf7" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );

  return (
    <div className="swordplay" ref={rootRef} aria-hidden="true">
      <div className="swordplay__planted">
        <img src={`${ART}/sword-planted.webp`} alt="" width={62} height={98} />
        <span className="swordplay__mark">{corner}{corner}{corner}{corner}</span>
      </div>
      <div className="swordplay__fx" />
      <div className="swordplay__hero">
        <img className="swordplay__sword" src={`${ART}/sword.webp`} alt="" width={32} height={82} />
        <img className="swordplay__arrow" src={`${ART}/cursor.webp`} alt="" width={39} height={46} />
        <img className="swordplay__pointer" src={`${ART}/pointer.webp`} alt="" width={39} height={47} />
      </div>
    </div>
  );
}
