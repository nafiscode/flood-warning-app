import { describe, it, expect, vi, afterEach } from "vitest";
import { GET } from "@/app/api/malaysia/stations/route";
import { readMalaysiaLive } from "@/lib/malaysia-live";
vi.mock("@/lib/malaysia-live", async (original) => ({
  ...(await original<typeof import("@/lib/malaysia-live")>()),
  readMalaysiaLive: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
describe("Malaysia map source route gating", () => {
  it("never calls source when disabled", async () => {
    vi.stubEnv("JAGA_MALAYSIA_LIVE", "");
    expect((await GET()).status).toBe(404);
    expect(readMalaysiaLive).not.toHaveBeenCalled();
  });
  it("returns only the validated observation response with no-store when explicitly enabled", async () => {
    vi.stubEnv("JAGA_MALAYSIA_LIVE", "1");
    vi.mocked(readMalaysiaLive).mockResolvedValue({ points: [] });
    const result = await GET();
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.json()).toEqual({ points: [] });
    expect(readMalaysiaLive).toHaveBeenCalledOnce();
  });
});
