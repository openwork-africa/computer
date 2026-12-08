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

import { type ArticleOpts, definePlugin, type FeedPost, type Post, type Reply, type ScheduledPost, type Session, type Shortcut, sleep } from "../quick.ts";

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

// ---- steps that press things: every one reads the screen first ----------------------------------------------------------------
// Nothing here presses Return or Space on a control it has not read. A control is activated only by a mouse click at the place its
// own label was just found on the screen by OCR (or, for an icon, at a fixed offset from a label that was just found); when the
// label is not there, or is there twice, the step stops with an error and presses nothing.

type Hit = { text: string; x: number; y: number; w: number; h: number };
type Screen = {
  findText(phrase: string | RegExp, opts?: { exact?: boolean }): Promise<Hit[]>;
  waitForText(phrase: string | RegExp, opts?: { timeoutMs?: number; exact?: boolean }): Promise<Hit>;
  leftClick(x: number, y: number): Promise<unknown>;
  moveMouse(x: number, y: number): Promise<unknown>;
  scroll(direction: "up" | "down", amount?: number): Promise<unknown>;
};
const screen = (q: Session) => q.pc as unknown as Screen;

/** The one hit in `hits` (the step's own control); none or several is an error, never a guess. */
export function onlyHit(hits: Hit[], what: string): Hit {
  if (hits.length !== 1) throw new Error(`${hits.length ? `${hits.length} places` : "no place"} on the screen read as ${what}: not pressing anything, look at the computer's screen`);
  return hits[0];
}

/** The footer's counter: the one bare number in the composer's footer (the clock button shows the scheduled count). */
export function counterHit(hits: Hit[]): Hit {
  return onlyHit(hits.filter((h) => h.y >= 560 && h.x >= 600 && /^\d{1,3}$/.test(h.text.trim())), "the scheduled counter beside the composer's Post button");
}

/** The control to press and where, from a fresh read of the screen: `find` is run again right before the click. */
async function pressLabel(q: Session, find: () => Promise<Hit[]>, what: string, offset = { x: 0, y: 0 }): Promise<Hit> {
  const hit = onlyHit(await find(), what);
  await screen(q).leftClick(hit.x + offset.x, hit.y + offset.y);
  return hit;
}

/** The text on the screen as one string, for the step checks. */
async function screenText(q: Session): Promise<string> {
  const hits = await screen(q).findText(/./);
  return hits.map((h) => h.text).join("\n");
}

/** Stops when a "Discard changes" style prompt is on the screen: it must never be answered by a script. */
async function noDiscardPrompt(q: Session) {
  const asked = /Discard changes|Save as draft|Delete draft/i;
  if ((await screen(q).findText(asked)).length || asked.test(await peek(q))) throw new Error("LinkedIn asks to discard or save changes: not answering it, look at the computer's screen");
}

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

/** The tab in front must be at an address matching `re` before anything is pressed. */
async function needUrl(q: Session, re: RegExp, what: string) {
  const u = await q.url();
  if (!re.test(u)) throw new Error(`${what}: the tab is at ${u}`);
}

/** Feed -> "Start a post" (clicked where OCR reads it) -> the composer -> the clock with its count -> the "Schedule post" / "Scheduled (N)" dialog. */
async function openScheduledDialog(q: Session): Promise<number> {
  await q.openTab("https://www.linkedin.com/feed/");
  const pc = screen(q);
  await needUrl(q, /^https:\/\/www\.linkedin\.com\/feed\//, "the feed did not open");
  // LinkedIn sometimes stays on a blank or splash page: one reload, then stop.
  const seen = await pc.waitForText("Start a post", { timeoutMs: 25_000 }).catch(() => null);
  if (!seen) {
    await q.key("F5");
    await sleep(6000);
    await pc.waitForText("Start a post", { timeoutMs: 40_000 }).catch(() => { throw new Error('"Start a post" is not on the feed: not signed in, or the page did not load'); });
  }
  await pressLabel(q, () => pc.findText("Start a post"), '"Start a post"');
  let open = false;
  for (let i = 0; i < 20 && !open; i++) { await sleep(500); open = /\/sharing\/compose/.test(await q.url()); }
  if (!open) throw new Error("the composer did not open");
  await pc.waitForText(/\/120/, { timeoutMs: 30_000 }); // the composer's character counter: it is the composer, and it has loaded
  await sleep(800);
  await needUrl(q, /\/sharing\/compose/, "not in the composer");
  await pressLabel(q, async () => [counterHit(await pc.findText(/^\d{1,3}$/))], "the clock");
  // Read by OCR, not by copying the page: a copy leaves the page selected, and selected text reads badly.
  const tabs = await pc.waitForText(/Scheduled \(\d+\)/, { timeoutMs: 20_000 }).catch(() => { throw new Error('the "Scheduled (N)" dialog did not show'); });
  return Number(tabs.text.match(/Scheduled \((\d+)\)/)![1]);
}

/** Reads the queue: opens the list, scrolls it with the wheel and copies the page. Nothing in the list is ever clicked. */
async function scheduled(q: Session): Promise<ScheduledPost[]> {
  const pc = screen(q);
  const count = await openScheduledDialog(q);
  try {
    // The "Scheduled" tab: its word, in the dialog's header (the "Schedule post" tab beside it is a different word).
    await pressLabel(q, async () => (await pc.findText("Scheduled")).filter((h) => h.y < 160), 'the "Scheduled" tab');
    let text = await waitPeek(q, /Posting \w{3}, /, "the scheduled list", 15_000).catch(() => "");
    await pc.moveMouse(512, 400); // over the list: the wheel scrolls it, nothing is clicked
    for (let i = 0; i < 20 && parseScheduled(text).length < count; i++) { await pc.scroll("down", 10); await sleep(900); text = await peek(q); }
    return parseScheduled(text);
  } finally {
    // Back out with Escape only: the list returns to the composer, then the composer closes (nothing was typed, so no discard prompt).
    for (let i = 0; i < 4 && /\/sharing\/compose/.test(await q.url()); i++) {
      await noDiscardPrompt(q);
      await q.key("Escape");
      await sleep(1500);
    }
  }
}

// ---- article steps that differ from the generic ones --------------------------------------------------------------------------

/** The draft's id from its url. */
const draftId = (url: string) => url.match(/\/article\/edit\/(\d+)/)![1];

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-18 09:00" as LinkedIn writes it in each place. */
export function whenParts(at: string) {
  const m = at.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
  if (!m) throw new Error('--at "YYYY-MM-DD HH:MM"');
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59) throw new Error(`not a date and time: ${at}`);
  const weekday = DAYS[day.getUTCDay()], mon = MONTHS[mo - 1];
  const time = `${h % 12 || 12}:${String(mi).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  return { y, mo, d, time, month: MONTH_NAMES[mo - 1], dateText: `${mo}/${d}/${y}`, line: `${weekday}, ${mon} ${d}, ${time}`, posting: `Posting ${weekday}, ${mon} ${d} at ${time}` };
}

/** A pattern for a line that may have been read with its spaces squeezed or stretched. */
export const looseLine = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*"), "i");

/** Where to click the day in the calendar grid: the hits of the day's number between the month header and "Go to today". */
export function dayHit(hits: Hit[], day: number, top: number, bottom: number): Hit {
  const inGrid = hits.filter((h) => h.text.trim() === String(day) && h.y > top && h.y < bottom).sort((a, b) => a.y - b.y || a.x - b.x);
  // The grid also shows the last days of the month before (first row) and the first of the next (last row): pick by the row.
  if (day <= 7 && inGrid.length > 1) return inGrid[0];
  if (day >= 22 && inGrid.length > 1) return inGrid[inGrid.length - 1];
  return onlyHit(inGrid, `the day ${day} in the calendar`);
}

/** Header "Next" of the article editor (opens the post dialog): the one "Next" high on the page, right of centre. */
export const headerNext = (hits: Hit[]) => onlyHit(hits.filter((h) => h.y < 220 && h.x > 600 && /^Next$/i.test(h.text.trim())), 'the header\'s "Next" button');

/** The footer's button (Publish / Schedule): the one such word low in the dialog. */
export const footerButton = (hits: Hit[], word: string) => onlyHit(hits.filter((h) => h.y >= 450 && h.text.trim() === word), `the footer's "${word}" button`);

/** The clock sits 51px left of the Publish word at 70% zoom (measured by hand): the one control with no label. */
export const clockFromPublish = (publish: Hit) => ({ x: publish.x - 51, y: publish.y });

const ZOOM_OUT = 3; // Ctrl+minus three times: 70%, where the dialog's footer is on the 640px screen
async function zoom(q: Session, out: boolean) {
  if (!out) { await q.key("ctrl+0"); await sleep(800); return; }
  for (let i = 0; i < ZOOM_OUT; i++) { await q.key("ctrl+minus"); await sleep(250); }
  await sleep(1000);
}

/**
 * Opens the "Next" dialog (the post that announces the article): clicks the header's Next where OCR reads it, waits for the dialog
 * (its head "Post to Anyone"; it can take half a minute), and fills the caption when there is one.
 */
async function openNextDialog(q: Session, caption?: string | null) {
  const pc = screen(q);
  await needUrl(q, /\/article\/edit\/\d+/, "not in the article editor");
  await pc.waitForText("Next", { timeoutMs: 30_000 });
  await pressLabel(q, async () => [headerNext(await pc.findText(/^Next/))], "the header's Next button");
  await pc.waitForText(/Post to Anyone/, { timeoutMs: 120_000 }).catch(() => { throw new Error("the Next dialog did not open (no \"Post to Anyone\" on the screen)"); });
  await sleep(1500);
  if (caption) {
    // The caption field: its placeholder is readable text.
    await pressLabel(q, () => pc.findText(/Tell your network/), "the caption field");
    await sleep(400);
    await q.typeText(caption);
    await sleep(600);
    if (!(await pc.findText(caption.split("\n")[0].slice(0, 20))).length) throw new Error("the caption did not show in the field after typing");
  }
}

/** Publishes: PUBLIC, to your network and the newsletter's subscribers. Clicks the Publish button found on the screen. */
async function publish(q: Session, _draft: string, o: ArticleOpts = {}) {
  await openNextDialog(q, o.caption);
  try {
    const pc = screen(q);
    await zoom(q, true);
    await pc.waitForText("Publish", { timeoutMs: 20_000 });
    await pressLabel(q, async () => [footerButton(await pc.findText(/^Publish$/), "Publish")], "the Publish button");
  } finally { await zoom(q, false); }
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    const u = await q.url();
    if (!/\/article\/edit\//.test(u)) return { published: u };
  }
  throw new Error("could not confirm the article was published: look at the computer's screen");
}

/**
 * Schedules. In the Next dialog: the clock (found from the Publish word at 70% zoom) opens "Schedule post"; its Date field opens a
 * calendar (typing there does not take), where the day is clicked; the Time field is typed into; the line above the fields must read
 * the requested weekday, date and time; Next returns to the first dialog, which must say "Posting <weekday>, <Mon> <d> at <time>"
 * before the Schedule button (found on the screen) is clicked. `dryRun` stops at that check, pressing neither Schedule nor Publish.
 */
async function schedule(q: Session, draft: string, at: string, o: ArticleOpts = {}) {
  const w = whenParts(at);
  const pc = screen(q);
  await openNextDialog(q, o.caption);
  try {
    // 1. the clock
    await zoom(q, true);
    await pc.waitForText("Publish", { timeoutMs: 20_000 });
    const pub = footerButton(await pc.findText(/^Publish$/), "Publish");
    const clock = clockFromPublish(pub);
    await pc.leftClick(clock.x, clock.y);
    await pc.waitForText("Schedule post", { timeoutMs: 15_000 }).catch(() => { throw new Error('the clock did not open "Schedule post"'); });
    await zoom(q, false);
    // 2. the date, in the calendar
    const dateLabel = onlyHit(await pc.findText(/^Date\*?$/), 'the "Date" label');
    await pc.leftClick(dateLabel.x + 150, dateLabel.y + 28);
    await pc.waitForText(looseLine(`${w.month} ${w.y}`), { timeoutMs: 8_000 }).catch(() => { throw new Error(`the calendar did not open on ${w.month} ${w.y}: only the month it opens on can be picked`); });
    const header = onlyHit(await pc.findText(looseLine(`${w.month} ${w.y}`)), "the calendar's month header");
    const today = onlyHit(await pc.findText(/Go to today/i), '"Go to today"');
    const day = dayHit(await pc.findText(/^\d{1,2}$/), w.d, header.y + 10, today.y - 5);
    await pc.leftClick(day.x, day.y);
    await sleep(1000);
    await pc.waitForText(looseLine(w.line.split(",").slice(0, 2).join(",")), { timeoutMs: 8_000 }).catch(() => { throw new Error(`the day ${w.d} was not taken: the line above the fields does not show it`); });
    // 3. the time (typed; if the field is a list, the option is read and clicked)
    const lineNow = await screenText(q);
    if (!looseLine(w.line).test(lineNow)) {
      const timeLabel = onlyHit(await pc.findText(/^Time\*?$/), 'the "Time" label');
      const fieldY = timeLabel.y + 28;
      await pc.leftClick(timeLabel.x + 150, fieldY);
      await sleep(600);
      await q.key("ctrl+a");
      await q.pc.write(w.time);
      await sleep(900);
      if (!looseLine(w.line).test(await screenText(q))) {
        const option = (await pc.findText(w.time)).filter((h) => h.y > fieldY + 10);
        if (option.length) { await pc.leftClick(option[0].x, option[0].y); await sleep(900); }
      }
    }
    if (!looseLine(w.line).test(await screenText(q))) throw new Error(`the schedule dialog does not say "${w.line}": not going on, look at the computer's screen`);
    // 4. Next -> back to the first dialog (the lowest "Next": the header's one is behind the dialog)
    const nexts = (await pc.findText(/^Next$/)).filter((h) => h.y > 300);
    const nx = onlyHit(nexts, 'the schedule dialog\'s "Next" button');
    await pc.leftClick(nx.x, nx.y);
    await sleep(1500);
    // 5. the first dialog must now say Posting <weekday>, <Mon> <d> at <time>
    await zoom(q, true);
    await pc.waitForText(looseLine(w.posting), { timeoutMs: 15_000 }).catch(() => { throw new Error(`the dialog does not say "${w.posting}": not pressing Schedule`); });
    if (o.dryRun) return { scheduled: draft, at: `${at} UTC`, dryRun: true, posting: w.posting };
    const btn = footerButton(await pc.findText(/^Schedule$/), "Schedule");
    if (!looseLine(w.posting).test(await screenText(q))) throw new Error(`the dialog no longer says "${w.posting}": not pressing Schedule`);
    await pc.leftClick(btn.x, btn.y);
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      if (/\/article\/new\//.test(await q.url())) return { scheduled: draft, at: `${at} UTC`, posting: w.posting };
    }
    throw new Error("could not confirm the article was scheduled: look at the computer's screen");
  } finally { await zoom(q, false); }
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
