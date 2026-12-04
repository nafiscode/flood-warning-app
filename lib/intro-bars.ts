import type { Map as MapLibreMap } from "maplibre-gl";

/*
 * The letterbox bars of the opening flight (the owner, 2 Dec 2026: "more epic ... cinematic").
 * Black bars frame the shot while it plays and slide away when it lands.
 *
 * There used to be a cloud deck here too, a layer of cloud the camera dropped through. The owner
 * had it taken out entirely on 5 Dec 2026: nothing of it is drawn any more, so the flight goes
 * from space straight down to the four provinces.
 *
 * The bars are drawn on one canvas over the map, so no picture is downloaded. It never takes a
 * touch (pointer-events: none), and it only runs inside the opening flight, which is already
 * skipped for reduced motion and Data Saver.
 */

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type IntroBars = {
  /** Slide the bars away and take the canvas off once they have gone. */
  stop: () => void;
};

const BARS_IN_MS = 900;
const BARS_OUT_MS = 700;

export function startIntroBars(map: MapLibreMap): IntroBars {
  const container = map.getContainer();
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.setAttribute("data-intro-bars", "true");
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

  const began = performance.now();
  let ending: number | null = null;
  let frame = 0;

  // Decoration only: if drawing ever fails, the bars go and the flight carries on without them.
  const draw = (now: number) => {
    try {
      paint(now);
    } catch (error) {
      console.error("map intro bars", error);
      canvas.remove();
    }
  };
  const paint = (now: number) => {
    if (!ctx) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);
    // In at the start, out when the shot lands.
    const open = smooth(0, 1, (now - began) / BARS_IN_MS);
    const shut = ending === null ? 1 : 1 - smooth(0, 1, (now - ending) / BARS_OUT_MS);
    const bar = Math.min(h * 0.085, w * 0.12) * open * shut;
    if (bar > 0.5) {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, bar);
      ctx.fillRect(0, h - bar, w, bar);
    }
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
