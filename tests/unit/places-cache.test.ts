import { describe, expect, it, vi } from "vitest";
import { createPlacesCache } from "@/lib/places-cache";

const MIN = 60_000;

function setup() {
  let t = 1_000_000;
  const cache = createPlacesCache<string[]>(5 * MIN, 30 * MIN, () => t);
  return { cache, advance: (ms: number) => (t += ms) };
}
const ok = (v: string[]) => vi.fn(async () => ({ data: v, error: null }));
const fail = () => vi.fn(async () => ({ data: null, error: new Error("down") }));

describe("the places memory", () => {
  it("asks the database once while the answer is fresh", async () => {
    const { cache, advance } = setup();
    const load = ok(["a"]);
    expect((await cache(load)).data).toEqual(["a"]);
    advance(4 * MIN);
    expect((await cache(load)).data).toEqual(["a"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("asks again after five minutes and keeps the new answer", async () => {
    const { cache, advance } = setup();
    await cache(ok(["a"]));
    advance(5 * MIN);
    const load = ok(["b"]);
    expect((await cache(load)).data).toEqual(["b"]);
    expect(load).toHaveBeenCalledTimes(1);
    advance(MIN);
    expect((await cache(ok(["c"]))).data).toEqual(["b"]);
  });

  it("serves the older copy if the database cannot answer, for up to 30 minutes", async () => {
    const { cache, advance } = setup();
    await cache(ok(["a"]));
    advance(10 * MIN);
    const down = fail();
    const during = await cache(down);
    expect(down).toHaveBeenCalledTimes(1);
    expect(during).toEqual({ data: ["a"], error: null });
    advance(25 * MIN);
    const after = await cache(fail());
    expect(after.data).toBeNull();
    expect(after.error).toBeInstanceOf(Error);
  });

  it("passes the error on when there is nothing to fall back to", async () => {
    const { cache } = setup();
    const answer = await cache(fail());
    expect(answer.data).toBeNull();
    expect(answer.error).toBeInstanceOf(Error);
  });

  it("treats a thrown error like a failed answer", async () => {
    const { cache, advance } = setup();
    await cache(ok(["a"]));
    advance(6 * MIN);
    const thrown = vi.fn(async () => {
      throw new Error("network");
    });
    expect((await cache(thrown)).data).toEqual(["a"]);
  });

  it("lets visitors who arrive together share one question", async () => {
    const { cache } = setup();
    let release: (v: { data: string[]; error: null }) => void = () => {};
    const load = vi.fn(() => new Promise<{ data: string[]; error: null }>((r) => (release = r)));
    const both = Promise.all([cache(load), cache(load)]);
    release({ data: ["a"], error: null });
    const [x, y] = await both;
    expect(load).toHaveBeenCalledTimes(1);
    expect(x.data).toEqual(["a"]);
    expect(y.data).toEqual(["a"]);
  });

  it("does not keep a failed answer: the next visitor asks again", async () => {
    const { cache } = setup();
    await cache(fail());
    const load = ok(["a"]);
    expect((await cache(load)).data).toEqual(["a"]);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
