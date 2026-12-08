// The X (x.com) quick-action plugin: X's own keyboard shortcuts (press ? on x.com, or open x.com/i/keyboard_shortcuts, for
// the list). Everything X-specific (keys, urls, page-text parsing, where the counts are on screen) is in the `X` table
// below; the verbs, flags, output and the write guard are in ../quick.ts, so another site's plugin only supplies the same table.
//
//     computer x <verb> [args] [--json]
//     computer x help

import { definePlugin, parseCount, type Post, type Reply, type Shortcut } from "../quick.ts";

// ---- parsing the text that Ctrl+A, Ctrl+C copies from an X page ----------------------------------------------------------

const AGE = /^(\d+[smhdw]|[A-Z][a-z]{2} \d{1,2}(, \d{4})?|Ad|Promoted)$/;
const HANDLE = /^@\w{1,15}$/;
const TIMESTAMP = /^\d{1,2}:\d{2}\s*[AP]M/;
const PLAYER = /^\d\d:\d\d( \/ \d\d:\d\d)?$/; // a video's clock, not text
// Where the thread ends and the page's other columns start.
const STOP = /^(Discover more|Relevant people|Live on X|What’s happening|Who to follow|Show replies|Show more replies)$/;

type Header = { at: number; end: number; handle: string; name: string; age: string | null };

/** `@h`, one to three name lines, `@h` again, then (replies, quotes) the age. The main post's header has no age. */
function headerAt(lines: string[], i: number): Header | null {
  if (!HANDLE.test(lines[i])) return null;
  for (let k = 2; k <= 4; k++) {
    if (lines[i + k] !== lines[i]) continue;
    const name = lines.slice(i + 1, i + k).filter(Boolean).join(" ");
    if (!name) return null;
    const next = lines[i + k + 1] ?? "";
    const age = AGE.test(next) ? next : null;
    return { at: i, end: i + k + (age ? 1 : 0), handle: lines[i], name, age };
  }
  return null;
}

const tidy = (ls: string[]) => ls.join("\n").replace(/^\n+|\n+$/g, "").replace(/[ \t]+\n/g, "\n");
const prepare = (text: string) => text.split("\n").map((l) => l.trim());

/** Every header-led block from `from` until the first STOP line; each block's text runs to the next header. */
function blocks(lines: string[], from: number): (Header & { text: string })[] {
  let to = lines.length;
  for (let i = from; i < lines.length; i++) if (STOP.test(lines[i]) && lines[i] !== "Show replies" && lines[i] !== "Show more replies") { to = i; break; }
  const heads: Header[] = [];
  for (let i = from; i < to; i++) { const h = headerAt(lines, i); if (h) { heads.push(h); i = h.end; } }
  return heads.map((h, n) => {
    let stop = heads[n + 1]?.at ?? to;
    for (let i = h.end + 1; i < stop; i++) if (STOP.test(lines[i])) { stop = i; break; }
    return { ...h, text: tidy(lines.slice(h.end + 1, stop)) };
  });
}

function parsePost(text: string, url: string): Post {
  const lines = prepare(text);
  const conv = lines.indexOf("Conversation");
  const start = conv >= 0 ? conv + 1 : 0;
  const ts = lines.findIndex((l, i) => i >= start && TIMESTAMP.test(l));
  const stop = ts >= 0 ? ts : lines.length;
  let main: Header | null = null;
  for (let i = start; i < stop && !main; i++) main = headerAt(lines, i);
  // Fallback: the title line `<Name> on X: "<text>"`.
  const title = lines.find((l) => /^.+ on X: ".*"$/.test(l))?.match(/^(.+?) on X: "(.*)"$/);
  const quoteHead = main ? (() => { for (let i = main!.end + 1; i < stop; i++) { const h = headerAt(lines, i); if (h?.age) return h; } return null; })() : null;
  const mainEnd = quoteHead?.at ?? stop;
  const body = (a: number, b: number) => tidy(lines.slice(a, b).filter((l) => !PLAYER.test(l)));
  const joined = ts >= 0 ? lines.slice(ts, ts + 6).join(" ") : "";
  const when = joined.match(/(\d{1,2}:\d{2}\s*[AP]M)\s*·\s*([A-Z][a-z]{2} \d{1,2}, \d{4})/);
  const views = joined.match(/·\s*([\d.,]+[KMB]?)\s*Views?/);
  return {
    url,
    author: main?.name ?? title?.[1] ?? null,
    handle: main?.handle ?? null,
    text: main ? body(main.end + 1, mainEnd) : title?.[2] ?? "",
    quoted: quoteHead ? { handle: quoteHead.handle, text: body(quoteHead.end + 1, stop) } : null,
    postedAt: when ? `${when[1]} · ${when[2]}` : null,
    views: parseCount(views?.[1]),
    replies: null, reposts: null, likes: null, bookmarks: null,
  };
}

/** Replies are the blocks after the post's own timestamp. A block with no age, or "Ad", is an ad: dropped. */
function parseReplies(text: string, author: string | null): Reply[] {
  const lines = prepare(text);
  const conv = lines.indexOf("Conversation");
  const ts = lines.findIndex((l, i) => i > conv && TIMESTAMP.test(l));
  const quotesLink = lines.indexOf("View quotes");
  // When the top of the thread has scrolled out of the page, there is no timestamp: take the whole page minus the post.
  const from = quotesLink >= 0 ? quotesLink + 1 : ts >= 0 ? ts + 1 : conv + 1;
  return blocks(lines, from)
    .filter((b) => b.age && b.age !== "Ad" && b.age !== "Promoted")
    .map((b) => ({ handle: b.handle, name: b.name, age: b.age!, text: b.text, isAuthor: b.handle === author }));
}

function parseQuotes(text: string): Reply[] {
  const lines = prepare(text);
  const from = Math.max(0, lines.findIndex((l) => l === "Quotes"));
  return blocks(lines, from)
    .filter((b) => b.age && b.age !== "Ad" && b.age !== "Promoted")
    .map((b) => ({ handle: b.handle, name: b.name, age: b.age!, text: b.text, isAuthor: false }));
}

/** A timeline or search page: every block with an age (own account header, sidebar and ads have none or say Ad). */
function parseFeed(text: string) {
  return blocks(prepare(text), 0)
    .filter((b) => b.age && b.age !== "Ad" && b.age !== "Promoted")
    .map((b) => ({ handle: b.handle, name: b.name, age: b.age!, text: b.text }));
}

/** The shortcuts dialog's text: section lines, then label + keys line pairs ("Home" "G H"). */
function parseShortcuts(text: string): Shortcut[] {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim() === "Keyboard shortcuts");
  const out: Shortcut[] = [];
  let section = "";
  const keyOf = (k: string) => k.trim().replace(/Ctrl\s*↵/i, "ctrl+Return").replace(/^([A-Z])( [A-Z])?$/, (m) => m.toLowerCase());
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (!/^\s/.test(l)) { section = l.trim(); continue; }
    const keys = lines[i + 1]?.trim();
    if (!keys) continue;
    // "Load new postsLoad new posts (unavailable)": the label twice.
    const label = l.trim().replace(/^(.+?)\1.*$/, "$1").replace(/…$/, "");
    out.push({ keys: keyOf(keys), action: label, section });
    i++;
  }
  return out;
}

// ---- the table ------------------------------------------------------------------------------------------------------------

export const X = definePlugin({
  name: "x",
  description: "X (x.com): read, search and navigate with X's own keyboard shortcuts",
  origin: "https://x.com",
  home: "https://x.com/home",
  keys: { help: "?", search: "/", next: "j", prev: "k", like: "l", repost: "t", bookmark: "b", reply: "r", post: "n", send: "ctrl+Return" },
  go: {
    home: "g h", explore: "g e", notifications: "g n", mentions: "g r", profile: "g p", likes: "g l", lists: "g i",
    bookmarks: "g b", chat: "g m", grok: "g g", drafts: "g f", scheduled: "g t", settings: "g s", display: "g d", "creator-studio": "g c", user: "g u",
  },
  ready: { post: /\nConversation\n[\s\S]*\bViews?\b/, shortcutsHelp: /A list of available keyboard shortcuts[\s\S]*Expand photo/ },
  searchUrl: (q, latest) => `https://x.com/search?q=${encodeURIComponent(q)}${latest ? "&f=live" : ""}`,
  quotesUrl: (post) => `${post.replace(/\/$/, "")}/quotes`,
  endMarker: /^Discover more$/m,
  // Articles (x.com/compose/articles). The visible labels the steps rely on: the empty state's "create a new Article" (Tab: the Write
  // button), "Add a cover" (Shift+Tab: its button; Tab: the title field, Enter: the body), "Preview" in the editor's header bar
  // (Tab: Publish, three Tabs: the "..." menu, whose first item is Delete Article), and the status "Draft · N words · Saved".
  articles: {
    url: "https://x.com/compose/articles",
    draftUrl: /^https:\/\/x\.com\/compose\/articles\/edit\/\d+$/,
    labels: { start: "create a new Article", cover: "Add a cover", header: "Preview", publishTabs: 1, moreTabs: 3, saved: /\bSaved\b/ },
  },
  parseShortcuts, parsePost, parseReplies, parseQuotes, parseFeed,
});
