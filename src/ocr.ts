// Reading the screen by OCR, so a step can click a control by its label and confirm what it is about to press instead of
// trusting a key count. The screenshot is doubled and grayed inside the computer (ImageMagick), then read on this Mac by
// tesseract (brew install tesseract).
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type TextMatch = { text: string; x: number; y: number; w: number; h: number };
export type OcrWord = { text: string; left: number; top: number; width: number; height: number };

const SCALE = 2; // small UI type reads far better doubled

/** The centre and size of a run of words, in click coordinates. */
export const box = (ws: OcrWord[]): TextMatch => {
  const l = Math.min(...ws.map((w) => w.left)), t = Math.min(...ws.map((w) => w.top));
  const r = Math.max(...ws.map((w) => w.left + w.width)), b = Math.max(...ws.map((w) => w.top + w.height));
  return { text: ws.map((w) => w.text).join(" "), x: Math.round((l + r) / 2), y: Math.round((t + b) / 2), w: Math.round(r - l), h: Math.round(b - t) };
};

/** Turns tesseract's TSV (psm 11) into lines of words, top to bottom, in click coordinates. */
export function linesFromTsv(tsv: string): OcrWord[][] {
  const rows = tsv.trim().split("\n").slice(1).map((l) => l.split("\t"));
  const lines = new Map<string, OcrWord[]>();
  for (const r of rows) {
    const text = (r[11] ?? "").trim();
    if (r[0] !== "5" || !text || Number(r[10]) < 30) continue;
    const key = `${r[2]}.${r[3]}.${r[4]}`;
    const w = { text, left: +r[6] / SCALE, top: +r[7] / SCALE, width: +r[8] / SCALE, height: +r[9] / SCALE };
    lines.set(key, [...(lines.get(key) ?? []), w]);
  }
  // psm 11 splits a visual line into blocks: join words whose middles share a row and sit close together.
  const mid = (w: OcrWord) => w.top + w.height / 2;
  const rowsOf: OcrWord[][] = [];
  for (const w of [...lines.values()].flat().sort((a, b) => mid(a) - mid(b))) {
    const row = rowsOf.find((ws) => Math.abs(mid(ws[0]) - mid(w)) < Math.max(ws[0].height, w.height) * 0.5);
    if (row) row.push(w);
    else rowsOf.push([w]);
  }
  const merged: OcrWord[][] = [];
  for (const row of rowsOf) {
    row.sort((a, b) => a.left - b.left);
    let run: OcrWord[] = [];
    for (const w of row) {
      const last = run[run.length - 1];
      if (last && w.left - (last.left + last.width) > Math.max(w.height, last.height) * 2.5) {
        merged.push(run);
        run = [];
      }
      run.push(w);
    }
    if (run.length) merged.push(run);
  }
  return merged.sort((a, b) => mid(a[0]) - mid(b[0]) || a[0].left - b[0].left);
}

/** Every place the phrase shows, top to bottom. A pattern is tried on each whole line and on each word; a string ignores case and punctuation at the ends of words. */
export function matchText(lines: OcrWord[][], phrase: string | RegExp, opts: { exact?: boolean } = {}): TextMatch[] {
  if (phrase instanceof RegExp) {
    const hits = lines.flatMap((ws) => [ws, ...(ws.length > 1 ? ws.map((w) => [w]) : [])]).filter((ws) => phrase.test(ws.map((w) => w.text).join(" ")));
    return hits.map(box).sort((a, b) => a.y - b.y || a.x - b.x);
  }
  const norm = (s: string) => s.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const want = phrase.split(/\s+/).filter(Boolean).map(norm);
  const found: TextMatch[] = [];
  for (const words of lines) {
    const ws = words.map((w) => norm(w.text));
    if (opts.exact) {
      if (ws.join(" ") === want.join(" ")) found.push(box(words));
      continue;
    }
    for (let i = 0; i + want.length <= ws.length; i++) {
      if (want.every((w, j) => (j === want.length - 1 && want.length > 1 ? ws[i + j].startsWith(w) : ws[i + j] === w))) found.push(box(words.slice(i, i + want.length)));
    }
  }
  return found.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** OCR of a doubled, grayed screenshot (PNG bytes). */
export async function readPng(png: Uint8Array): Promise<OcrWord[][]> {
  const dir = await mkdtemp(join(tmpdir(), "computer-ocr-"));
  try {
    await writeFile(join(dir, "s.png"), png);
    const proc = Bun.spawn(["tesseract", join(dir, "s.png"), "stdout", "--psm", "11", "tsv"], { stdout: "pipe", stderr: "ignore" });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    return linesFromTsv(out);
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") throw new Error("tesseract is not installed: brew install tesseract");
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
