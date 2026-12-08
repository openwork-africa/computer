import { expect, test } from "bun:test";
import { closeRecorded, type TabDriver, type TabInfo } from "../src/guard.ts";

/** A fake browser: indexes renumber on every close; hooks let the "user" close or reorder tabs mid-run. */
function fake(urls: string[], hooks: { onSwitch?: (n: number, tabs: TabInfo[]) => void } = {}) {
  let nextId = 1, active = 0, switches = 0;
  let tabs: TabInfo[] = urls.map((url, i) => ({ index: i, id: nextId++, active: false, title: url, url }));
  const renumber = () => tabs.forEach((t, i) => (t.index = i));
  const driver: TabDriver = {
    tabs: () => Promise.resolve(tabs.map((t, i) => ({ ...t, active: i === active }))),
    switchTo: (i) => { hooks.onSwitch?.(++switches, tabs); renumber(); active = Math.min(i, tabs.length - 1); return Promise.resolve(); },
    closeActive: () => { tabs.splice(active, 1); renumber(); active = Math.min(active, tabs.length - 1); return Promise.resolve(); },
  };
  return { driver, urls: () => tabs.map((t) => t.url), ids: () => tabs.map((t) => t.id), tabs: () => tabs, setActive: (i: number) => (active = i) };
}
const USER = ["https://x.com/example_user", "https://example.com/form/viewform"];

test("closes only ours, highest index first", async () => {
  const f = fake([...USER, "https://x.com/a/status/1", "https://x.com/search?q=z"]);
  const r = await closeRecorded(f.driver, [{ id: 3, urls: ["https://x.com/a/status/1"] }, { id: 4, urls: ["https://x.com/search?q=z", "https://x.com/home"] }]);
  expect(f.urls()).toEqual(USER);
  expect(r.closed).toEqual(["https://x.com/search?q=z", "https://x.com/a/status/1"]);
});

test("indexes shift mid-run (user closes tab 0 by hand): the form tab is never closed", async () => {
  const f = fake([...USER, "https://x.com/a/status/1", "https://x.com/a/status/2"], {
    onSwitch: (n, tabs) => { if (n === 1) tabs.splice(0, 1); }, // the user closes their profile tab right after the first switch
  });
  const r = await closeRecorded(f.driver, [{ id: 3, urls: ["https://x.com/a/status/1"] }, { id: 4, urls: ["https://x.com/a/status/2"] }]);
  expect(f.urls().includes(USER[1])).toBe(true);
  expect(f.urls().some((u) => u.includes("/status/"))).toBe(false);
  expect(r.skipped.length + r.closed.length >= 2).toBe(true);
});

test("a switch that lands on the wrong tab is skipped, nothing closed", async () => {
  const f = fake([...USER, "https://x.com/a/status/1"]);
  const driver: TabDriver = { ...f.driver, switchTo: () => { f.setActive(1); return Promise.resolve(); } }; // always lands on the form tab
  const r = await closeRecorded(driver, [{ id: 3, urls: ["https://x.com/a/status/1"] }]);
  expect(f.urls().length).toBe(3);
  expect(r.closed).toEqual([]);
  expect(r.skipped.length).toBe(1);
});

test("a user tab on a url we also visited is not closed when the url is shared and the id is not ours", async () => {
  const f = fake(["https://x.com/example_user", USER[1], "https://x.com/example_user"]); // ours navigated to the profile (id 3)
  const r = await closeRecorded(f.driver, [{ id: 3, urls: ["https://x.com/a/status/1", "https://x.com/example_user"] }]);
  expect(f.ids()).toEqual([1, 2]);
  expect(r.closed.length).toBe(1);
});

test("nothing recorded, nothing closed", async () => {
  const f = fake(USER);
  expect((await closeRecorded(f.driver, [])).closed).toEqual([]);
  expect(f.urls()).toEqual(USER);
});
