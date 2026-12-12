/**
 * The social flood feed (A20): which links are accepted, what the card says, and the two things it
 * must never do - look like an alert, or draw anything at all when there is nothing approved.
 */
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SocialFeed } from "@/components/home/SocialFeed";
import { platformOf, postsFor, summaryIn, toSocialPost, type SocialPost } from "@/lib/social-feed";
import th from "@/messages/th.json";
import { renderWithIntl } from "./render";

const row = (over: Record<string, unknown> = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  platform: "youtube",
  url: "https://www.youtube.com/watch?v=abcdefghijk",
  author: "ช่องข่าวท้องถิ่น",
  summary: { th: "น้ำท่วมถนนสายยะลา-เบตง", en: "Water over the Yala road" },
  provinces: ["95"],
  posted_at: "2026-12-12T03:00:00Z",
  ...over,
});

describe("which links are accepted", () => {
  it("takes the five platforms by their own host, and nothing else", () => {
    expect(platformOf("https://youtu.be/abc")).toBe("youtube");
    expect(platformOf("https://m.facebook.com/x/videos/1")).toBe("facebook");
    expect(platformOf("https://www.tiktok.com/@a/video/1")).toBe("tiktok");
    expect(platformOf("https://twitter.com/a/status/1")).toBe("x");
    // A host that only contains a platform's name, a plain-HTTP link, and nonsense.
    expect(platformOf("https://evil.example/?u=https://youtube.com")).toBeNull();
    expect(platformOf("https://notyoutube.com/x")).toBeNull();
    expect(platformOf("http://youtube.com/x")).toBeNull();
    expect(platformOf("javascript:alert(1)")).toBeNull();
    expect(platformOf("https://user:pw@youtube.com/x")).toBeNull();
  });

  it("drops a row whose link and platform disagree, or that has no Thai summary", () => {
    expect(toSocialPost(row())).not.toBeNull();
    expect(toSocialPost(row({ platform: "tiktok" }))).toBeNull();
    expect(toSocialPost(row({ summary: { en: "English only" } }))).toBeNull();
    expect(toSocialPost(row({ summary: { th: "   " } }))).toBeNull();
    expect(toSocialPost(row({ posted_at: "not a date" }))).toBeNull();
  });
});

describe("the order and the words", () => {
  const post = (id: string, province: string, when: string): SocialPost =>
    toSocialPost(row({ id, provinces: [province], posted_at: when }))!;

  it("puts the reader's own province first, newest first within it", () => {
    const mine = post("11111111-1111-4111-8111-111111111111", "95", "2026-12-10T03:00:00Z");
    const minerNewer = post("22222222-2222-4222-8222-222222222222", "95", "2026-12-12T03:00:00Z");
    const elsewhere = post("33333333-3333-4333-8333-333333333333", "90", "2026-12-13T03:00:00Z");
    expect(postsFor([mine, minerNewer, elsewhere], "95").map((p) => p.id)).toEqual([
      minerNewer.id,
      mine.id,
      elsewhere.id,
    ]);
    // With no province chosen it is simply newest first.
    expect(postsFor([mine, minerNewer, elsewhere], null)[0]!.id).toBe(elsewhere.id);
  });

  it("falls back to the Thai summary rather than translating anything", () => {
    const p = post("11111111-1111-4111-8111-111111111111", "95", "2026-12-12T03:00:00Z");
    expect(summaryIn(p, "en")).toBe("Water over the Yala road");
    expect(summaryIn(p, "ms")).toBe(p.summary.th);
  });
});

describe("the card on the home screen", () => {
  // The suite runs in one environment (`--no-isolate`), so the stand-in for fetch is put back
  // after every test rather than left for the next file.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const feed = (posts: unknown[]) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ generatedAt: "2026-12-12T04:00:00Z", posts }), {
        headers: { "content-type": "application/json" },
      }),
    );
  };

  it("draws nothing at all while there is nothing approved", () => {
    const { container } = renderWithIntl(<SocialFeed province="95" />);
    // Not "no posts": an empty list here would read as "no flooding" (safety rule 10).
    expect(container.textContent).toBe("");
  });

  it("shows the admin's summary, says Jaga has not checked it, and links out", async () => {
    feed([row()]);
    renderWithIntl(<SocialFeed province="95" />);
    // The feed is asked for only once the page is quiet, so the wait is longer than the default.
    const summary = await screen.findByText("น้ำท่วมถนนสายยะลา-เบตง", {}, { timeout: 4000 });
    expect(summary).toBeTruthy();
    expect(screen.getByText(th.socialFeed.notChecked)).toBeTruthy();
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(row().url);
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("never embeds the footage: no iframe, no image, and no alert colour", async () => {
    feed([row()]);
    const { container } = renderWithIntl(<SocialFeed province="95" />);
    await screen.findByText("น้ำท่วมถนนสายยะลา-เบตง", {}, { timeout: 4000 });
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("video")).toBeNull();
    expect(container.innerHTML).not.toMatch(/jaga-(watch|warning|evacuate)/);
  });
});
