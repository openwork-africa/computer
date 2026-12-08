import { expect, test } from "bun:test";
import { markdownToHtml } from "../src/markdown.ts";

test("headings: # is h1, deeper levels h2", () => {
  expect(markdownToHtml("# A\n\n## B\n\n### C")).toBe("<h1>A</h1><h2>B</h2><h2>C</h2>");
});

test("paragraph lines join; inline marks and links", () => {
  expect(markdownToHtml("one **bold** and *it*\nsame para with `code` and [a link](https://example.com/?a=1&b=2)")).toBe(
    '<p>one <strong>bold</strong> and <em>it</em> same para with <code>code</code> and <a href="https://example.com/?a=1&amp;b=2">a link</a></p>',
  );
});

test("lists, quotes, code blocks; images and rules dropped; html escaped; bad links become text", () => {
  expect(markdownToHtml("- a\n- b\n\n1. x\n2. y")).toBe("<ul><li>a</li><li>b</li></ul><ol><li>x</li><li>y</li></ol>");
  expect(markdownToHtml("> q1\n> q2")).toBe("<blockquote><p>q1 q2</p></blockquote>");
  expect(markdownToHtml("```\n<b>&\n```")).toBe("<pre><code>&lt;b&gt;&amp;</code></pre>");
  expect(markdownToHtml("![alt](x.png)\n\n---\n\ntext <script>")).toBe("<p>text &lt;script&gt;</p>");
  expect(markdownToHtml("[x](javascript:void)")).toBe("<p>x</p>");
});
