import { useEffect, useRef, type RefObject } from "react";

import type { Trigger } from "@/lib/map-console";

/** What the reader does that says they are busy with the page. */
const ACTS = ["pointerdown", "keydown", "wheel", "touchmove"] as const;

/**
 * When the map opens a gauge that set off an alert (the owner, 20 Dec 2026); which gauges is
 * `triggeredGauges`. Each alert opens once per visit. On arrival it leaves alone a reader who came
 * by a link asking for something else, or who has already tapped or scrolled. An alert that comes
 * in later opens too, but only moves the page of someone still at the top of it.
 */
export function useAlertGauge({
  ready,
  seenNow,
  here,
  linked,
  root,
  open,
}: {
  /** A fresh alert status and the gauges are both in hand. */
  ready: boolean;
  /** Every alert in force that has a gauge, in all four provinces. */
  seenNow: readonly string[];
  /** Those on the province on screen, the one to open first at the head. */
  here: readonly Trigger[];
  linked: boolean;
  root: RefObject<HTMLElement | null>;
  open: (triggers: readonly Trigger[], first: Trigger, scroll: boolean) => void;
}): void {
  const seen = useRef<Set<string> | null>(null);
  const acted = useRef(false);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const note = () => {
      acted.current = true;
    };
    for (const act of ACTS) element.addEventListener(act, note, { passive: true });
    return () => {
      for (const act of ACTS) element.removeEventListener(act, note);
    };
  }, [root]);

  useEffect(() => {
    if (!ready) return;
    const arrival = seen.current === null;
    const known = (seen.current ??= new Set());
    const first = here.find((t) => !known.has(t.alert.id));
    for (const id of seenNow) known.add(id);
    if (!first) return;
    if (arrival && (linked || acted.current || window.scrollY > 0)) return;
    open(here, first, arrival || window.scrollY === 0);
  });
}
