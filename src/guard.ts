// The close guard: closes ONLY tabs that quick actions opened, identified by the exact URLs they were opened on or
// navigated to. Tab indexes shift whenever any tab closes (even by hand), so nothing is trusted from an earlier listing:
// each round re-lists the tabs, switches to the candidate, re-reads which tab is active, and presses Ctrl+W only if THAT
// tab's url is in the recorded set. Pure (a `TabDriver` is passed in), so it is unit-tested with a fake tab list.

export type TabInfo = { index: number; id: number; active: boolean; title: string; url: string };
export type TabDriver = {
  tabs(): Promise<TabInfo[]>;
  switchTo(index: number): Promise<void>;
  /** Ctrl+W on the tab in front. Only ever called after the check below. */
  closeActive(): Promise<void>;
};
export type Recorded = { id: number; title?: string; urls: string[] };
export type CloseResult = { closed: string[]; skipped: { url: string; reason: string }[] };

export async function closeRecorded(d: TabDriver, recorded: Recorded[]): Promise<CloseResult> {
  let left = [...recorded]; // each recorded tab is closed at most once: a user tab on a url we visited is never next in line
  const result: CloseResult = { closed: [], skipped: [] };
  const passed = new Set<string>(); // candidates already skipped: never retried
  for (let round = 0; round < 100; round++) {
    const allowed = new Set(left.flatMap((r) => r.urls));
    const ids = new Set(left.map((r) => r.id));
    const live = await d.tabs();
    const same = (u: string) => live.filter((t) => t.url === u).length;
    // Highest index first. A url shared by several tabs is ambiguous: then the recorded id must match too.
    const candidate = live
      .filter((t) => allowed.has(t.url) && (same(t.url) === 1 || ids.has(t.id)) && !passed.has(`${t.id}|${t.url}`))
      .sort((a, b) => b.index - a.index)[0];
    if (!candidate) {
      for (const t of live) if (allowed.has(t.url) && same(t.url) > 1 && !ids.has(t.id) && !passed.has(`${t.id}|${t.url}`)) {
        passed.add(`${t.id}|${t.url}`);
        result.skipped.push({ url: t.url, reason: "same url as another tab and its id is not one we opened" });
      }
      break;
    }
    const key = `${candidate.id}|${candidate.url}`;
    await d.switchTo(candidate.index);
    const front = (await d.tabs()).find((t) => t.active);
    if (!front || !allowed.has(front.url)) {
      passed.add(key);
      result.skipped.push({ url: candidate.url, reason: `after switching, the tab in front is ${front?.url ?? "unknown"}, not ours` });
      continue;
    }
    await d.closeActive();
    result.closed.push(front.url);
    const used = left.findIndex((r) => r.id === front.id) >= 0 ? left.findIndex((r) => r.id === front.id) : left.findIndex((r) => r.urls.includes(front.url));
    left = left.filter((_, i) => i !== used);
  }
  return result;
}
