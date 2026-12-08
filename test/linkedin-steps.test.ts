import { expect, test } from "bun:test";
import { counterHit, dayHit, footerButton, headerNext, LINKEDIN, looseLine, onlyHit, whenParts } from "../src/plugins/linkedin.ts";
import { pickCaption, Quick, Refused, Session } from "../src/quick.ts";

const hit = (text: string, x: number, y: number) => ({ text, x, y, w: 40, h: 12 });

test("whenParts writes the time as LinkedIn does", () => {
  const w = whenParts("2026-12-18 09:00");
  expect(w.line, "Fri, Dec 18).toEqual(9:00 AM");
  expect(w.posting, "Posting Fri).toEqual(Dec 18 at 9:00 AM");
  expect(w.dateText).toEqual("12/18/2026");
  expect(w.month).toEqual("December");
  expect(whenParts("2026-12-08 00:05").time).toEqual("12:05 AM");
  expect(whenParts("2026-12-08 12:00").time).toEqual("12:00 PM");
  expect(whenParts("2026-12-08 23:30").time).toEqual("11:30 PM");
  expect(whenParts("2026-12-08 13:30").posting, "Posting Tue).toEqual(Dec 8 at 1:30 PM");
});

test("whenParts refuses what is not a date", () => {
  for (const bad of ["tomorrow", "2026-02-30 09:00", "2026-12-18 25:00", "2026-12-18 9:00"]) {
    let threw = false;
    try { whenParts(bad); } catch { threw = true; }
    expect(threw).toBe(true);
  }
});

test("looseLine tolerates read spacing, not other words", () => {
  const re = looseLine("Posting Fri, Dec 18 at 9:00 AM");
  expect(re.test("Posting Fri,Dec 18 at 9:00 AM  Edit")).toBe(true);
  expect(re.test("posting fri, dec 18 at 9:00 am")).toBe(true);
  expect(!re.test("Posting Fri, Dec 18 at 9:00 PM")).toBe(true);
  expect(!re.test("Posting Sat, Dec 19 at 9:00 AM")).toBe(true);
});

test("onlyHit stops on none and on several", () => {
  expect(onlyHit([hit("Next", 1, 2)], "x").x).toEqual(1);
  let msg = "";
  try { onlyHit([], "the Next button"); } catch (e) { msg = (e as Error).message; }
  expect(msg.includes("no place") && msg.includes("not pressing anything")).toBe(true);
  try { onlyHit([hit("a", 1, 1), hit("a", 2, 2)], "x"); } catch (e) { msg = (e as Error).message; }
  expect(msg.includes("2 places")).toBe(true);
});

test("the footer counter is the one number low and right; others are ignored, two are an error", () => {
  const screen = [hit("0/120", 266, 527), hit("10", 757, 600), hit("120", 300, 300)];
  expect(counterHit(screen).x).toEqual(757);
  let threw = false;
  try { counterHit([hit("10", 757, 600), hit("11", 700, 600)]); } catch { threw = true; }
  expect(threw).toBe(true);
  threw = false;
  try { counterHit([hit("0/120", 266, 527)]); } catch { threw = true; }
  expect(threw).toBe(true);
});

test("header Next and footer buttons are told apart by where they are", () => {
  expect(headerNext([hit("Next", 930, 161), hit("Next", 500, 300)]).y).toEqual(161);
  expect(footerButton([hit("Publish", 720, 517), hit("Publish", 100, 100)], "Publish").y).toEqual(517);
  let threw = false;
  try { footerButton([hit("Publish", 100, 100)], "Publish"); } catch { threw = true; }
  expect(threw).toBe(true);
  threw = false;
  try { headerNext([hit("Next", 930, 161), hit("Next", 700, 150)]); } catch { threw = true; }
  expect(threw).toBe(true);
});

test("dayHit picks the day inside the grid, and the right row for days that repeat", () => {
  const grid = [hit("18", 800, 330), hit("18", 100, 700), hit("30", 400, 250), hit("30", 400, 420), hit("2", 300, 250), hit("2", 300, 420)];
  expect(dayHit(grid, 18, 200, 450).y).toEqual(330);
  expect(dayHit(grid, 30, 200, 450).y).toEqual(420); // 30 also ends November: the lower one is December's
  expect(dayHit(grid, 2, 200, 450).y).toEqual(250);                  // 2 also starts January: the upper one is December's
  let threw = false;
  try { dayHit(grid, 9, 200, 450); } catch { threw = true; }
  expect(threw).toBe(true);
});

test("caption comes from --caption or --caption-file, never both, never empty", () => {
  expect(pickCaption("Hello there", null)).toEqual("Hello there");
  expect(pickCaption(null, "From a file\n")).toEqual("From a file");
  expect(pickCaption(null, null)).toEqual(null);
  for (const args of [["a", "b"], ["  ", null], [null, "\n"]] as [string | null, string | null][]) {
    let threw = false;
    try { pickCaption(args[0], args[1]); } catch { threw = true; }
    expect(threw).toBe(true);
  }
});

// ---- a scripted screen: the whole dry run, with the clicks it makes -------------------------------------------------------------

type Entry = { text: string; x: number; y: number };
function fakeComputer(url: string, ambiguousNext = false) {
  const clicks: [number, number][] = [];
  let stage = "editor";
  const screens: Record<string, Entry[]> = {
    editor: [{ text: "Next", x: 947, y: 161 }, ...(ambiguousNext ? [{ text: "Next", x: 900, y: 150 }] : [])],
    dialog: [{ text: "Post to Anyone", x: 300, y: 133 }, { text: "Publish", x: 720, y: 517 }, { text: "Next", x: 947, y: 161 }],
    schedule: [{ text: "Schedule post", x: 436, y: 105 }, { text: "Date*", x: 280, y: 154 }, { text: "Time*", x: 280, y: 230 }, { text: "Fri, Dec 8, 9:00 AM Coordinated Universal Time", x: 400, y: 280 }, { text: "Next", x: 650, y: 600 }, { text: "Next", x: 947, y: 161 }],
    calendar: [{ text: "December 2026", x: 500, y: 200 }, { text: "Go to today", x: 500, y: 500 }, { text: "18", x: 600, y: 330 }, { text: "8", x: 400, y: 260 }],
    picked: [{ text: "Fri, Dec 18, 9:00 AM Coordinated Universal Time", x: 400, y: 280 }, { text: "Next", x: 650, y: 600 }, { text: "Schedule post", x: 436, y: 105 }, { text: "Date*", x: 280, y: 154 }, { text: "Time*", x: 280, y: 230 }],
    scheduled: [{ text: "Posting Fri, Dec 18 at 9:00 AM", x: 300, y: 450 }, { text: "Edit", x: 500, y: 450 }, { text: "Schedule", x: 820, y: 517 }, { text: "Post to Anyone", x: 300, y: 133 }],
  };
  const next: Record<string, [string, number, number]> = { editor: ["dialog", 947, 161], dialog: ["schedule", 669, 517], schedule: ["calendar", 430, 182], calendar: ["picked", 600, 330], picked: ["scheduled", 650, 600] };
  const match = (e: Entry, p: string | RegExp) => (p instanceof RegExp ? p.test(e.text) : e.text.toLowerCase().includes(p.toLowerCase()));
  const pc = {
    findText: (p: string | RegExp) => Promise.resolve(screens[stage].filter((e) => match(e, p)).map((e) => ({ ...e, w: 60, h: 12 }))),
    waitForText(p: string | RegExp) { const h = screens[stage].find((e) => match(e, p)); return h ? Promise.resolve({ ...h, w: 60, h: 12 }) : Promise.reject(new Error(`${p} did not show on screen`)); },
    leftClick(x: number, y: number) {
      clicks.push([x, y]);
      const n = next[stage];
      if (n && Math.abs(x - n[1]) < 30 && Math.abs(y - n[2]) < 30) stage = n[0];
      return Promise.resolve();
    },
    tabs: () => Promise.resolve([{ index: 0, id: 99, active: true, title: "t", url }]),
    press: () => Promise.resolve(), write: () => Promise.resolve(""), setClipboard: () => Promise.resolve(), getClipboard: () => Promise.resolve(""),
  };
  return { pc, clicks, stage: () => stage };
}

test("article-schedule --dry-run goes through every dialog and never clicks Publish or Schedule", async () => {
  const f = fakeComputer("https://www.linkedin.com/article/edit/1/");
  const quick = new Quick(new Session(f.pc as never, LINKEDIN));
  const r = await LINKEDIN.articles!.flow!.schedule!(quick.session, "https://www.linkedin.com/article/edit/1/", "2026-12-18 09:00", { dryRun: true });
  expect(r.dryRun).toEqual(true);
  expect(r.posting, "Posting Fri).toEqual(Dec 18 at 9:00 AM");
  expect(f.stage()).toEqual("scheduled");
  expect(!f.clicks.some(([x, y]) => Math.abs(x - 820) < 40 && Math.abs(y - 517) < 15)).toBe(true);
  expect(!f.clicks.some(([x, y]) => Math.abs(x - 720) < 20 && Math.abs(y - 517) < 15)).toBe(true);
}, 60_000);

test("an ambiguous header Next stops the schedule before any click", async () => {
  const f = fakeComputer("https://www.linkedin.com/article/edit/1/", true);
  const quick = new Quick(new Session(f.pc as never, LINKEDIN));
  await expect(LINKEDIN.articles!.flow!.schedule!(quick.session, "https://www.linkedin.com/article/edit/1/", "2026-12-18 09:00", { dryRun: true })).rejects.toThrow("not pressing anything");
  expect(f.clicks.length).toEqual(0);
});

test("a tab that is not the editor stops the schedule before any click", async () => {
  const f = fakeComputer("https://www.linkedin.com/feed/");
  const quick = new Quick(new Session(f.pc as never, LINKEDIN));
  await expect(LINKEDIN.articles!.flow!.schedule!(quick.session, "https://www.linkedin.com/article/edit/1/", "2026-12-18 09:00", {})).rejects.toThrow("not in the article editor");
  expect(f.clicks.length).toEqual(0);
});

test("a month other than the one the calendar opens on stops with no day clicked", async () => {
  const f = fakeComputer("https://www.linkedin.com/article/edit/1/");
  const quick = new Quick(new Session(f.pc as never, LINKEDIN));
  await expect(LINKEDIN.articles!.flow!.schedule!(quick.session, "https://www.linkedin.com/article/edit/1/", "2027-01-18 09:00", { dryRun: true })).rejects.toThrow("calendar did not open on January 2027");
  expect(f.stage()).toEqual("calendar");
}, 60_000);

test("article-schedule --dry-run needs no --confirm, but without --dry-run it is refused", async () => {
  const quick = new Quick(new Session(null as never, LINKEDIN));
  const draft = "https://www.linkedin.com/article/edit/1/";
  await expect(quick.articleSchedule(draft, "2026-12-20 09:00", { confirm: false })).rejects.toThrow(Refused);
});
