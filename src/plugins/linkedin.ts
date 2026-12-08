// The LinkedIn (linkedin.com) quick-action plugin. LinkedIn has no keyboard-shortcut panel, so nothing here is a hotkey: every step
// finds a visible label with the browser's find bar (Ctrl+F, the text, Escape keeps it selected) and reaches the control with Tab /
// Shift+Tab, as the article steps of the X plugin do. All the LinkedIn-specific parts (urls, labels, the page-text parsers, the
// scheduled-posts reader, the article steps that differ from the generic ones) are in the `LINKEDIN` table at the end; the verbs,
// flags, output and the write guard are in ../quick.ts.
//
//     computer linkedin <verb> [args] [--json]
//     computer linkedin help
//
// The computer's clock is UTC and the browser shows LinkedIn in it: every date and time below is UTC.

import { definePlugin, type FeedPost, type Post, type Reply, type ScheduledPost, type Session, type Shortcut, sleep } from "../quick.ts";

// ---- parsing the text that Ctrl+A, Ctrl+C copies from a LinkedIn page ---------------------------------------------------------

const prepare = (text: string) => text.split("\n").map((l) => l.replace(/[​‌‍]/g, "").trim());
const tidy = (ls: string[]) => ls.join("\n").replace(/^\n+|\n+$/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");

// "16h •", "9m • ", "1w • Edited •", "3mo", "1yr": the age line under the author.
const AGE = /^(\d+(?:s|m|h|d|w|mo|yr))(?:\s*•.*)?$/;
// "Sam Reactor likes this": the line under a "View <name>'s profile" of someone who only reacted.
const REACTED = /\b(?:likes|loves|celebrates|supports|finds this insightful|finds this funny|commented on|reposted|replied to) this$|\bcommented on this$|\breposted this$/;
const PROFILE = /^View (?:company: )?(.+?)(?:’s|'s)? profile(?:,.*)?$|^View company: (.+)$/;
const NOISE = /^(Follow|Following|\+ Follow|Connect|Visible to anyone|Promoted|… ?more|…more|see more|Like|Comment|Repost|Send|Edited)$/i;

type Block = { name: string; age: string | null; text: string };

/** One "Feed post" chunk: the author (skipping a reactor's "likes this" line), the age, the text, the trailing counts dropped. */
function parseBlock(lines: string[]): Block | null {
  let at = -1, name = "";
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(PROFILE);
    if (!m) continue;
    const next = lines.slice(i + 1).find(Boolean) ?? "";
    if (REACTED.test(next)) continue;
    name = next.trim() || (m[1] ?? m[2]);
    at = i;
    break;
  }
  if (at < 0) return null;
  let ageAt = -1;
  for (let i = at + 1; i < Math.min(lines.length, at + 14); i++) if (AGE.test(lines[i])) { ageAt = i; break; }
  const from = ageAt >= 0 ? ageAt + 1 : at + 2;
  // Right under the age: the Follow button and the like. "… more" (a truncated post) is dropped wherever it is.
  const end = lines.findIndex((l, i) => i >= from && /^(LinkedIn Puzzle Games|Add to your feed|LinkedIn Corporation)/.test(l));
  let body = lines.slice(from, end >= 0 ? end : undefined).filter((l, i) => !(NOISE.test(l) && i < 4) && !/^… ?more$/.test(l));
  // The counts under a post are bare numbers (and "N comments", "N reposts"): cut them off the end.
  while (body.length && (!body[body.length - 1] || /^[\d.,]+[KM]?$/.test(body[body.length - 1]) || /^\d[\d.,]* (?:comments?|reposts?|reactions?|likes?)$/.test(body[body.length - 1]))) body = body.slice(0, -1);
  return { name, age: ageAt >= 0 ? lines[ageAt].match(AGE)![1] : null, text: tidy(body) };
}

/** Every "Feed post"-led chunk on a page of posts (home, a profile's activity, search results). */
function blocks(text: string): Block[] {
  const lines = prepare(text);
  const starts = lines.flatMap((l, i) => (l === "Feed post" ? [i] : []));
  return starts.map((s, n) => parseBlock(lines.slice(s + 1, starts[n + 1] ?? lines.length))).filter((b): b is Block => !!b && !!b.text);
}

function parseFeed(text: string): Omit<FeedPost, "url">[] {
  return blocks(text).filter((b) => b.age).map((b) => ({ handle: b.name, name: b.name, age: b.age!, text: b.text }));
}

/** A post's own page (linkedin.com/feed/update/...): the first block is the post. */
function parsePost(text: string, url: string): Post {
  const lines = prepare(text);
  const first = lines.indexOf("Feed post");
  const b = parseBlock(first >= 0 ? lines.slice(first + 1) : lines);
  return {
    url, author: b?.name ?? null, handle: b?.name ?? null, text: b?.text ?? "", quoted: null,
    postedAt: b?.age ?? null, views: null, replies: null, reposts: null, likes: null, bookmarks: null,
  };
}

/** Comments under a post: each starts with a "View <name>'s profile" line and has an age line (e.g. "2d"). */
function parseReplies(text: string, author: string | null): Reply[] {
  const lines = prepare(text);
  const out: Reply[] = [];
  const heads = lines.flatMap((l, i) => (PROFILE.test(l) ? [i] : []));
  const start = Math.max(0, lines.findIndex((l) => /^(Most relevant|Most recent|Add a comment)/.test(l)));
  for (let n = 0; n < heads.length; n++) {
    if (heads[n] < start) continue;
    const seg = lines.slice(heads[n], heads[n + 1] ?? lines.length);
    const name = seg.slice(1).find(Boolean);
    const age = seg.find((l) => AGE.test(l))?.match(AGE)?.[1];
    if (!name || !age) continue;
    const body = seg.slice(seg.findIndex((l) => AGE.test(l)) + 1).filter((l) => !/^(Like|Reply|Report|•|\d+ (?:reactions?|replies|reply))$/i.test(l) && !NOISE.test(l));
    out.push({ handle: name, name, age, text: tidy(body), isAuthor: name === author });
  }
  return out.filter((r) => r.text);
}

// "Posting Thu, Dec 17, 2026 at 9:00 AM" then "Feed post" and the post's text, as the scheduled list's modal copies.
const POSTING = /^Posting (\w{3}, \w{3} \d{1,2}, \d{4}) at (\d{1,2}):(\d{2}) (AM|PM)$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function parseScheduled(text: string): ScheduledPost[] {
  const lines = prepare(text);
  const heads = lines.flatMap((l, i) => (POSTING.test(l) ? [i] : []));
  return heads.map((h, n) => {
    const [, date, hh, mm, ap] = lines[h].match(POSTING)!;
    const [, mon, day, year] = date.match(/^\w{3}, (\w{3}) (\d{1,2}), (\d{4})$/)!;
    const hour = (Number(hh) % 12) + (ap === "PM" ? 12 : 0);
    const month = MONTHS.indexOf(mon) + 1;
    const at = month ? `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")} ${String(hour).padStart(2, "0")}:${mm}` : null;
    const body = lines.slice(h + 1, heads[n + 1] ?? lines.length).filter((l) => l !== "Feed post");
    return { when: lines[h].replace(/^Posting /, ""), at, text: tidy(body).replace(/\n*\d+ notifications?\s*$/, "") };
  });
}

// ---- the scheduled-posts reader: composer -> clock icon -> "Scheduled (N)" ------------------------------------------------------

/** Copies the page without Escape: Escape would close the dialog we are in. */
const peek = (q: Session) => q.copyPage();

async function waitPeek(q: Session, re: RegExp, what: string, ms = 25_000): Promise<string> {
  const until = Date.now() + ms;
  for (;;) {
    const text = await peek(q);
    if (re.test(text)) return text;
    if (Date.now() > until) throw new Error(`${what} did not show`);
    await sleep(1000);
  }
}

/** Opens the composer from the feed (Start a post), then the clock icon: the dialog with "Schedule post" and "Scheduled (N)". */
async function openScheduledDialog(q: Session) {
  await q.openTab("https://www.linkedin.com/feed/");
  if (!(await q.pageHas(/Start a post/, 25_000))) throw new Error('"Start a post" is not on the feed: not signed in, or the page did not load');
  // The feed is not always ready for the first Enter (or sits on LinkedIn's splash screen): try three times, reloading before the last.
  let open = false;
  for (let attempt = 0; attempt < 3 && !open; attempt++) {
    if (attempt === 2) { await q.key("F5"); await sleep(6000); await q.focusPage(); }
    await q.anchor("Start a post");
    await q.tab(1, true); // the button holding the text
    await q.key("Return");
    // The composer is a route of its own; its text cannot be copied (focus is in its editor, Ctrl+A would take only that).
    for (let i = 0; i < 12 && !open; i++) { await sleep(500); open = /\/sharing\/compose/.test(await q.url()); }
  }
  if (!open) throw new Error("the composer did not open");
  await sleep(1500);
  await q.anchor("/120"); // the character counter; the emoji, photo, rich-text and + buttons follow it, then the clock
  await q.tab(5);
  await q.key("Return");
  return await waitPeek(q, /Scheduled \(\d+\)/, 'the "Scheduled (N)" dialog');
}

async function scheduled(q: Session): Promise<ScheduledPost[]> {
  const first = await openScheduledDialog(q);
  const count = Number(first.match(/Scheduled \((\d+)\)/)![1]);
  try {
    await q.anchor("Scheduled (");
    await q.tab(1, true); // the text is only part of the label, so Shift+Tab is the tab before it, "Schedule post"...
    await q.tab(1); // ...and Tab is "Scheduled (N)"
    await q.key("Return");
    let text = await waitPeek(q, /Posting \w{3}, /, "the scheduled list", 15_000).catch(() => "");
    // A long list may load as it scrolls: page down until every one of the N is there.
    for (let i = 0; i < 12 && parseScheduled(text).length < count; i++) { await q.key("pagedown"); await sleep(900); text = await peek(q); }
    return parseScheduled(text);
  } finally {
    // Back out: the dialog returns to the composer, then closes it (nothing was typed, so there is nothing to discard).
    await q.key("Escape"); await sleep(600);
    await q.key("Escape"); await sleep(600);
  }
}

// ---- article steps that differ from the generic ones --------------------------------------------------------------------------

/** The draft's id from its url. */
const draftId = (url: string) => url.match(/\/article\/edit\/(\d+)/)![1];

/**
 * Opens the "Next" dialog (the post that announces the article to your network and subscribers): focus is beside the header's Manage.
 * It loads slowly and its field holds focus (hiding the page from Ctrl+A), so one Tab moves to the emoji button and the page is copied.
 */
async function openNextDialog(q: Session) {
  await q.tab(1); // Manage, then Tab: Next
  await q.key("Return");
  for (let i = 0; i < 25; i++) {
    await sleep(1500);
    await q.tab(1); // the field -> the emoji button (the footer's clock and the Publish button follow)
    if (/Subscribers/.test(await peek(q))) return;
    await q.tab(1, true);
  }
  throw new Error("the Next dialog did not open");
}

/** Publishes: PUBLIC, to your network and the newsletter's subscribers. In the dialog (focus on the emoji button): the clock, then Publish. */
async function publish(q: Session, _draft: string) {
  await openNextDialog(q);
  await q.tab(2); // emoji -> clock -> Publish
  await q.key("Return");
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    const u = await q.url();
    if (!/\/article\/edit\//.test(u)) return { published: u };
  }
  throw new Error("could not confirm the article was published: look at the computer's screen");
}

/**
 * Schedules: the dialog's clock opens "Schedule" with a Date and a Time field like the composer's. NOT RUN LIVE when this was written
 * (the dialog was opened and the clock left alone): the steps below follow the composer's schedule dialog, verified by the text it
 * shows ("Posting at ..."), and stop with an error rather than press the final button unless that text matches the requested time.
 */
async function schedule(q: Session, draft: string, at: string) {
  const [date, time] = at.split(" ");
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const dateText = `${mo}/${d}/${y}`;
  const timeText = `${h % 12 || 12}:${String(mi).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  await openNextDialog(q);
  await q.tab(1); // emoji -> the clock
  await q.key("Return");
  await waitPeek(q, /Date\*/, "the schedule dialog");
  await q.anchor("Date*", { nth: 0 });
  await q.tab(1); await q.key("ctrl+a"); await q.pc.write(dateText);
  await q.tab(1); await q.key("ctrl+a"); await q.pc.write(timeText);
  await sleep(800);
  const shown = await peek(q);
  const want = new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  if (!shown.includes(`Posting at ${want}, ${timeText}`)) throw new Error(`the schedule dialog does not say "Posting at ${want}, ${timeText}": look at the computer's screen`);
  await q.anchor("Confirm", { nth: 0 });
  await q.tab(1, true);
  await q.key("Return");
  await sleep(2000);
  return { scheduled: draft, at: `${at} UTC` };
}

/** From a draft's editor (focus beside "Manage"): Manage -> Drafts. Items: Preview, Duplicate as draft, Settings, Drafts. */
async function openDraftsList(q: Session) {
  await q.tab(1, true); // the Manage button itself
  await q.key("Return");
  await sleep(800);
  await q.tab(4);
  await q.key("Return");
  for (let i = 0; i < 20 && !/\/article\/manage\/drafts/.test(await q.url()); i++) await sleep(500);
  if (!/\/article\/manage\/drafts/.test(await q.url())) throw new Error("the drafts list did not open");
  await sleep(2500);
}

/** In the drafts list: the "..." menu of row `row` (0 is the newest). Each row starts with "Last modified on <date>", then its "..." button. */
async function openRowMenu(q: Session, row: number) {
  await q.anchor("Last modified on", { nth: row });
  await q.tab(1);
  await q.key("Return");
  await sleep(700);
}

/**
 * Deletes a draft from Manage -> Drafts. The list shows the newest first and gives a row no address we can read without reading the
 * screen, so each row is tried through its menu's "Edit" (which opens the draft: the tab's url then says whose it is) until it is this
 * draft; only then the same row's menu is used for Delete. Menu: Delete, Edit, Duplicate as draft; the confirmation opens on "Not now"
 * (Tab: Delete). A draft we just made is the first row, so only that one is opened.
 */
async function deleteDraft(q: Session, draft: string) {
  const id = draftId(draft);
  const top = async () => { await q.anchor("Advertise", { nth: 0 }); await q.anchor("Manage", { nth: 0 }); }; // beside the header again
  let row = -1;
  for (let r = 0; r < 25 && row < 0; r++) {
    await openDraftsList(q);
    await openRowMenu(q, r);
    await q.tab(2); // Delete, Edit
    await q.key("Return");
    let u = "";
    for (let i = 0; i < 16 && !/\/article\/edit\/\d+/.test(u); i++) { await sleep(500); u = await q.url(); }
    if (!/\/article\/edit\/\d+/.test(u)) throw new Error(`could not open row ${r} of the drafts list: look at the computer's screen`);
    if (u.includes(id)) row = r; // (a draft that is not ours is only opened, nothing typed; the loop goes back to the list for the next row)
    await sleep(4000); // the editor's header loads
    await top();
  }
  if (row < 0) throw new Error(`draft ${id} is not in the drafts list (already deleted?)`);
  await openDraftsList(q);
  await openRowMenu(q, row);
  await q.tab(1); // Delete
  await q.key("Return");
  await sleep(700);
  await q.tab(1); // the confirmation opens on "Not now": Tab is Delete
  await q.key("Return");
  for (let i = 0; i < 15; i++) {
    await sleep(700);
    if (/draft was deleted/i.test(await peek(q))) return { deleted: draft };
  }
  throw new Error("could not confirm the draft was deleted: look at the computer's screen");
}

// ---- the table ------------------------------------------------------------------------------------------------------------

const staticShortcuts: Shortcut[] = [
  { section: "LinkedIn has no shortcut panel; these are the key paths this plugin relies on", keys: "Ctrl+F, text, Escape, Shift+Tab", action: "focus the button that holds a visible label (Start a post, Manage, Upload from computer)" },
  { keys: "Ctrl+F, text, Escape, Tab", action: "focus the control after the label (the title field after the cover button)" },
  { keys: "Ctrl+Return", action: "send the composer or a comment (post / comment verbs; not tested live)" },
  { keys: "Escape", action: "close the composer or a dialog" },
];

export const LINKEDIN = definePlugin({
  name: "linkedin",
  description: "LinkedIn (linkedin.com): read the feed and search, list scheduled posts, make article drafts (find bar and Tab, no hotkeys)",
  origin: "https://www.linkedin.com",
  home: "https://www.linkedin.com/feed/",
  keys: { help: "?", search: "/", next: "j", prev: "k", like: "l", repost: "t", bookmark: "b", reply: "r", post: "n", send: "ctrl+Return" },
  go: {
    home: "https://www.linkedin.com/feed/", network: "https://www.linkedin.com/mynetwork/", jobs: "https://www.linkedin.com/jobs/",
    messaging: "https://www.linkedin.com/messaging/", notifications: "https://www.linkedin.com/notifications/",
    profile: "https://www.linkedin.com/in/me/", activity: "https://www.linkedin.com/in/me/recent-activity/all/",
    drafts: "https://www.linkedin.com/article/new/", "article-new": "https://www.linkedin.com/article/new/",
  },
  ready: { post: /Feed post|Add a comment/, shortcutsHelp: /(?!)/ },
  searchUrl: (q, latest) => `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(q)}${latest ? "&sortBy=%22date_posted%22" : ""}`,
  quotesUrl: (post) => post, // LinkedIn has no quotes page: `quotes` reads the post page and finds none
  endMarker: /^(More comments|Load more comments|Add to your feed)$/m,
  staticShortcuts,
  scheduled,
  write: {
    like: async (q) => { await q.anchor("Like", { nth: 0 }); await q.tab(1, true); await q.key("Return"); },
    comment: async (q, text) => {
      await q.anchor("Add a comment", { nth: 0 }); await q.tab(1, true); await q.key("Return");
      await q.typeText(text); await q.key("ctrl+Return");
    },
    post: async (q, text) => {
      await q.anchor("Start a post"); await q.tab(1, true); await q.key("Return"); await sleep(2500);
      await q.typeText(text); await q.key("ctrl+Return");
    },
  },
  parseShortcuts: () => [],
  parsePost, parseReplies,
  parseQuotes: () => [],
  parseFeed,
  // Articles (linkedin.com/article/new/). The editor opens at once (no list page): "Upload from computer" is the cover button
  // (Shift+Tab: the button; Tab: the title field; Tab again: the body), the cover opens a dialog "Add cover image or video"
  // (4 Tabs from its title to its Next button), the header is anchored on "Manage", and the status line reads "Draft - saved".
  articles: {
    flow: { publish, schedule, delete: deleteDraft },
    url: "https://www.linkedin.com/article/new/",
    draftUrl: /^https:\/\/www\.linkedin\.com\/article\/edit\/\d+\/?$/,
    labels: {
      cover: "Upload from computer", header: "Manage", headerReset: "Advertise", publishTabs: 1, moreTabs: 0, saved: /Draft - saved/,
      coverConfirm: { text: "Add cover image or video", tabs: 4 }, titleInText: false, bodyKey: "Tab", bodyInText: true,
      titleAfterCover: { text: "Manage", tabs: 5 }, // Manage, then Tab: Next, the cover's edit and delete, its caption, the title
    },
  },
});
