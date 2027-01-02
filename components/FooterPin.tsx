"use client";

import { useEffect } from "react";

/**
 * Nothing to see: keeps the page clear of the hotline bar at the foot of the screen.
 *
 * The bar is `position: fixed` to the screen's bottom edge (app/[locale]/layout.tsx). It used to
 * be `sticky`, which sits where the browser's layout viewport says, and on a phone that drifted:
 * after the address bar or the home-indicator strip changed size, the bar floated above the edge
 * with page content showing under it (the owner, 19 Dec 2026). A fixed bar cannot drift, but it
 * leaves the page flow, so its measured height is published as `--jaga-footer` and the body pads
 * itself by that much (app/globals.css) - two lines in Thai, one in English, taller again with
 * enlarged text.
 */
export function FooterPin() {
  useEffect(() => {
    const bar = document.querySelector("footer");
    if (!bar) return;
    const root = document.documentElement;
    const measure = () =>
      root.style.setProperty(
        "--jaga-footer",
        `${Math.round(bar.getBoundingClientRect().height)}px`,
      );
    measure();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(bar);
    window.addEventListener("resize", measure);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return null;
}
