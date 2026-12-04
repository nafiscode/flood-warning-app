import { describe, expect, it } from "vitest";
import { announcementLink, splitOwnLinks } from "@/lib/announce-link";
import { announcementPayload } from "@/lib/push";

const ORIGIN = "https://jagaapp.org";

describe("announcementLink", () => {
  it("opens the own-site page the words point to", () => {
    expect(announcementLink("ดูวิธีทำ: https://jagaapp.org/install", ORIGIN)).toBe("/install");
    expect(announcementLink("See https://jagaapp.org/en/install.", ORIGIN)).toBe("/en/install");
  });
  it("never opens somebody else's address", () => {
    expect(announcementLink("https://evil.example/install", ORIGIN)).toBeNull();
    expect(announcementLink("https://jagaapp.org.evil.example/install", ORIGIN)).toBeNull();
  });
  it("is null with no address or no origin", () => {
    expect(announcementLink("no link here", ORIGIN)).toBeNull();
    expect(announcementLink("https://jagaapp.org/install", "")).toBeNull();
  });
});

describe("splitOwnLinks", () => {
  it("cuts the words around an own-site address, keeping the full text", () => {
    const parts = splitOwnLinks("a https://jagaapp.org/install. b", ORIGIN);
    expect(parts.map((p) => p.text).join("")).toBe("a https://jagaapp.org/install. b");
    expect(parts.find((p) => p.path)?.path).toBe("/install");
  });
  it("leaves a foreign address as plain text", () => {
    expect(splitOwnLinks("see https://evil.example/x", ORIGIN)).toEqual([
      { text: "see https://evil.example/x" },
    ]);
  });
});

describe("announcementPayload with a link", () => {
  const messages = {
    th: "ดู https://jagaapp.org/install",
    en: "See https://jagaapp.org/en/install",
  };
  it("opens the page the words point to, in the reader's language", () => {
    expect(announcementPayload({ id: "a", messages }, "th", "T", ORIGIN)?.url).toBe("/install");
    expect(announcementPayload({ id: "a", messages }, "en", "T", ORIGIN)?.url).toBe("/en/install");
  });
  it("still opens the home screen when the words carry no link", () => {
    expect(announcementPayload({ id: "a", messages: { th: "x" } }, "th", "T", ORIGIN)?.url).toBe(
      "/",
    );
    expect(announcementPayload({ id: "a", messages }, "th", "T")?.url).toBe("/");
  });
});
