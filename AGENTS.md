# For agents

To use Computer (drive the person's signed-in Firefox), read [skills/computer/SKILL.md](skills/computer/SKILL.md).

To work on this repo: `bun install`, `bun test`, `bun run typecheck`. The layout is in the README under
[Develop](README.md#develop). `src/sdk.ts` is the one API that the CLI and the server both use: add behaviour there,
then a line in the command table of `src/cli.ts` and, if the page needs it, `src/server.ts`.

Quick actions live in `src/quick.ts` and `src/plugins/` (one table per site, registered in `src/plugins/index.ts`). They are the
preferred way for agents to read social sites: `computer x search "…" --json`, `computer x read --json`, then `computer x close`.
`computer x article --title "…" --body FILE.md [--cover IMAGE]` makes an X Article draft (never published by it); `computer linkedin article …` does the same for a LinkedIn article, `computer linkedin scheduled` lists the scheduled posts and their last date and time (UTC), and `computer linkedin article-schedule <draft url> --at "YYYY-MM-DD HH:MM" --confirm` schedules one. They are read-only unless `--confirm` is passed; pass it only when the person asked for that exact action. See
[Quick actions](README.md#quick-actions).
