"use client";

import { Component, type ReactNode } from "react";

/**
 * Keeps a fault inside the map from taking the page down with it (the owner saw the whole map
 * page replaced by an error screen, 2 Dec 2026). The map box shows the same line as a map that
 * could not start - "the lists below still work" - and everything else on the page, the alerts
 * and the hotlines with it, carries on (safety rules 4 and 7).
 */
export class MapBoundary extends Component<
  { failed: string; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("map", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <p
        role="alert"
        data-map-boundary="true"
        className="rounded-xl border border-jaga-line bg-jaga-surface px-4 py-3"
      >
        {this.props.failed}
      </p>
    );
  }
}
