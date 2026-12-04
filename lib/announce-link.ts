/**
 * A link to Jaga's own pages inside an announcement's words (25 Oct 2026 onward: "see how to put
 * Jaga on your phone: https://jagaapp.org/install"). Pure, so both the bell (which turns it into a
 * link) and the push (which opens that page when tapped, not the home screen) read it one way.
 *
 * Only an address on Jaga's own origin counts. An admin's text can carry any address, and a
 * notification that opens somebody else's page would be a way to phish with Jaga's name.
 */
const URL_AT = /https?:\/\/[^\s<>"')]+/g;

/** The path (and query) of an own-site address, or null when the address is somebody else's. */
function ownPath(address: string, origin: string): string | null {
  try {
    const base = new URL(origin);
    const url = new URL(address.replace(/[.,;:!?]+$/, ""));
    if (url.origin !== base.origin) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

/** Where tapping a notification of these words should open: the first own-site address, if any. */
export function announcementLink(text: string, origin: string): string | null {
  if (!origin) return null;
  for (const match of text.matchAll(URL_AT)) {
    const path = ownPath(match[0], origin);
    if (path) return path;
  }
  return null;
}

export type TextPart = { text: string; path?: string };

/** The words cut into plain pieces and own-site addresses, for drawing the addresses as links. */
export function splitOwnLinks(text: string, origin: string): TextPart[] {
  if (!origin) return [{ text }];
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_AT)) {
    const raw = match[0];
    const trimmed = raw.replace(/[.,;:!?]+$/, "");
    const path = ownPath(trimmed, origin);
    if (!path) continue;
    const at = match.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at) });
    parts.push({ text: trimmed, path });
    last = at + trimmed.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts.length > 0 ? parts : [{ text }];
}
