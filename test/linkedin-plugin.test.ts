import { expect, test } from "bun:test";
import { describePlugins, Quick, Refused, Session } from "../src/quick.ts";
import { plugins } from "../src/plugins/index.ts";
import { LINKEDIN, parseScheduled } from "../src/plugins/linkedin.ts";

// Synthetic text, shaped like what Ctrl+A, Ctrl+C copies from a LinkedIn page. Invented people and posts.
const FEED = `Skip to search
Start a post
Sort by: Top
Feed post
View Sam Reactor’s profile
Sam Reactor likes this
View Jordan Example’s profile
Jordan Example
 
 • 2nd
Example Engineer at Example Co
16h • 
Follow
We are hiring an example engineer.

Details in the first comment.
#example
… more
12
3
​

Feed post
View company: Example Labs
Example Labs
2d • Edited •
Follow
Our second post.
View image
LinkedIn Puzzle Games
Play Zip
`;

const QUEUE = `Schedule post
Scheduled (3)

Posting Tue, Dec 8, 2026 at 9:00 AM
Feed post

First queued post.
Second line.

Posting Thu, Dec 17, 2026 at 4:05 PM
Feed post

The last one, in the afternoon.

Posting Wed, Dec 9, 2026 at 12:30 AM
Feed post

Out of order on purpose.
0 notifications
`;

test("parseFeed skips the reactor, reads the author, age and text, drops counts and the sidebar", () => {
  const posts = LINKEDIN.parseFeed(FEED);
  expect(posts.map((p) => [p.name, p.age])).toEqual([["Jordan Example", "16h"], ["Example Labs", "2d"]]);
  expect(posts[0].text).toBe("We are hiring an example engineer.\n\nDetails in the first comment.\n#example");
  expect(posts[1].text).toBe("Our second post.\nView image");
});

test("parseScheduled reads date and time, converts 12-hour times, and drops the trailing notification line", () => {
  const q = parseScheduled(QUEUE);
  expect(q.map((p) => p.at)).toEqual(["2026-12-08 09:00", "2026-12-17 16:05", "2026-12-09 00:30"]);
  expect(q[0].when).toBe("Tue, Dec 8, 2026 at 9:00 AM");
  expect(q[0].text).toBe("First queued post.\nSecond line.");
  expect(q[2].text).toBe("Out of order on purpose.");
});

test("scheduled prints the latest by date, not by position", async () => {
  const fake = { ...LINKEDIN, scheduled: async () => parseScheduled(QUEUE) };
  const r = await new Quick(new Session(null as never, fake)).scheduled();
  expect(r.count).toBe(3);
  expect(r.latest?.at).toBe("2026-12-17 16:05");
});

test("urls and registry", () => {
  expect(LINKEDIN.searchUrl("a b", false)).toBe("https://www.linkedin.com/search/results/content/?keywords=a%20b");
  expect(LINKEDIN.searchUrl("a", true).endsWith("&sortBy=%22date_posted%22")).toBe(true);
  expect(plugins.linkedin).toBe(LINKEDIN);
  expect(LINKEDIN.readMetrics).toBeUndefined();
  expect(describePlugins(plugins)).toContain("article-schedule <draft url> --at");
});

test("article table: the editor opens at once; draft urls", () => {
  const A = LINKEDIN.articles!;
  expect(A.labels.start).toBeUndefined();
  expect(A.draftUrl.test("https://www.linkedin.com/article/edit/1234567890123456789/")).toBe(true);
  expect(A.draftUrl.test("https://www.linkedin.com/article/new/")).toBe(false);
  expect(A.labels.saved.test("Draft - saved")).toBe(true);
  expect(Boolean(A.flow?.schedule && A.flow.publish && A.flow.delete)).toBe(true);
});

test("every write verb refuses without confirm, before touching the computer", async () => {
  const quick = new Quick(new Session(null as never, LINKEDIN));
  const draft = "https://www.linkedin.com/article/edit/1/";
  const no = { confirm: false };
  await expect(quick.articlePublish(draft, no)).rejects.toThrow(Refused);
  await expect(quick.articleDelete(draft, no)).rejects.toThrow(Refused);
  await expect(quick.articleSchedule(draft, "2026-12-20 09:00", no)).rejects.toThrow(Refused);
  await expect(quick.post("hello", no)).rejects.toThrow(Refused);
  await expect(quick.reply("hello", no)).rejects.toThrow(Refused);
  await expect(quick.like(no)).rejects.toThrow(Refused);
});

test("article-schedule needs a well-formed time", async () => {
  const quick = new Quick(new Session(null as never, LINKEDIN));
  await expect(quick.articleSchedule("https://www.linkedin.com/article/edit/1/", "tomorrow", { confirm: true })).rejects.toThrow("YYYY-MM-DD HH:MM");
});
