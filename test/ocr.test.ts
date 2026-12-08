import { expect, test } from "bun:test";
import { linesFromTsv, matchText } from "../src/ocr.ts";

// tesseract TSV (level, page, block, par, line, word, left, top, width, height, conf, text); coordinates are doubled (the image is scaled 200%).
const row = (b: number, w: number, l: number, t: number, wd: number, h: number, conf: number, text: string) => ["5", 1, b, 1, 1, w, l, t, wd, h, conf, text].join("\t");
const TSV = ["level\tpage\tblock\tpar\tline\tword\tleft\ttop\twidth\theight\tconf\ttext",
  row(1, 1, 400, 200, 200, 30, 90, "Schedule"), row(1, 2, 620, 200, 80, 30, 90, "post"),
  row(2, 1, 1000, 200, 200, 30, 90, "Scheduled"), row(2, 2, 1220, 200, 70, 30, 90, "(10)"),
  row(3, 1, 1500, 1200, 40, 24, 90, "10"), row(4, 1, 100, 300, 50, 20, 10, "noise"),
].join("\n");

test("linesFromTsv halves the doubled coordinates, drops weak words and keeps the order", () => {
  const lines = linesFromTsv(TSV);
  expect(lines.flat().map((w) => w.text)).not.toContain("noise");
  expect(lines[0][0]).toEqual({ text: "Schedule", left: 200, top: 100, width: 100, height: 15 });
});

test("matchText finds a word by its label with its centre in click coordinates", () => {
  const lines = linesFromTsv(TSV);
  const [hit] = matchText(lines, "Scheduled");
  expect(hit.text).toBe("Scheduled");
  expect(hit.x).toBe(550);
  expect(hit.y).toBe(108);
  expect(matchText(lines, "Schedule")).toHaveLength(1); // "Scheduled" is another word
  expect(matchText(lines, /^\d{1,3}$/).map((h) => h.text)).toEqual(["10"]);
  expect(matchText(lines, /Scheduled \(\d+\)/).some((h) => h.text === "Scheduled (10)")).toBe(true);
  expect(matchText(lines, "Publish")).toEqual([]);
});
