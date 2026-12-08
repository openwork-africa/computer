// The registry: every quick-action plugin, by name. Adding a site = add plugins/<name>.ts and one line here.
import type { QuickPlugin } from "../quick.ts";
import { LINKEDIN } from "./linkedin.ts";
import { X } from "./x.ts";

export const plugins = { x: X, linkedin: LINKEDIN } as const satisfies Record<string, QuickPlugin>;
export type PluginName = keyof typeof plugins;
