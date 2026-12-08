import { expect, test } from "bun:test";
import { describePlugins, parseCount, Quick, render, requireConfirm, Refused, Session } from "../src/quick.ts";
import { plugins } from "../src/plugins/index.ts";
import { X } from "../src/plugins/x.ts";

// Synthetic text, shaped like what Ctrl+A, Ctrl+C copies from a page. Invented people and posts.
const POST_PAGE = `Home
Conversation
Post
@example_user
Example User
@example_user
First line of the example post.
Second line.
@quoted_user
Quoted User
@quoted_user
3h
The quoted post text.
10:42 AM · Mar 3, 2025 · 1.2K Views
View quotes
@reply_one
Reply One
@reply_one
2h
A first reply.
@example_user
Example User
@example_user
1h
Thanks for the reply.
@promo_account
Promo
@promo_account
Ad
Buy something.
Discover more
@sidebar_user
Sidebar
@sidebar_user
5m
Not part of the thread.
`;

test("parseCount reads plain and abbreviated counts", () => {
  expect(parseCount("1.2K")).toBe(1200);
  expect(parseCount("9,875")).toBe(9875);
  expect(parseCount("3M")).toBe(3_000_000);
  expect(parseCount("")).toBeNull();
  expect(parseCount("abc")).toBeNull();
});

test("parsePost reads author, text, quote, time and views; counts stay null", () => {
  const p = X.parsePost(POST_PAGE, "https://x.com/example_user/status/1");
  expect(p.handle).toBe("@example_user");
  expect(p.author).toBe("Example User");
  expect(p.text).toBe("First line of the example post.\nSecond line.");
  expect(p.quoted?.handle).toBe("@quoted_user");
  expect(p.quoted?.text).toBe("The quoted post text.");
  expect(p.postedAt).toBe("10:42 AM · Mar 3, 2025");
  expect(p.views).toBe(1200);
  expect([p.replies, p.reposts, p.likes, p.bookmarks]).toEqual([null, null, null, null]);
});

test("parseReplies drops ads and the sidebar, and marks the author's own replies", () => {
  const replies = X.parseReplies(POST_PAGE, "@example_user");
  expect(replies.map((r) => r.handle)).toEqual(["@reply_one", "@example_user"]);
  expect(replies[0]).toMatchObject({ name: "Reply One", age: "2h", text: "A first reply.", isAuthor: false });
  expect(replies[1].isAuthor).toBe(true);
});

test("parseQuotes reads the blocks after the Quotes heading", () => {
  const page = `Quotes\n@quoter_a\nQuoter A\n@quoter_a\n4h\nMy take.\n@quoter_b\nQuoter B\n@quoter_b\nMar 1\nAnother take.\n`;
  const quotes = X.parseQuotes(page);
  expect(quotes.map((q) => [q.handle, q.age, q.text])).toEqual([["@quoter_a", "4h", "My take."], ["@quoter_b", "Mar 1", "Another take."]]);
});

test("parseFeed keeps posts with an age and drops ads", () => {
  const page = `@feed_a\nFeed A\n@feed_a\n1h\nHello feed.\n@ad_co\nAd Co\n@ad_co\nAd\nSponsored words.\n@feed_b\nFeed B\n@feed_b\n2d\nSecond post.\n`;
  expect(X.parseFeed(page).map((p) => [p.handle, p.text])).toEqual([["@feed_a", "Hello feed."], ["@feed_b", "Second post."]]);
});

test("parseShortcuts reads sections and label/keys pairs", () => {
  const page = `Keyboard shortcuts\nNavigation\n  Home\n  G H\n  Next post\n  J\nActions\n  Send post\n  Ctrl ↵\n`;
  expect(X.parseShortcuts(page)).toEqual([
    { keys: "g h", action: "Home", section: "Navigation" },
    { keys: "j", action: "Next post", section: "Navigation" },
    { keys: "ctrl+Return", action: "Send post", section: "Actions" },
  ]);
});

test("urls", () => {
  expect(X.searchUrl("a b", true)).toBe("https://x.com/search?q=a%20b&f=live");
  expect(X.searchUrl("a", false)).toBe("https://x.com/search?q=a");
  expect(X.quotesUrl("https://x.com/u/status/1/")).toBe("https://x.com/u/status/1/quotes");
});

test("X has no screen-reading metrics (the computer cannot OCR), and is registered", () => {
  expect(X.readMetrics).toBeUndefined();
  expect(plugins.x).toBe(X);
  expect(describePlugins(plugins)).toContain("x  ");
});

test("write verbs refuse without confirm", () => {
  expect(() => requireConfirm({ confirm: false }, "do it")).toThrow(Refused);
  expect(() => requireConfirm(undefined, "do it")).toThrow(Refused);
  expect(() => requireConfirm({ confirm: true }, "do it")).not.toThrow();
});

test("render prints values for people and JSON for machines", () => {
  expect(render({ a: 1, b: null }, false)).toBe("a: 1\nb: -");
  expect(render({ a: 1 }, true)).toBe('{\n  "a": 1\n}');
});

test("article table: labels, draft url, and the verbs are listed", () => {
  const A = X.articles!;
  expect(A.url).toBe("https://x.com/compose/articles");
  expect(A.draftUrl.test("https://x.com/compose/articles/edit/1234567890")).toBe(true);
  expect(A.draftUrl.test("https://x.com/compose/articles")).toBe(false);
  expect(A.draftUrl.test("https://x.com/compose/articles/edit/1/preview")).toBe(false);
  expect(A.labels.saved.test("Draft\n26 words\nSaved")).toBe(true);
  expect(describePlugins(plugins)).toContain("article-publish <draft url> --confirm");
});

test("publishing and deleting an article refuse without confirm, before touching the computer", async () => {
  const quick = new Quick(new Session(null as never, X));
  await expect(quick.articlePublish("https://x.com/compose/articles/edit/1", { confirm: false })).rejects.toThrow(Refused);
  await expect(quick.articleDelete("https://x.com/compose/articles/edit/1", { confirm: false })).rejects.toThrow(Refused);
});
