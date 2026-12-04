import type { Map as MapLibreMap } from "maplibre-gl";

/*
 * The cloud deck of the opening flight (the owner, 2 Dec 2026: "make it more epic ... cinematic,
 * pass clouds"). Between space and the four provinces the camera drops through a layer of cloud:
 * clouds open out from the middle of the view and rush past its edges, growing and smearing as
 * they go, the air thickens at the heart of the deck, and the provinces come out underneath.
 * Black letterbox bars frame the shot while it plays and slide away when it lands.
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
  /** How far this one's own flat base is turned from level, radians: no two sit the same way. */
  tilt: number;
  /** A thin wide sheet rather than a heaped cloud: the layers the camera punches through. */
  wisp: boolean;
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

/*
 * The deck: fewer clouds than there were, each of them bigger (the owner, 4 Dec 2026: "more
 * realistic but not too much cloud"). A real descent does not go through a hail of small puffs.
 * It passes a handful of heaped clouds close enough to tell their shape, and punches through two
 * or three thin sheets between them - which is what gives the deck layers rather than scatter,
 * at less cloud on the screen, not more.
 */
/** The cloud deck between two zooms, `count` puffs spread through it. */
export function makeDeck(bottom: number, top: number, count = 20, seed = 7): Puff[] {
  const rnd = seeded(seed);
  const puffs: Puff[] = [];
  for (let i = 0; i < count; i++) {
    // Every fourth one a sheet, so the layers are spread through the deck and not bunched.
    const wisp = i % 4 === 2;
    puffs.push({
      passZoom: bottom + ((top - bottom) * (i + rnd())) / count,
      angle: rnd() * Math.PI * 2,
      // Few heaped clouds dead centre, so the provinces show through the gaps on the way down.
      reach: wisp ? rnd() * 0.3 : 0.2 + rnd() * 0.8,
      size: wisp ? 2.1 + rnd() * 1.1 : 0.65 + rnd() * 0.75,
      variant: Math.floor(rnd() * SPRITES),
      tilt: (rnd() - 0.5) * 0.5,
      wisp,
    });
  }
  return puffs;
}

/** How strongly a puff shows when the camera is `past` zoom levels beyond it (0 = level). */
export function puffAlpha(past: number): number {
  return smooth(PUFF_FROM, -0.6, past) * (1 - smooth(0.15, PUFF_TO, past));
}

/**
 * The cloud the camera is inside, at the heart of the deck: none above or below it, strongest in
 * the middle. It thickens on the way in and clears quickly underneath, the way breaking out of
 * cloud actually goes - rather than the even fade in and out of a fog bank.
 */
export function hazeAlpha(zoom: number, bottom: number, top: number): number {
  const mid = (bottom + top) / 2;
  const width = Math.max(0.3, (top - bottom) * 0.22);
  return Math.exp(-(((zoom - mid) / (width * (zoom < mid ? 1.35 : 0.7))) ** 2));
}

const SPRITES = 5;
/** Heaped cloud: wider than it is tall, as one is seen from a little above. */
const SPRITE_W = 288;
const SPRITE_H = 184;
const WISPS = 3;
const WISP_W = 384;
const WISP_H = 88;
/** How far the deck slides across the dive, as a share of the screen's short side. */
const DRIFT = 0.07;
/** How far a cloud smears along its way as it rushes past the lens. */
const SMEAR = 0.55;

/**
 * Fade the picture out at its own border. A cloud passing close fills the screen many times its
 * drawn size, and anything touching the edge of its canvas is then cut off along a dead straight
 * line (the owner's dive, 4 Dec 2026, where a cloud had a ruled diagonal across it). Feathering
 * the border means a cloud can only ever end in cloud.
 */
function feather(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const edge = Math.min(w, h) * 0.12;
  ctx.globalCompositeOperation = "destination-out";
  const sides: [number, number, number, number, number, number, number, number][] = [
    [0, 0, edge, 0, 0, 0, edge, h],
    [w, 0, w - edge, 0, w - edge, 0, edge, h],
    [0, 0, 0, edge, 0, 0, w, edge],
    [0, h, 0, h - edge, 0, h - edge, w, edge],
  ];
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of sides) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, "rgba(0,0,0,1)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(rx, ry, rw, rh);
  }
  ctx.globalCompositeOperation = "source-over";
}

function sheet(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Turn a heap of soft blobs into cloud. Two things do the work. The density is pushed through a
 * ramp, so the heart of the cloud is nearly opaque and only the rim is frayed - a radial gradient
 * on its own reads as a ball of fog, which is what the first deck looked like. And it is lit from
 * above and a little from the left, bright at the crown and grey towards the flat base, because
 * that shading is most of what tells an eye "cloud" at a glance.
 *
 * Nothing happens where there is no canvas to read back (a test runner, an old browser): the
 * blobs are then left as they were drawn, soft but still cloud-coloured.
 */
function light(ctx: CanvasRenderingContext2D, w: number, h: number, base: number, night: boolean) {
  let picture: ImageData;
  try {
    picture = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const px = picture.data;
  const top = h * 0.06;
  const crown = night ? [176, 190, 214] : [255, 255, 255];
  const foot = night ? [24, 32, 50] : [118, 136, 166];
  for (let y = 0; y < h; y++) {
    // Where this row sits in the cloud: 1 at the lit crown, 0 at the shaded base.
    const up = Math.min(1, Math.max(0, (base - y) / (base - top))) ** 0.75;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const density = px[i + 3]! / 255;
      if (density === 0) continue;
      const k = Math.min(1, 0.24 + 0.72 * up + 0.12 * (1 - x / w));
      px[i] = foot[0]! + (crown[0]! - foot[0]!) * k;
      px[i + 1] = foot[1]! + (crown[1]! - foot[1]!) * k;
      px[i + 2] = foot[2]! + (crown[2]! - foot[2]!) * k;
      px[i + 3] = smooth(0.07, 0.5, density) * 245;
    }
  }
  ctx.putImageData(picture, 0, 0);
}

/**
 * One heaped cloud, grown rather than drawn: a row of round lobes standing on a flat base, fat in
 * the middle and tapering to the ends, with smaller lobes piled on their tops - the cauliflower a
 * real cumulus makes. The underside is then cut off almost level, since a cloud's base is where
 * the air reaches its dew point and is nearly a plane.
 */
function drawCloud(seed: number, night: boolean): HTMLCanvasElement {
  const c = sheet(SPRITE_W, SPRITE_H);
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const rnd = seeded(seed * 97 + 3);
  const base = SPRITE_H * 0.78;
  const lobes: [number, number, number][] = [];
  const heads = 7;
  for (let i = 0; i < heads; i++) {
    const t = (i + 0.5) / heads;
    const taper = 0.45 + 0.55 * Math.cos((t - 0.5) * Math.PI);
    const r = SPRITE_H * (0.2 + rnd() * 0.13) * taper * 1.4;
    lobes.push([SPRITE_W * (0.17 + 0.66 * t), base - r * (0.5 + rnd() * 0.4), r]);
  }
  for (let i = 0; i < 24; i++) {
    const [bx, by, br] = lobes[Math.floor(rnd() * heads)]!;
    const a = Math.PI * (1.1 + rnd() * 0.8);
    const d = br * (0.35 + rnd() * 0.7);
    lobes.push([bx + Math.cos(a) * d, by + Math.sin(a) * d, br * (0.28 + rnd() * 0.34)]);
  }
  ctx.globalCompositeOperation = "lighter";
  for (const [x, y, r] of lobes) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(255,255,255,0.6)");
    g.addColorStop(0.5, "rgba(255,255,255,0.28)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // The flat underside, faded out rather than ruled off, so it keeps a ragged edge.
  ctx.globalCompositeOperation = "destination-out";
  const cut = ctx.createLinearGradient(0, base, 0, base + SPRITE_H * 0.13);
  cut.addColorStop(0, "rgba(0,0,0,0)");
  cut.addColorStop(1, "rgba(0,0,0,1)");
  ctx.fillStyle = cut;
  ctx.fillRect(0, base, SPRITE_W, SPRITE_H - base);
  ctx.globalCompositeOperation = "source-over";
  feather(ctx, SPRITE_W, SPRITE_H);
  light(ctx, SPRITE_W, SPRITE_H, base, night);
  return c;
}

/** A thin sheet: wide, flat and faint, the layer the camera goes straight through. */
function drawWisp(seed: number, night: boolean): HTMLCanvasElement {
  const c = sheet(WISP_W, WISP_H);
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const rnd = seeded(seed * 131 + 11);
  const lit = night ? "150,164,190" : "255,255,255";
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 16; i++) {
    const rx = WISP_W * (0.1 + rnd() * 0.17);
    const ry = WISP_H * (0.16 + rnd() * 0.22);
    ctx.save();
    ctx.translate(WISP_W * (0.16 + rnd() * 0.68), WISP_H * (0.32 + rnd() * 0.36));
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${lit},0.26)`);
    g.addColorStop(0.6, `rgba(${lit},0.12)`);
    g.addColorStop(1, `rgba(${lit},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  feather(ctx, WISP_W, WISP_H);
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
  const clouds = Array.from({ length: SPRITES }, (_, i) => drawCloud(i + 1, opts.night));
  const sheets = Array.from({ length: WISPS }, (_, i) => drawWisp(i + 1, opts.night));
  const deck = makeDeck(opts.bottom, opts.top);
  const haze = opts.night ? "20,28,44" : "242,246,252";
  const cloudMax = opts.night ? 0.6 : 0.9;
  // Thick air, not a whiteout: enough to lose the ground for a moment, never a blank screen.
  const hazeMax = opts.night ? 0.36 : 0.48;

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
      // Nearest last, so the cloud rushing past is on top.
      const live = deck
        .map((p) => ({ p, past: zoom - p.passZoom }))
        .filter(({ past }) => past > PUFF_FROM && past < PUFF_TO)
        .sort((a, b) => a.past - b.past);
      for (const { p, past } of live) {
        const sprite = p.wisp ? sheets[p.variant % WISPS] : clouds[p.variant % SPRITES];
        if (!sprite) continue;
        const grow = 2 ** past;
        const wide = p.size * short * grow;
        const high = (wide * sprite.height) / sprite.width;
        const dist = p.reach * halfDiag * grow;
        // Wind: the deck slides a little across the dive, so nothing comes straight at the lens.
        const drift = DRIFT * short * Math.max(0, past);
        const ang = p.angle + turn;
        const x = cx + Math.cos(ang) * dist - Math.sin(ang) * drift;
        const y = cy + Math.sin(ang) * dist + Math.cos(ang) * drift;
        ctx.save();
        ctx.globalAlpha = puffAlpha(past) * cloudMax * (p.wisp ? 0.55 : 1);
        ctx.translate(x, y);
        /*
         * Stretched along the way it is going as it whips past, which is what a thing passing
         * close to a moving lens does; and turned with the map, so the deck belongs to the world
         * under it rather than to the screen.
         */
        ctx.rotate(ang);
        ctx.scale(1 + SMEAR * smooth(0, PUFF_TO, past), 1);
        ctx.rotate(p.tilt + turn - ang);
        ctx.drawImage(sprite, -wide / 2, -high / 2, wide, high);
        ctx.restore();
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
