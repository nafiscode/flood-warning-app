import { afterEach, describe, expect, it } from "vitest";

import { isStaleBuild, problemCode, RELOAD_GUARD_MS, reloadOnce } from "@/lib/page-error";

describe("the page's error screen", () => {
  afterEach(() => sessionStorage.clear());

  it("knows a file lost to a new deploy from a fault in the page", () => {
    expect(isStaleBuild({ name: "ChunkLoadError", message: "Loading chunk 123 failed." })).toBe(
      true,
    );
    expect(isStaleBuild({ name: "TypeError", message: "Importing a module script failed." })).toBe(
      true,
    );
    expect(
      isStaleBuild({
        name: "TypeError",
        message: "Failed to fetch dynamically imported module: /x.js",
      }),
    ).toBe(true);
    expect(isStaleBuild({ name: "TypeError", message: "x is undefined" })).toBe(false);
  });

  it("reloads by itself once, never in a loop", () => {
    expect(reloadOnce(1_000_000)).toBe(true);
    expect(reloadOnce(1_000_000 + 5_000)).toBe(false);
    expect(reloadOnce(1_000_000 + RELOAD_GUARD_MS + 1)).toBe(true);
  });

  it("shows a short code: the server's digest, else the error's own words", () => {
    expect(problemCode({ digest: "12345" })).toBe("12345");
    expect(problemCode({ name: "TypeError", message: "a\n  b" })).toBe("TypeError: a b");
    expect(problemCode({ name: "E", message: "x".repeat(400) }).length).toBe(140);
  });
});
