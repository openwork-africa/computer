// Quick actions: the SDK's named verbs for driving a website through ITS OWN keyboard shortcuts in the running local
// computer. The platform-independent core lives here (the plugin interface, the shared verb set, the session, page copy,
// shortcut sequences, the write confirm guard, the close guard in guard.ts, output, dossier). A site is a plugin
// (plugins/<name>.ts: `definePlugin({...})`) that only supplies the site's table; sdk.ts exposes it as `pc.quick("x")`
// and cli.ts as `computer <plugin> <verb>`.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { config } from "./config.ts";
import { closeRecorded } from "./guard.ts";
import { markdownToHtml } from "./markdown.ts";
import type { Computer, Tab } from "./sdk.ts";

// ---- types every platform shares ------------------------------------------------------------------------------------

export type Post = {
  url: string; author: string | null; handle: string | null; text: string;
  quoted: { handle: string | null; text: string } | null;
  postedAt: string | null; views: number | null;
  replies: number | null; reposts: number | null; likes: number | null; bookmarks: number | null;
};
export type Reply = { handle: string; name: string; age: string; text: string; isAuthor: boolean };
export type FeedPost = { handle: string; name: string; age: string; text: string; url: string | null };
export type Shortcut = { keys: string; action: string; section?: string };
/** A post queued to go out later: the date and time exactly as the site shows them, the same as sortable "YYYY-MM-DD HH:MM", and its text. */
export type ScheduledPost = { when: string; at: string | null; text: string };

/**
 * A site's long-form editor (X Articles). Nothing here is a coordinate: the steps find a visible label with the browser's find bar
 * (Ctrl+F, Escape leaves it selected) and reach the control beside it with Tab / Shift+Tab, so they hold at any screen size.
 */
/** What the Next dialog's steps take besides the draft: the post's caption, and a dry run that stops before the final Schedule button. */
export type ArticleOpts = { caption?: string | null; dryRun?: boolean };

export type ArticleTable = {
  /** The page that lists the drafts and starts a new one. */
  url: string;
  /** An editor page's url (the draft's own). */
  draftUrl: RegExp;
  labels: {
    /** Text on the list page, just before the control that starts a new article (Tab reaches it). Omit when `url` opens the editor itself. */
    start?: string;
    /** The cover control's text (gone once a cover is set); the title field is the next Tab, the cover button the Shift+Tab. */
    cover: string;
    /** A control in the editor's header bar, and how many Tabs from it to the Publish button and to the "..." menu. */
    header: string;
    publishTabs: number;
    moreTabs: number;
    /** Text the page shows once the draft is saved. */
    saved: RegExp;
    /** A cover that opens a dialog of its own: text in it, and how many Tabs from that text to its confirm button. */
    coverConfirm?: { text: string; tabs: number };
    /** False when the title field is not in the copied page text (a textarea): the title is then not checked there. */
    titleInText?: boolean;
    /** The key from the title into the body (default Return); the page's text must then show the start of the body when `bodyInText`. */
    bodyKey?: string;
    bodyInText?: boolean;
    /** A draft that only exists once its cover is set (LinkedIn): the cover goes first, then the title is reached from this text, this many Tabs on. */
    titleAfterCover?: { text: string; tabs: number };
    /** A text in the page's top bar, above the editor: found first, so the search for `header` starts above the body (a body can hold the same word), and the page is copied from there when the editor holds focus. */
    headerReset?: string;
  };
  /**
   * Steps that differ on a site (LinkedIn): its own publish, schedule and delete. Each gets the session with our tab already on the
   * draft and focus beside `labels.header`; the generic Tab counts above apply only to a site without them.
   */
  flow?: {
    publish?(q: Session, draft: string, o?: ArticleOpts): Promise<{ published: string }>;
    schedule?(q: Session, draft: string, at: string, o?: ArticleOpts): Promise<{ scheduled: string; at: string; dryRun?: boolean; posting?: string }>;
    delete?(q: Session, draft: string): Promise<{ deleted: string }>;
  };
};

export interface QuickPlugin {
  name: string;
  /** One line for `sdk.ts plugins`. */
  description?: string;
  origin: string; // e.g. https://x.com
  home: string; // where a fresh tab starts
  /** The site's own shortcuts per verb, as a key sequence: "g h", "j", "ctrl+Return". */
  keys: { help: string; search: string; next: string; prev: string; like: string; repost: string; bookmark: string; reply: string; post: string; send: string };
  /** `go <where>` -> key sequence. `user` is special: the sequence opens a prompt that takes a handle. */
  go: Record<string, string>;
  /** Strings that tell that a page has (or has not) finished loading. */
  ready: { post: RegExp; shortcutsHelp: RegExp };
  searchUrl(query: string, latest: boolean): string;
  quotesUrl(postUrl: string): string;
  /** Pure parsers of copied page text. */
  parseShortcuts(text: string): Shortcut[];
  parsePost(text: string, url: string): Post;
  parseReplies(text: string, author: string | null): Reply[];
  parseQuotes(text: string): Reply[];
  /** Posts in a timeline / search results page; ads and page chrome dropped. */
  parseFeed(text: string): Omit<FeedPost, "url">[];
  /**
   * Optional: counts that copied text lacks (replies, reposts, likes, bookmarks). Needs a way to read the screen, which a
   * computer has no built-in for; without it those counts stay null. Never guess a count.
   */
  readMetrics?(q: Session): Promise<Partial<Pick<Post, "replies" | "reposts" | "likes" | "bookmarks">>>;
  /** Text after which nothing belongs to the thread any more. */
  endMarker: RegExp;
  /** Long-form articles, for the sites that have them. */
  articles?: ArticleTable;
  /** Posts queued for later, for the sites that have a queue (LinkedIn: the composer's clock icon). */
  scheduled?(q: Session): Promise<ScheduledPost[]>;
  /** Sites without a shortcut panel: the key paths the plugin relies on, listed without touching the computer. */
  staticShortcuts?: Shortcut[];
  /** Write verbs for sites with no shortcut keys (`keys` is then unused for them): each is the plugin's own find-bar and Tab path. */
  write?: {
    like?(q: Session): Promise<void>;
    comment?(q: Session, text: string): Promise<void>;
    post?(q: Session, text: string): Promise<void>;
  };
}

/** Declares a plugin; an identity function that gives the table its type. */
export const definePlugin = (p: QuickPlugin): QuickPlugin => p;

// ---- timeouts, logging, output --------------------------------------------------------------------------------------

export const log = (...a: unknown[]) => console.error(new Date().toISOString().slice(11, 19), ...a);
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Every call into the computer goes through this: macOS has no `timeout`, so race a timer. */
export async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`${label} timed out after ${ms} ms`)), ms); })]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export class Refused extends Error {}

/** Guard for write verbs: unless confirm is true, say what would happen and stop (the CLI exits with code 3). */
export function requireConfirm(o: Confirm | undefined, what: string) {
  if (!o?.confirm) throw new Refused(`REFUSED (dry run): would ${what}. Nothing was done; pass --confirm to do it.`);
}

/** Every write verb takes this; nothing is done unless `confirm` is true. */
export type Confirm = { confirm: boolean };
export type Flags = { json: boolean; confirm: boolean; latest: boolean; limit: number | null; out: string | null };

export function render(value: unknown, json: boolean): string {
  if (json) return JSON.stringify(value, null, 2);
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((v) => (typeof v === "object" ? Object.entries(v as object).map(([k, x]) => `${k}: ${x === null ? "-" : typeof x === "object" ? JSON.stringify(x) : x}`).join("\n") : String(v))).join("\n\n");
  return Object.entries(value as object).map(([k, x]) => `${k}: ${x === null ? "-" : typeof x === "object" ? JSON.stringify(x) : x}`).join("\n");
}

// ---- keys -----------------------------------------------------------------------------------------------------------

// sdk.press takes xdotool names; map the characters shortcuts are written with.
const CHAR_KEYS: Record<string, string> = { "/": "slash", ".": "period", "?": "shift+slash", ",": "comma", "!": "shift+1" };

// ---- the session: one computer, one tab of ours -----------------------------------------------------------------------

// Runtime state, kept under COMPUTER_HOME (not in the repo).
const STATE = config.paths.quickState;
// Every tab we opened: its id, its title when opened, and every url we opened or navigated it to. `close` trusts only these urls.
type Mine = { id: number; platform: string; title: string; urls: string[] };
type State = { tabs: Mine[] };
const loadState = async (): Promise<State> => JSON.parse(await readFile(STATE, "utf8").catch(() => '{"tabs":[]}'));
const saveState = async (s: State) => {
  await mkdir(dirname(STATE), { recursive: true });
  await writeFile(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });
};

export class Session {
  constructor(readonly pc: Computer, readonly plugin: QuickPlugin) {}

  private t<T>(p: Promise<T>, label: string, ms = 20_000) { return withTimeout(p, ms, label); }

  tabs() { return this.t(this.pc.tabs(), "tabs"); }
  wait(ms: number) { return sleep(ms); }

  // -- tabs we opened --

  /** Adds the url of the tab in front to our record, when that tab is one of ours (by id). Call after anything that may navigate. */
  async track() {
    const active = (await this.tabs()).find((t) => t.active);
    if (!active?.url) return;
    const st = await loadState();
    const mine = st.tabs.find((m) => m.id === active.id && m.platform === this.plugin.name);
    if (mine && !mine.urls.includes(active.url)) { mine.urls.push(active.url); await saveState(st); }
  }

  /** Opens a new tab on `url` and remembers it (id, title, exact urls). Waits for the tab to show up in the tab list. */
  async openTab(url: string): Promise<Tab> {
    const before = new Set((await this.tabs()).map((t) => t.id));
    await this.t(this.pc.open(url, { newTab: true }), "open");
    let tab: Tab | undefined;
    for (let i = 0; i < 20 && !tab; i++) {
      await sleep(400);
      tab = (await this.tabs()).find((t) => !before.has(t.id));
    }
    if (!tab) throw new Error("the new tab did not appear in the tab list");
    const st = await loadState();
    st.tabs.push({ id: tab.id, platform: this.plugin.name, title: tab.title, urls: [...new Set([url, tab.url].filter(Boolean))] });
    await saveState(st);
    await this.settle();
    await this.track();
    return tab;
  }

  /**
   * Brings OUR most recent tab to the front. Candidates are live tabs with a recorded id AND a recorded url; after the switch the
   * tab in front is re-read and must again be one of ours, else we stop. Returns null when we have none.
   */
  async focusOurs(): Promise<Tab | null> {
    const st = await loadState();
    const live = await this.tabs();
    const mine = [...st.tabs].reverse().find((m) => m.platform === this.plugin.name && live.some((l) => l.id === m.id && m.urls.includes(l.url)));
    if (!mine) return null;
    const tab = live.find((l) => l.id === mine.id)!;
    if (!tab.active) await this.t(this.pc.switchTab(tab.index), "switch tab");
    await sleep(200);
    const now = (await this.tabs()).find((x) => x.active);
    if (!now || now.id !== mine.id || !mine.urls.includes(now.url)) throw new Error("could not bring our tab to the front; not touching anything");
    return now;
  }

  /** Our tab, or a new one on `url` when we have none. */
  async needTab(url: string): Promise<Tab> {
    return (await this.focusOurs()) ?? (await this.openTab(url));
  }

  /**
   * Closes the tabs we opened, guarded (guard.ts): highest index first, tabs re-listed after every close, and Ctrl+W only
   * when the tab in front, re-read after switching, has a url we recorded. Anything else is skipped and reported.
   */
  async closeOurs() {
    await this.track().catch(() => {});
    const st = await loadState();
    const mine = st.tabs.filter((m) => m.platform === this.plugin.name);
    const result = await closeRecorded({
      tabs: () => this.tabs(),
      switchTo: async (i) => { await this.t(this.pc.switchTab(i), "switch tab"); await sleep(300); },
      closeActive: async () => { await this.t(this.pc.closeTab(), "close tab"); await sleep(500); },
    }, mine);
    await saveState({ tabs: st.tabs.filter((m) => m.platform !== this.plugin.name) });
    return result;
  }

  // -- page --

  /** After a load: reset zoom (OCR and layout depend on it) and put focus in the page without clicking anything. */
  async settle() {
    await sleep(2500);
    await this.t(this.pc.press("ctrl+0"), "zoom reset");
    await this.focusPage();
  }

  /** Focus the page document with the keyboard only: out of the address bar, away from any field. A click could open a post. */
  async focusPage() {
    await this.t(this.pc.press("escape"), "escape");
    await sleep(150);
    await this.t(this.pc.press("escape"), "escape");
    await sleep(150);
  }

  /** Select all and copy; returns the page text. The clipboard is cleared first so a failed copy is not stale text. */
  async copyPage(): Promise<string> {
    await this.t(this.pc.setClipboard(""), "clear clipboard");
    await this.t(this.pc.press("ctrl+a"), "select all");
    await sleep(200);
    await this.t(this.pc.press("ctrl+c"), "copy");
    await sleep(350);
    return await this.t(this.pc.getClipboard(), "read clipboard");
  }

  /** Waits (polling the copied page text) until `re` matches; returns the text. */
  async waitText(re: RegExp, timeoutMs = 25_000): Promise<string> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const text = await this.copyPage();
      if (re.test(text)) return text;
      if (Date.now() > until) throw new Error(`${re} did not show on the page`);
      await sleep(1200);
    }
  }

  /** One key or chord, as written in the site's own shortcut list: "j", "ctrl+Return", "?". */
  async key(k: string) {
    await this.t(this.pc.press(CHAR_KEYS[k] ?? k), `key ${k}`);
  }

  /** A shortcut sequence like "g h": the keys one after another, with a pause (the site waits for the second key). */
  async shortcut(seq: string) {
    const parts = seq.split(" ").filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      if (i) await sleep(150);
      await this.key(parts[i]);
    }
    await sleep(1200);
    await this.track();
  }

  /** Goes to `url` in the tab in front (ours: callers bring it forward first), and records the new url so `close` knows it. */
  async navigate(url: string) {
    await this.t(this.pc.open(url), "open");
    await this.settle();
    await this.track();
  }

  async scrollPage() {
    await this.key("pagedown");
    await sleep(1100);
  }

  /** Types text as a person would: each paragraph, then two Enters between paragraphs (xdotool drops "\n"). Never mixes text and key names in one call. */
  async typeText(text: string) {
    const paras = text.split(/\n/);
    for (let i = 0; i < paras.length; i++) {
      if (paras[i]) await this.t(this.pc.write(paras[i]), "type", 60_000);
      if (i < paras.length - 1) { await this.key("enter"); await this.key("enter"); }
    }
  }

  /**
   * Puts keyboard focus beside a text that is on the page, with no click and no coordinates: the find bar selects the text,
   * Escape closes the bar and keeps the selection, and Tab / Shift+Tab then reach the control after / before it. The text must
   * be on the page (check with `pageHas` first): a failed find leaves focus where it was.
   */
  async anchor(text: string, o: { nth?: number } = {}) {
    await this.key("ctrl+f");
    await sleep(350);
    await this.key("ctrl+a");
    await this.t(this.pc.write(text), "find");
    await sleep(350);
    // Typing selects the first match and Return moves on to the next one (it stays when there is only one). Left alone (`nth` not given) the
    // text is found with one Return, as the X steps always did; `nth` is the match wanted: 0 the first (no Return), 1 the second, and so on.
    for (let i = 0; i < (o.nth ?? 1); i++) { await this.key("Return"); await sleep(350); }
    await this.key("Escape");
    await sleep(350);
  }

  async tab(times = 1, back = false) {
    for (let i = 0; i < times; i++) { await this.key(back ? "shift+Tab" : "Tab"); await sleep(250); }
  }

  /**
   * The page text when an editor holds focus and hides the page from Ctrl+A: the find bar puts the selection on `topText` (a word in the
   * page's top bar, above the editor; its first match), Shift+Tab focuses a control there, and no Escape is pressed (it could close a dialog).
   */
  async copyAbove(topText: string): Promise<string> {
    await this.anchor(topText, { nth: 0 });
    await this.tab(1, true);
    return await this.copyPage();
  }

  /** The page text (leaves the whole page selected, so call it with focus out of an editor). */
  async pageHas(re: RegExp, timeoutMs = 0): Promise<string | null> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      await this.focusPage();
      const text = await this.copyPage();
      if (re.test(text)) return text;
      if (Date.now() >= until) return null;
      await sleep(1000);
    }
  }

  async url(): Promise<string> {
    await this.track();
    return (await this.tabs()).find((t) => t.active)?.url ?? "";
  }

}

/** The first words of a markdown body as plain text, to look for on the page. */
function markdownToText(md: string): string {
  const line = md.split("\n").map((l) => l.trim()).find((l) => l && !/^(```|---|\*\*\*|!\[)/.test(l)) ?? "";
  return line.replace(/^(#{1,6}|>|[-*+]|\d+[.)])\s+/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
}

/** "1.2K" -> 1200, "9,875" -> 9875, "" -> null. */
export function parseCount(s: string | undefined | null): number | null {
  if (!s) return null;
  const m = s.trim().replace(/,/g, "").match(/^(\d+(?:\.\d+)?)([KMB])?$/i);
  if (!m) return null;
  return Math.round(Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 } as Record<string, number>)[(m[2] ?? "").toUpperCase()] || Number(m[1]));
}

// ---- dossier --------------------------------------------------------------------------------------------------------

export function dossier(p: Post, replies: Reply[], quotes: Reply[], when = new Date()): string {
  const n = (v: number | null) => (v === null ? "not read" : String(v));
  const q = (t: string) => t.split("\n").map((l) => "> " + l).join("\n");
  const out = [
    `# Post by ${p.author ?? p.handle ?? "?"} (${p.handle ?? "?"}) on ${new URL(p.url).hostname}`,
    "",
    `Source: ${p.url}`,
    `Collected: ${when.toISOString()} (read from the page as copied; no opinions)`,
    "",
    "## Post",
    "",
    `Author: ${p.author ?? "?"} (${p.handle ?? "?"})`,
    `Posted: ${p.postedAt ?? "?"}`,
    "",
    q(p.text),
    "",
  ];
  if (p.quoted) out.push("Quoted post:", "", `${p.quoted.handle ?? "?"}:`, q(p.quoted.text), "");
  out.push("## Metrics", "", `- Views: ${n(p.views)} (as the site shows it; large numbers are rounded, e.g. 10K)`, `- Replies: ${n(p.replies)}`, `- Reposts: ${n(p.reposts)}`, `- Likes: ${n(p.likes)}`, `- Bookmarks: ${n(p.bookmarks)}`, "");
  out.push(`## Replies (${replies.length} collected, verbatim)`, "");
  for (const r of replies) out.push(`### ${r.handle}${r.isAuthor ? " (the author)" : ""} — ${r.name}, ${r.age}`, "", q(r.text), "");
  out.push(`## Quotes (${quotes.length} collected, verbatim)`, "");
  for (const r of quotes) out.push(`### ${r.handle} — ${r.name}, ${r.age}`, "", q(r.text), "");
  return out.join("\n");
}

// ---- the verbs: the same set for every plugin ---------------------------------------------------------------------------------

export type Opts = { limit?: number | null; latest?: boolean };

/** `pc.quick("x")`: the plugin's verbs as typed methods. Read verbs open (and only ever close) tabs of their own; write verbs need `{ confirm: true }`. */
export class Quick {
  constructor(readonly session: Session) {}
  get plugin() { return this.session.plugin; }

  /** Press the site's help key, copy the shortcut list and parse it. */
  async shortcuts(): Promise<Shortcut[]> {
    const q = this.session, P = this.plugin;
    if (P.staticShortcuts) return P.staticShortcuts;
    await q.needTab(P.home);
    await q.focusPage();
    await q.shortcut(P.keys.help);
    return P.parseShortcuts(await q.waitText(P.ready.shortcutsHelp));
  }

  async open(url: string) { await this.session.openTab(url); return { opened: url }; }

  /** A new tab on the search url; the parsed posts, scrolled and deduped up to `limit` (default 10). */
  async search(query: string, o: Opts = {}) {
    await this.session.openTab(this.plugin.searchUrl(query, !!o.latest));
    return readFeed(this.session, o.limit ?? null);
  }

  /** The posts of the page in front (home, explore, a profile...). */
  async feed(o: Opts = {}) { await this.front(); return readFeed(this.session, o.limit ?? null); }

  /** Shortcut sequences. `user` takes a handle in `o.handle`. With `o.limit` (not for `user`) the page's posts are returned. */
  async go(where: string, o: Opts & { handle?: string } = {}) {
    const q = this.session, P = this.plugin;
    const seq = P.go[where];
    if (!seq) throw new Error(`go <${Object.keys(P.go).join("|")}>`);
    await this.front();
    if (/^https:\/\//.test(seq)) { await q.navigate(seq); return { went: where, url: o.limit ? await q.url() : seq, ...(o.limit ? { posts: await readFeed(q, o.limit) } : {}) }; }
    await q.shortcut(seq);
    if (where === "user") {
      if (!o.handle) throw new Error("go user <handle>");
      await q.typeText(o.handle.replace(/^@/, "")); await sleep(1500); await q.key("enter"); await sleep(2000);
    }
    return o.limit && where !== "user" ? await readFeed(q, o.limit) : { went: where, url: await q.url() };
  }

  async next() { return this.step("next"); }
  async prev() { return this.step("prev"); }
  private async step(did: "next" | "prev") {
    await this.front();
    await this.session.shortcut(this.plugin.keys[did]);
    return { did, url: await this.session.url() };
  }

  async read(): Promise<Post> { await this.front(); return readPost(this.session); }
  async replies(o: Opts = {}): Promise<Reply[]> { await this.front(); return readReplies(this.session, o.limit ?? null); }
  async quotes(o: Opts = {}): Promise<Reply[]> { await this.session.needTab(this.plugin.home); return readQuotes(this.session, o.limit ?? null); }

  /** Opens the post and collects it, its replies and its quotes. The markdown is verbatim, no opinions; written to `o.out` when given. */
  async research(url: string, o: Opts & { out?: string | null } = {}) {
    const q = this.session;
    await q.openTab(url);
    const post = await readPost(q);
    const replies = await readReplies(q, o.limit ?? null);
    const quotes = await readQuotes(q, o.limit ?? null, post);
    const markdown = dossier(post, replies, quotes);
    if (o.out) { await mkdir(dirname(o.out), { recursive: true }); await Bun.write(o.out, markdown); }
    return { post, replies, quotes, markdown, file: o.out ?? null };
  }

  /** The posts queued for later, as the site shows them; `latest` is the one that goes out last. */
  async scheduled() {
    const P = this.plugin;
    if (!P.scheduled) throw new Error(`${P.name} has no scheduled posts`);
    const posts = await P.scheduled(this.session);
    const latest = posts.filter((p) => p.at).sort((a, b) => a.at!.localeCompare(b.at!)).at(-1) ?? null;
    return { count: posts.length, latest, posts };
  }

  /** Closes the tabs these actions opened, guarded (guard.ts); `{closed, skipped}`. */
  close() { return this.session.closeOurs(); }

  // -- write verbs: refused (Refused, exit code 3 on the CLI) unless `{ confirm: true }` --

  async like(o: Confirm) { return this.press("like", o); }
  async repost(o: Confirm) { return this.press("repost", o); }
  async bookmark(o: Confirm) { return this.press("bookmark", o); }
  private async press(verb: "like" | "repost" | "bookmark", o: Confirm) {
    const key = this.plugin.keys[verb];
    const own = verb === "like" ? this.plugin.write?.like : undefined;
    requireConfirm(o, own ? `${verb} the current ${this.plugin.name} post (its own path: find "Like", Tab to it, Enter)` : `press "${key}" (${verb}) on the current ${this.plugin.name} post`);
    await this.session.focusOurs();
    if (own) await own(this.session); else await this.session.shortcut(key);
    return { done: verb };
  }
  async reply(text: string, o: Confirm) { return this.write("reply", text, o); }
  async post(text: string, o: Confirm) { return this.write("post", text, o); }
  private async write(verb: "reply" | "post", text: string, o: Confirm) {
    const P = this.plugin, q = this.session;
    if (!text) throw new Error(`${verb} needs the text`);
    const own = verb === "reply" ? P.write?.comment : P.write?.post;
    requireConfirm(o, own
      ? `${verb === "reply" ? "comment on the current post" : "open the composer"} and send ${JSON.stringify(text)} (its own path: find-bar anchors and Tab, see the README)`
      : verb === "reply"
        ? `press "${P.keys.reply}" on the current post, type ${JSON.stringify(text)}, then ${P.keys.send} to send`
        : `press "${P.keys.post}", type ${JSON.stringify(text)}, then ${P.keys.send} to send`);
    await q.focusOurs();
    if (own) { await own(q, text); return { done: verb }; }
    await q.shortcut(P.keys[verb]);
    await q.typeText(text);
    await q.shortcut(P.keys.send);
    return { done: verb };
  }

  // -- articles (long-form): a draft is made without --confirm (nothing is published); publishing and deleting need it --

  private get articles() {
    const A = this.plugin.articles;
    if (!A) throw new Error(`${this.plugin.name} has no articles`);
    return A;
  }

  /** Makes a draft: new article, title, body as rich text (markdown -> HTML on the clipboard, then Ctrl+V), cover. Returns the draft's url. */
  async article(o: { title: string; markdown: string; cover?: string | null }) {
    const q = this.session, A = this.articles, L = A.labels;
    if (!o.title.trim()) throw new Error("article needs --title");
    if (!o.markdown.trim()) throw new Error("article needs a body (--body FILE.md)");
    const html = markdownToHtml(o.markdown);
    if (A.labels.titleAfterCover && !o.cover) throw new Error(`${this.plugin.name} makes the draft from its cover: give --cover IMAGE`);
    if (o.cover && !(await Bun.file(o.cover.replace(/^~(?=\/)/, process.env.HOME ?? "~")).exists())) throw new Error(`No cover at ${o.cover}`);

    await q.openTab(A.url);
    let draft: string | null = null;
    if (L.start) {
      if (!(await q.pageHas(new RegExp(L.start, "i"), 20_000))) throw new Error(`"${L.start}" is not on ${A.url}: the page did not load, or this account cannot write Articles`);
      await q.anchor(L.start);
      await q.tab(1);
      await q.key("Return");
      draft = await this.waitDraftUrl();
    }
    if (L.start) {
      if (!(await q.pageHas(new RegExp(L.cover), 20_000))) throw new Error(`the editor did not open (no "${L.cover}")`);
    } else {
      // An editor that opens with focus in its title (LinkedIn) hides the page from Ctrl+A: copy from the top bar instead.
      if (!L.headerReset) throw new Error("an editor without a list page needs labels.headerReset");
      let there = false;
      for (let i = 0; i < 20 && !there; i++) {
        await sleep(1500);
        there = (await q.copyAbove(L.headerReset)).includes(L.cover);
        if (!there && i === 9) { await q.key("F5"); await sleep(3000); } // LinkedIn sometimes stays on its splash screen: one reload
      }
      if (!there) throw new Error(`the editor did not open (no "${L.cover}")`);
    }

    const fill = async () => {
      await q.pc.write(o.title);
      await q.key(L.bodyKey ?? "Return"); // into the body
      await sleep(400);
      await q.pc.setClipboardHtml(html);
      await q.key("ctrl+v");
      await sleep(1500);
    };
    if (L.titleAfterCover && o.cover) {
      // The first save (which makes the draft) re-renders the editor and drops focus, so the cover, which makes it, goes first.
      await q.anchor(L.cover);
      await this.setCover(o.cover);
      if (L.headerReset) await q.anchor(L.headerReset, { nth: 0 }); // above the editor, so the next search starts there
      await q.anchor(L.titleAfterCover.text, { nth: 0 });
      await q.tab(L.titleAfterCover.tabs); // the title field
      await fill();
      await q.anchor(L.titleAfterCover.text, { nth: 0 }); // out of the editor (Ctrl+A would copy only the body)
    } else {
      await q.anchor(L.cover);
      await q.tab(1); // the title field
      await fill();
      await q.anchor(L.cover); // out of the editor (Ctrl+A would copy only the body)
      if (o.cover) await this.setCover(o.cover);
    }

    // Saved: the status line says so in the copied text.
    let text = "";
    for (let i = 0; i < 25; i++) {
      text = L.headerReset ? await q.copyAbove(L.headerReset) : (await q.pageHas(/\S/)) ?? "";
      if (L.saved.test(text)) break;
      if (i === 24) throw new Error("the draft did not report as saved");
      await sleep(1000);
    }
    if (L.titleInText !== false && !text.includes(o.title.trim().split("\n")[0])) throw new Error("the title is not on the page");
    if (L.bodyInText) {
      const start = markdownToText(o.markdown).slice(0, 30);
      if (!text.replace(/\s+/g, " ").includes(start)) throw new Error(`the body did not arrive (the page does not show "${start}")`);
    }
    draft ??= await this.waitDraftUrl();
    const words = Number(text.match(/(\d[\d,]*) words?/)?.[1].replace(/,/g, "")) || o.markdown.split(/\s+/).filter(Boolean).length;
    return { draft, title: o.title, words, cover: !!o.cover };
  }

  private async setCover(path: string) {
    const q = this.session, L = this.articles.labels;
    const inside = await q.pc.upload(path);
    await q.tab(1, true); // focus is beside the cover text: the cover button is the control before it
    await q.key("Return");
    await sleep(2000); // the file dialog
    await q.key("ctrl+l");
    await q.pc.write(inside);
    await q.key("Return");
    if (L.coverConfirm) {
      // The cover's own dialog: no Escape here (it would close it), so the page is copied without leaving the editor's focus.
      const C = L.coverConfirm;
      let seen = false;
      for (let i = 0; i < 30 && !seen; i++) { await sleep(1000); seen = (await q.copyPage()).includes(C.text); }
      if (!seen) throw new Error(`the cover dialog ("${C.text}") did not open`);
      await q.anchor(C.text, { nth: 0 });
      await q.tab(C.tabs);
      await q.key("Return");
    }
    // Set when the "add" text is gone.
    for (let i = 0; i < 30; i++) {
      await sleep(1000);
      if (!(await q.pageHas(new RegExp(L.cover)))) return;
    }
    throw new Error("the cover did not upload");
  }

  private async waitDraftUrl(): Promise<string> {
    for (let i = 0; i < 30; i++) {
      const u = await this.session.url();
      if (this.articles.draftUrl.test(u)) return u;
      await sleep(500);
    }
    throw new Error("no draft was created (the editor url never showed): this account may not have Articles");
  }

  /** Opens a draft in a tab of ours and puts focus beside the editor's header control. */
  private async openDraft(url: string) {
    const q = this.session, A = this.articles;
    if (!A.draftUrl.test(url)) throw new Error(`not a draft url: ${url}`);
    await q.openTab(url);
    if (A.flow) {
      // The editor may hold focus in its body (hiding the page from Ctrl+A) and says "Draft" until it has saved something: copy from the top bar.
      if (!A.labels.headerReset) throw new Error("a site with its own article steps needs labels.headerReset");
      const inText = new RegExp(`\\b${A.labels.header}\\b`);
      let there = false;
      for (let i = 0; i < 25 && !there; i++) {
        await sleep(1000);
        there = inText.test(await q.copyAbove(A.labels.headerReset));
        if (!there && i === 12) { await q.key("F5"); await sleep(3000); } // LinkedIn sometimes stays on its splash screen: one reload
      }
      if (!there) throw new Error(`the draft did not open (no "${A.labels.header}")`);
      await sleep(1500); // the editor's own parts load after its frame
    } else
    // The header buttons' labels are not in the copied page text (the find bar still finds them), so the status line says it loaded.
    if (!(await q.pageHas(A.labels.saved, 25_000))) throw new Error("the draft did not open (no saved status)");
    // A body can hold the header's word too ("Manage" / "management"), and a search goes on from where the caret is: first move it above the editor.
    if (A.labels.headerReset) await q.anchor(A.labels.headerReset, { nth: 0 });
    await q.anchor(A.labels.header, { nth: A.flow ? 0 : undefined });
  }

  /** Publishes a draft: PUBLIC. Needs confirm. */
  async articlePublish(url: string, o: Confirm & { caption?: string | null }) {
    const q = this.session, A = this.articles;
    requireConfirm(o, `open the draft ${url} and press Publish (it goes public on ${this.plugin.name})`);
    await this.openDraft(url);
    if (A.flow?.publish) return A.flow.publish(q, url, { caption: o.caption });
    await q.tab(A.labels.publishTabs);
    await q.key("Return");
    await sleep(2500);
    // A confirmation dialog opens with Cancel in focus: Tab to the other button. (Not seen live: publishing was never run.)
    if (A.draftUrl.test(await q.url())) { await q.tab(1); await q.key("Return"); }
    for (let i = 0; i < 40; i++) {
      const u = await q.url();
      if (!A.draftUrl.test(u)) return { published: u };
      await sleep(1000);
    }
    throw new Error("could not confirm the article was published: look at the computer's screen");
  }

  /** Schedules a draft for `at` ("YYYY-MM-DD HH:MM", the time the site's own clock uses: UTC on the computer). Needs confirm. */
  async articleSchedule(url: string, at: string, o: Confirm & ArticleOpts) {
    const q = this.session, A = this.articles;
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at)) throw new Error('--at "YYYY-MM-DD HH:MM"');
    // A dry run goes through every step and stops before the final button: it publishes and schedules nothing, so it needs no --confirm.
    if (!o.dryRun) requireConfirm(o, `open the draft ${url} and schedule it for ${at} (it goes public then on ${this.plugin.name})`);
    if (!A.flow?.schedule) throw new Error(`${this.plugin.name} cannot schedule articles`);
    await this.openDraft(url);
    return A.flow.schedule(q, url, at, { caption: o.caption, dryRun: o.dryRun });
  }

  /** Deletes a draft (cannot be undone). Needs confirm. */
  async articleDelete(url: string, o: Confirm) {
    const q = this.session, A = this.articles;
    requireConfirm(o, `open the draft ${url} and delete it (cannot be undone)`);
    await this.openDraft(url);
    if (A.flow?.delete) return A.flow.delete(q, url);
    await q.tab(A.labels.moreTabs);
    await q.key("Return"); // the "..." menu: Delete in focus
    await sleep(700);
    await q.key("Return"); // the dialog opens with Cancel in focus
    await sleep(700);
    await q.tab(1);
    await q.key("Return");
    for (let i = 0; i < 20; i++) {
      if (!A.draftUrl.test(await q.url())) return { deleted: url };
      await sleep(500);
    }
    throw new Error("the draft is still open after delete: look at the computer's screen");
  }

  /** Our tab, or a new one on the plugin's home; focus in the page. */
  private async front() { await this.session.needTab(this.plugin.home); await this.session.focusPage(); }
}

// ---- the command line -----------------------------------------------------------------------------------------------

export const VERBS = `verbs (same on every plugin):
  read-only:  shortcuts | open <url> | search "<query>" [--latest] [--limit N] | go <where> [--limit N] | next | prev
              feed [--limit N] | read | replies [--limit N] | quotes | research <url> [--out file.md] | close
              scheduled   (sites with a queue: the scheduled posts with date and time, and the last one)
  write (refused without --confirm): like | repost | bookmark | reply "<text>" | post "<text>"
  articles:   article --title "<title>" --body FILE.md [--cover IMAGE]   (makes a DRAFT, prints its url; nothing is published)
              article-schedule <draft url> --at "YYYY-MM-DD HH:MM" [--caption TEXT | --caption-file FILE] --confirm
              article-schedule ... --dry-run   (every step up to the final button, which is not pressed; needs no --confirm)
              article-publish <draft url> [--caption TEXT | --caption-file FILE] --confirm
              article-delete <draft url> --confirm   (all refused without --confirm)
  flags: --json  --confirm  --latest  --limit N  --out FILE  --title T  --body FILE  --cover FILE  --at "YYYY-MM-DD HH:MM"`;

/** The human text for `scheduled`: every post with its date and time, the last one stated plainly. */
function scheduledText(r: { count: number; latest: ScheduledPost | null; posts: ScheduledPost[] }): string {
  const first = (t: string, n: number) => t.split("\n")[0].slice(0, n);
  const lines = r.posts.map((p) => p.when + "  " + first(p.text, 70));
  const last = r.latest ? "LAST SCHEDULED: " + r.latest.when + " (" + r.latest.at + ", as the site shows it)\n" + first(r.latest.text, 100) : "no scheduled posts";
  return [r.count + " scheduled", ...lines, "", last].join("\n");
}

/** `computer plugins`: each plugin, what it says it is, and its go targets. */
export function describePlugins(all: Record<string, QuickPlugin>): string {
  return [`quick-action plugins (computer <plugin> <verb> ...):`, "",
    ...Object.values(all).map((p) => `  ${p.name}  ${p.description ?? p.origin}\n      go: ${Object.keys(p.go).join(" | ")}`), "", VERBS].join("\n");
}

/** The caption from --caption TEXT or --caption-file FILE (one of them, or neither). */
export function pickCaption(caption: string | null, fileText: string | null): string | null {
  if (caption !== null && fileText !== null) throw new Error("give --caption or --caption-file, not both");
  const text = (caption ?? fileText)?.replace(/\s+$/, "") ?? null;
  if (text !== null && !text.trim()) throw new Error("the caption is empty");
  return text;
}
const captionText = async (caption: string | null, file: string | null) =>
  pickCaption(caption, file === null ? null : await Bun.file(file.replace(/^~(?=\/)/, process.env.HOME ?? "~")).text());

/** Thrown by the CLI runner when a write verb was refused (a dry run); the command line exits with this code. */
export const REFUSED_EXIT_CODE = 3;

const WRITE_VERBS = ["like", "repost", "bookmark", "reply", "comment", "post", "article-publish", "article-delete", "article-schedule"];

/**
 * `args` = what follows the plugin name on the command line. `connect` supplies the running computer. Prints the result;
 * errors propagate (a `Refused` means a dry run: nothing was done).
 */
export async function runQuickCli(P: QuickPlugin, args: string[], connect: () => Promise<Computer>) {
  args = [...args];
  const take = (name: string) => { const i = args.indexOf(name); if (i < 0) return null; return args.splice(i, 2)[1] ?? null; };
  const flag = (name: string) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
  const limit = take("--limit"), out = take("--out"), title = take("--title"), body = take("--body"), cover = take("--cover"), at = take("--at");
  const caption = take("--caption"), captionFile = take("--caption-file"), dryRunFlag = flag("--dry-run");
  const flags: Flags = { json: flag("--json"), confirm: flag("--confirm"), latest: flag("--latest"), limit: limit ? Number(limit) : null, out };
  if (flags.limit !== null && !Number.isFinite(flags.limit)) throw new Error("--limit takes a number");
  const [verb, ...rest] = args;
  const show = (v: unknown) => console.log(render(v, flags.json));
  const o = { limit: flags.limit, latest: flags.latest };
  const c = { confirm: flags.confirm };

  if (!verb || verb === "help") { console.log(`${P.name} quick actions\n\n${VERBS}\n\ngo: ${Object.keys(P.go).join(" | ")}`); return; }
  const need = (what: string) => { if (!rest[0]) throw new Error(what); return rest[0]; };
  // A dry run must not touch the computer, so the write verbs are checked before connecting: they refuse before any call.
  const dryRun = WRITE_VERBS.includes(verb) && !flags.confirm && !(dryRunFlag && verb === "article-schedule");
  const quick = new Quick(new Session(dryRun ? (null as unknown as Computer) : await withTimeout(connect(), 15_000, "connect"), P));
  switch (verb) {
    case "shortcuts": show(await quick.shortcuts()); break;
    case "open": show(await quick.open(need("open <url>"))); break;
    case "search": { if (!rest.length) throw new Error('search "<query>"'); show(await quick.search(rest.join(" "), o)); break; }
    case "go": show(await quick.go(rest[0] ?? "", { ...o, handle: rest[1] })); break;
    case "next": show(await quick.next()); break;
    case "prev": show(await quick.prev()); break;
    case "feed": show(await quick.feed(o)); break;
    case "read": show(await quick.read()); break;
    case "replies": show(await quick.replies(o)); break;
    case "quotes": show(await quick.quotes(o)); break;
    case "research": {
      const r = await quick.research(need("research <url> [--out file.md]"), { ...o, out: flags.out });
      show(flags.json ? { post: r.post, replies: r.replies, quotes: r.quotes, file: r.file } : (r.file ? `wrote ${r.file}` : r.markdown));
      break;
    }
    case "scheduled": { const r = await quick.scheduled(); show(flags.json ? r : scheduledText(r)); break; }
    case "close": show(await quick.close()); break;
    case "like": case "repost": case "bookmark": show(await quick[verb](c)); break;
    case "reply": case "comment": case "post": show(await quick[verb === "comment" ? "reply" : verb](rest.join(" "), c)); break;
    case "article": {
      if (!title || !body) throw new Error('article --title "<title>" --body FILE.md [--cover IMAGE]');
      const markdown = await Bun.file(body.replace(/^~(?=\/)/, process.env.HOME ?? "~")).text();
      show(await quick.article({ title, markdown, cover }));
      break;
    }
    case "article-schedule": {
      const text = await captionText(caption, captionFile);
      show(await quick.articleSchedule(need('article-schedule <draft url> --at "YYYY-MM-DD HH:MM" --confirm'), at ?? "", { ...c, caption: text, dryRun: dryRunFlag }));
      break;
    }
    case "article-publish": show(await quick.articlePublish(need("article-publish <draft url> --confirm"), { ...c, caption: await captionText(caption, captionFile) })); break;
    case "article-delete": show(await quick.articleDelete(need("article-delete <draft url> --confirm"), c)); break;
    default: throw new Error(`unknown verb: ${verb}\n\n${VERBS}`);
  }
}

// ---- verbs built from the parsers ----------------------------------------------------------------------------------------

export async function readPost(q: Session): Promise<Post> {
  const P = q.plugin;
  const text = await q.waitText(P.ready.post);
  const url = await q.url();
  const post = P.parsePost(text, url);
  if (P.readMetrics) Object.assign(post, await P.readMetrics(q).catch((e) => { log("metrics:", e.message); return {}; }));
  return post;
}

/** Scrolls with the keyboard, copying the page each time, until the end marker (or no new replies); dedupes. */
export async function readReplies(q: Session, limit: number | null): Promise<Reply[]> {
  const P = q.plugin;
  await q.key("home");
  await q.wait(600);
  let text = await q.waitText(P.ready.post);
  const main = P.parsePost(text, "");
  const author = main.handle;
  const quotedText = main.quoted?.text.replace(/\s+/g, " ").slice(0, 40);
  const seen = new Map<string, Reply>();
  let stale = 0;
  for (let i = 0; i < 40; i++) {
    const before = seen.size;
    for (const r of P.parseReplies(text, author)) {
      if (quotedText && r.text.replace(/\s+/g, " ").includes(quotedText)) continue; // the post's own quoted post
      seen.set(`${r.handle}|${r.text}`, r);
    }
    if (limit && seen.size >= limit) break;
    if (P.endMarker.test(text)) break;
    stale = seen.size === before ? stale + 1 : 0;
    if (stale >= 3) break;
    await q.scrollPage();
    text = await q.copyPage();
  }
  const all = [...seen.values()];
  return limit ? all.slice(0, limit) : all;
}

/** The quotes of the post in front. Every quote card embeds the original post; those embeds are dropped (matched against the original's text). */
export async function readQuotes(q: Session, limit: number | null, original?: Post): Promise<Reply[]> {
  const P = q.plugin;
  const post = (await q.url()).replace(/\/(quotes|analytics|photo\/\d+)\/?$/, "");
  if (!original) {
    if (post !== (await q.url())) await q.openTab(post);
    original = P.parsePost(await q.waitText(P.ready.post), post);
  }
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  const embeds = [original.text, original.quoted?.text ?? ""].map((t) => squash(t).slice(0, 40)).filter((t) => t.length > 8);
  await q.openTab(P.quotesUrl(post));
  const seen = new Map<string, Reply>();
  let text = await q.waitText(/\S/, 20_000), stale = 0;
  for (let i = 0; i < 20; i++) {
    const before = seen.size;
    for (const r of P.parseQuotes(text)) if (!embeds.some((e) => squash(r.text).includes(e))) seen.set(`${r.handle}|${r.text}`, r);
    if (limit && seen.size >= limit) break;
    stale = seen.size === before ? stale + 1 : 0;
    if (stale >= 2) break;
    await q.scrollPage();
    text = await q.copyPage();
  }
  return [...seen.values()];
}

/** Posts on a timeline or search page: copy, parse, scroll with the keyboard, dedupe, until `limit` (default 10) or nothing new. */
export async function readFeed(q: Session, limit: number | null): Promise<FeedPost[]> {
  const want = limit ?? 10;
  const seen = new Map<string, FeedPost>();
  await q.waitText(/\S/, 20_000);
  await q.wait(1500);
  let stale = 0;
  for (let i = 0; i < 30; i++) {
    const before = seen.size;
    for (const p of q.plugin.parseFeed(await q.copyPage())) {
      const key = `${p.handle}|${p.text}`;
      if (!seen.has(key)) seen.set(key, { ...p, url: null });
    }
    if (seen.size >= want) break;
    stale = seen.size === before ? stale + 1 : 0;
    if (stale >= 3) break;
    await q.scrollPage();
  }
  return [...seen.values()].slice(0, want);
}
