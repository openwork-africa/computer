import { realpathSync } from "node:fs";
import { dirname } from "node:path";

// Settings, in one place. Everything a computer keeps on this Mac lives under COMPUTER_HOME.
const home = process.env.COMPUTER_HOME ?? `${process.env.HOME}/.openwork-computer`;

// Where image/ and web/dist/ are: the repo root when run from source, or next to the released binary (a compiled
// binary's own files are virtual, under /$bunfs). The binary is usually reached through a link in ~/.local/bin.
const compiled = import.meta.url.includes("$bunfs");
const appDir = compiled ? `${dirname(realpathSync(process.execPath))}/` : new URL("../", import.meta.url).pathname;

export const config = {
  image: "openwork-computer:1",
  imageDir: `${appDir}image/`,
  webDir: `${appDir}web/dist/`,
  host: "127.0.0.1",
  port: Number(process.env.PORT ?? 41800),
  // Each computer's screen is published on one port from this range, on 127.0.0.1 only.
  ports: { from: 41810, to: 41899 },
  memory: "4G",
  cpus: 2,
  screen: { width: 1024, height: 640 },
  paths: {
    home,
    list: `${home}/computers.json`,
    profiles: `${home}/profiles`,
    recordings: `${home}/recordings`,
    // One folder shared by every computer: files put here show up inside as ~/Uploads, for a site's upload button.
    uploads: `${home}/uploads`,
    // The tabs quick actions opened (ids and urls), so `close` only ever closes those.
    quickState: `${home}/quick-state.json`,
  },
  /** Where the uploads folder is inside a computer (Firefox runs as `user`). */
  uploadsInside: "/home/user/Uploads",
} as const;

/** Computers are named computer-<8 hex>. Only names of that shape ever reach `container`, so nothing here can touch
 * another container on this Mac. */
export const COMPUTER_ID = /^computer-[0-9a-f]{8}$/;

export const assertId = (id: string): string => {
  if (!COMPUTER_ID.test(id)) throw new Error(`Not a computer id: ${id}`);
  return id;
};
