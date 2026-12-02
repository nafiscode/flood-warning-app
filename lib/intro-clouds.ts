import type { Map as MapLibreMap } from "maplibre-gl";

/*
 * The cloud deck of the opening flight (the owner, 2 Dec 2026: "make it more epic ... cinematic,
 * pass clouds"). Between space and the four provinces the camera drops through a layer of cloud:
 * puffs open out from the middle of the view and rush past its edges, a brief whiteout at the
 * heart of the deck, and the provinces come out underneath. Black letterbox bars frame the shot
 * while it plays and slide away when it lands.
 *
 * Everything is drawn on one canvas over the map, from shapes made in the browser: no picture is
 * downloaded, so it costs no bandwidth anywhere. It follows the map's own zoom and bearing each
 * frame, so it stays in step with the flight and stops with it. It never takes a touch
 * (pointer-events: none), and it only runs inside the opening flight, which is already skipped
 * for reduced motion and Data Saver.
 */

/** One puff: where it sits in the deck and how it looks when the camera is level with it. */
export type Puff = {
  /** The zoom at which the camera passes this puff. */
  passZoom: number;
  /** Direction from the middle of the view, radians. */
  angle: number;
  /** Distance from the middle when level with it, as a share of half the screen's diagonal. */
  reach: number;
  /** Width when level with it, as a share of the screen's short side. */
  size: number;
  variant: number;
};

/** The camera's distance past a puff over which it is drawn: it appears, swells, and is gone. */
export const PUFF_FROM = -1.7;
export const PUFF_TO = 1.0;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A small fixed-seed generator, so the deck is the same every time and tests can pin it. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The cloud deck between two zooms, `count` puffs spread through it. */
export function makeDeck(bottom: number, top: number, count = 28, seed = 7): Puff[] {
  const rnd = seeded(seed);
  const puffs: Puff[] = [];
  for (let i = 0; i < count; i++) {
    puffs.push({
      passZoom: bottom + ((top - bottom) * (i + rnd())) / count,
      angle: rnd() * Math.PI * 2,
      // Few dead centre, so the provinces show through the gaps on the way down.
      reach: 0.18 + rnd() * 0.75,
      size: 0.55 + rnd() * 0.7,
      variant: Math.floor(rnd() * SPRITES),
    });
  }
  return puffs;
}

/** How strongly a puff shows when the camera is `past` zoom levels beyond it (0 = level). */
export function puffAlpha(past: number): number {
  return smooth(PUFF_FROM, -0.6, past) * (1 - smooth(0.15, PUFF_TO, past));
}

/** The whiteout at the heart of the deck: none above or below it, strongest in the middle. */
export function hazeAlpha(zoom: number, bottom: number, top: number): number {
  const mid = (bottom + top) / 2;
  const width = Math.max(0.3, (top - bottom) * 0.22);
  return Math.exp(-(((zoom - mid) / width) ** 2));
}

const SPRITES = 4;
const SPRITE_PX = 256;

/** A soft cumulus: overlapping round lobes, flatter underneath, shaded a little at its base. */
function drawSprite(seed: number, night: boolean): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = SPRITE_PX;
  c.height = SPRITE_PX;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const rnd = seeded(seed * 97 + 3);
  const lit = night ? "150,164,190" : "255,255,255";
  for (let i = 0; i < 16; i++) {
    const x = SPRITE_PX * (0.22 + rnd() * 0.56);
    const y = SPRITE_PX * (0.32 + rnd() * 0.36);
    const r = SPRITE_PX * (0.12 + rnd() * 0.16);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${lit},0.55)`);
    g.addColorStop(0.55, `rgba(${lit},0.3)`);
    g.addColorStop(1, `rgba(${lit},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Shade the underside, only where there is cloud.
  ctx.globalCompositeOperation = "source-atop";
  const shade = ctx.createLinearGradient(0, SPRITE_PX * 0.3, 0, SPRITE_PX * 0.75);
  shade.addColorStop(0, "rgba(0,0,0,0)");
  shade.addColorStop(1, night ? "rgba(10,14,24,0.45)" : "rgba(120,135,160,0.35)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, SPRITE_PX, SPRITE_PX);
  return c;
}

export type IntroClouds = {
  /** Slide the bars away and take the canvas off once they have gone. */
  stop: () => void;
};

const BARS_IN_MS = 900;
const BARS_OUT_MS = 700;

export function startIntroClouds(
  map: MapLibreMap,
  opts: { bottom: number; top: number; night: boolean },
): IntroClouds {
  const container = map.getContainer();
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.setAttribute("data-intro-clouds", "true");
  Object.assign(canvas.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
    zIndex: "1",
  });
  container.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  const sprites = Array.from({ length: SPRITES }, (_, i) => drawSprite(i + 1, opts.night));
  const deck = makeDeck(opts.bottom, opts.top);
  const haze = opts.night ? "18,26,40" : "246,248,252";
  const cloudMax = opts.night ? 0.6 : 0.92;
  const hazeMax = opts.night ? 0.5 : 0.7;

  const began = performance.now();
  let ending: number | null = null;
  let frame = 0;

  // Decoration only: if drawing ever fails, the clouds go and the flight carries on without them.
  const draw = (now: number) => {
    try {
      paint(now);
    } catch (error) {
      console.error("map intro clouds", error);
      canvas.remove();
    }
  };
  const paint = (now: number) => {
    if (!ctx) return;
    // One CSS pixel per canvas pixel: the clouds are soft, and a phone has less to fill.
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);
    const zoom = map.getZoom();
    const turn = (-map.getBearing() * Math.PI) / 180;
    const cx = w / 2;
    const cy = h / 2;
    const halfDiag = Math.hypot(w, h) / 2;
    const short = Math.min(w, h);

    if (ending === null) {
      // Nearest last, so the puff rushing past is on top.
      const live = deck
        .map((p) => ({ p, past: zoom - p.passZoom }))
        .filter(({ past }) => past > PUFF_FROM && past < PUFF_TO)
        .sort((a, b) => a.past - b.past);
      for (const { p, past } of live) {
        const grow = 2 ** past;
        const size = p.size * short * grow;
        const dist = p.reach * halfDiag * grow;
        const x = cx + Math.cos(p.angle + turn) * dist;
        const y = cy + Math.sin(p.angle + turn) * dist;
        const sprite = sprites[p.variant];
        if (!sprite) continue;
        ctx.globalAlpha = puffAlpha(past) * cloudMax;
        ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
      }
      const fog = hazeAlpha(zoom, opts.bottom, opts.top) * hazeMax;
      if (fog > 0.01) {
        ctx.globalAlpha = 1;
        const g = ctx.createRadialGradient(cx, cy, short * 0.1, cx, cy, halfDiag);
        g.addColorStop(0, `rgba(${haze},${fog * 0.85})`);
        g.addColorStop(1, `rgba(${haze},${fog})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
    }

    // Letterbox bars: in at the start, out when the shot lands.
    const open = smooth(0, 1, (now - began) / BARS_IN_MS);
    const shut = ending === null ? 1 : 1 - smooth(0, 1, (now - ending) / BARS_OUT_MS);
    const bar = Math.min(h * 0.085, w * 0.12) * open * shut;
    if (bar > 0.5) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, bar);
      ctx.fillRect(0, h - bar, w, bar);
    }
    ctx.globalAlpha = 1;

    if (ending !== null && now - ending >= BARS_OUT_MS) {
      canvas.remove();
      return;
    }
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);

  return {
    stop: () => {
      if (ending !== null) return;
      ending = performance.now();
      if (!canvas.isConnected) cancelAnimationFrame(frame);
    },
  };
}
