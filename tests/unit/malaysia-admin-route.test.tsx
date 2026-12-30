import { describe, expect, it, vi } from "vitest";
import MalaysiaPage from "@/app/[locale]/admin/signals/malaysia/page";
import { isAdminHere } from "@/lib/admin-guard";
import { readMalaysiaReference } from "@/lib/malaysia-reference";
import { readThaiGolok } from "@/lib/malaysia-confidence-server";
vi.mock("@/lib/malaysia-confidence-server", () => ({ readThaiGolok: vi.fn() }));

vi.mock("@/lib/admin-guard", () => ({ isAdminHere: vi.fn() }));
vi.mock("@/lib/malaysia-reference", async (original) => ({
  ...(await original<typeof import("@/lib/malaysia-reference")>()),
  readMalaysiaReference: vi.fn(),
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: vi.fn(async () => (key: string) => key),
}));

describe("Malaysia admin route", () => {
  const params = Promise.resolve({ locale: "en" });
  const props = { params, searchParams: Promise.resolve({}) };
  it("rejects non-admins before fetching external data", async () => {
    vi.mocked(isAdminHere).mockResolvedValue(false);
    expect(await MalaysiaPage(props)).toBeNull();
    expect(readMalaysiaReference).not.toHaveBeenCalled();
    expect(readThaiGolok).not.toHaveBeenCalled();
  });
  it("loads the reference only after checking admin role", async () => {
    vi.mocked(isAdminHere).mockResolvedValue(true);
    vi.mocked(readMalaysiaReference).mockResolvedValue({
      water: [],
      rain: [],
      rantau: null,
      weather: null,
      checkedAt: 1,
    });
    vi.mocked(readThaiGolok).mockResolvedValue(null);
    expect(await MalaysiaPage(props)).not.toBeNull();
    expect(readMalaysiaReference).toHaveBeenCalledWith("en", "kelantan");
    expect(readThaiGolok).toHaveBeenCalledOnce();
  });
  it("does not fetch a Thai gauge for a state without a verified pair", async () => {
    vi.mocked(readThaiGolok).mockClear();
    vi.mocked(isAdminHere).mockResolvedValue(true);
    expect(
      await MalaysiaPage({ params, searchParams: Promise.resolve({ region: "perlis" }) }),
    ).not.toBeNull();
    expect(readMalaysiaReference).toHaveBeenCalledWith("en", "perlis");
    expect(readThaiGolok).not.toHaveBeenCalled();
  });
});
