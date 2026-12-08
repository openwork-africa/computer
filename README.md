<p align="center"><img src="docs/banner.png" alt="Computer" width="700"></p>

A Firefox that stays signed in, in a small Linux VM on your Mac, that you and your agents can drive.
**[worklyn.com/computer](https://worklyn.com/computer)**

![The Computer page: Firefox running in a VM on this Mac, with Paste, Copy, Record and Save](docs/hero.jpg)

- **Signed in, for good.** Each computer keeps its own Firefox profile on your Mac. Sign in once, press Save, and
  it comes back with its sign-ins and tabs. Sites see your own IP, so there are fewer sign-in checks than from a cloud
  browser.
- **Yours to watch.** The page shows the screen live. ⌘C, ⌘V and ⌘A work in it, and copy and paste go both ways.
- **Agents can drive it.** `screenshot`, `click`, `type`, `key`, tabs and more, from the command line or TypeScript.
- **Record, then hand over.** Press Record, do a task, and Finish. Each step is saved with a screenshot as a list an
  agent can read and follow. Passwords are never recorded.

Each computer is its own lightweight VM ([Apple's `container`](https://github.com/apple/container)), not a process
sharing your Mac.

## Install

You need a Mac with Apple silicon (an M1 or later:  → About This Mac shows "Chip: Apple M…") on macOS 26 or later.

1. Install Apple's `container`. On its [releases page](https://github.com/apple/container/releases), download
   `container-<version>-installer-signed.pkg` and open it.
2. Open **Terminal** (⌘Space, type Terminal) and paste:

   ```sh
   curl -fsSL https://github.com/openwork-africa/computer/releases/latest/download/install.sh | sh
   ```

   It installs the `computer` command. If it says the folder is not on your PATH, paste the line it prints, too.
   Run the same install line again any time to update.

## Use it

```sh
computer serve
```

1. Leave that Terminal window open (it is the page's server). Open **http://127.0.0.1:41800** in your browser.
2. Press **Start**. The very first start builds the computer (Debian and Firefox; a few minutes, once). After that a
   computer starts in about 7 seconds.
3. Click into the screen, go to a site, and sign in as you would anywhere. Tick "stay signed in" where a site offers
   it.
4. Leave it running while you or an agent use it. Press **Save** when you are done for the day: it shuts the computer
   down and keeps its sign-ins and tabs. **Resume** brings it back.

The **ⓘ** button lists your computers and recordings. A computer uses up to 2 GB of memory while it runs and none
while saved.

## For agents

Paste this to your agent (Claude Code, Codex, Cursor or any agent that can run commands and view images):

```text
Add the Computer skill: download
https://raw.githubusercontent.com/openwork-africa/computer/main/skills/computer/SKILL.md
and save it as ~/.claude/skills/computer/SKILL.md (or wherever your skills or rules live). Then read it, and use
my Computer whenever I ask you to do something on a website as me.
```

[The skill](skills/computer/SKILL.md) teaches the loop: **look, act, look again**.

```sh
computer list                          # each line: <id>  <state>  <label>; one must be "running"
computer screenshot /tmp/screen.png    # look: a 1024x640 PNG; its pixels are click coordinates
computer click 512 300                 # act
computer type "hello"                  # into whatever is focused (click the field first)
computer key enter                     # also: escape, tab, ctrl+l, pagedown, ctrl+shift+t…
computer open https://example.com      # go to an address (--new-tab for a new tab)
computer tabs                          # open tabs; * marks the one in front
computer tab mail                      # bring a tab forward by part of its title or address
computer title                         # the page's title, as text (also: computer url)
computer logs                          # the sites' console errors, when a page misbehaves
computer upload ~/Pictures/beach.jpg   # into the computer's ~/Uploads, for a site's upload button
computer help                          # every command
```

The skill also says when to stop and ask: before passwords, payments, sending, or deleting. It also covers following a
task someone [recorded](#recordings).

The same in TypeScript ([`src/sdk.ts`](src/sdk.ts)) is below.

```ts
import { Computer } from "./src/sdk.ts"; // from a clone of this repo, run with Bun

const pc = await Computer.connect();      // the running one, or Computer.connect("computer-1234abcd")
await pc.open("https://example.com");
await pc.leftClick(512, 300);
await pc.write("hello");
await pc.press("enter");
await Bun.write("screen.png", await pc.screenshot());
await pc.switchTab("mail");
const file = await pc.upload("~/Pictures/beach.jpg"); // "/home/user/Uploads/beach.jpg", for the upload dialog
await pc.save();                          // shut down, keeping sign-ins and tabs
```

| | |
|---|---|
| Computers | `Computer.create(label?)`, `Computer.connect(id?)`, `Computer.list()`, `save()`, `resume()`, `kill()` |
| Screen | `screenshot()`, `getScreenSize()`, `getCursorPosition()`, `getWindowTitle()` |
| Mouse | `leftClick(x, y)`, `doubleClick`, `rightClick`, `middleClick`, `moveMouse`, `drag(from, to)`, `scroll(dir, n)` |
| Keyboard | `write(text)`, `press("ctrl+l")`, `press(["ctrl", "shift", "t"])` |
| Browser | `open(url, { newTab })`, `getUrl()`, `tabs()`, `switchTab(n \| text)`, `newTab`, `nextTab`, `prevTab`, `closeTab` |
| Clipboard | `getClipboard()`, `setClipboard(text)`, `copy()` |
| Files | `upload(path \| bytes, name?)`: into the shared uploads folder; returns the path inside the computer |
| Quick actions | `quick("x")`: `search`, `read`, `replies`, `research`, `close`… (see [Quick actions](#quick-actions)) |
| Recording | `record.start()`, `record.note(text)`, `record.finish(name)`, `record.status()`, `record.discard()` |

## Quick actions

Quick actions are named verbs that drive a website through its **own keyboard shortcuts** (on X, `?` opens the list), so they
keep working when the layout changes. They read a page the way a person would: Ctrl+A, Ctrl+C, then parse the copied text.
Nothing is clicked. A site is a plugin in [`src/plugins/`](src/plugins); today: `x` and `linkedin`.

```sh
computer plugins                                       # the plugins and their verbs
computer x search "open source" --latest --limit 10    # a new tab on the search; parsed posts
computer x open https://x.com/example_user/status/1 && computer x read --json && computer x close
computer x research https://x.com/example_user/status/1 --out plugins/x/research/example.md
```

```ts
const x = pc.quick("x");
const posts = await x.search("open source", { latest: true, limit: 10 });
const post = await x.read();
const replies = await x.replies({ limit: 5 });
await x.close();
await x.like({ confirm: true });   // write verbs throw Refused without { confirm: true }
```

Verbs, the same on every plugin:

| verb | does |
|---|---|
| `shortcuts` | press the site's help key, copy its shortcut list, print it |
| `open <url>` | open a url in a new tab (ours) |
| `search "<query>" [--latest] [--limit N]` | a new tab on the search; posts `[{handle, name, age, text, url}]` (`url` is null: copied text has no links), up to N (default 10) |
| `feed [--limit N]` | the same for the page in front; `go <where> --limit N` also returns posts |
| `go <where>` | the site's own go-to sequences (X: home, explore, notifications, bookmarks…) |
| `next` / `prev` | the site's next and previous post keys |
| `read` | the current post: url, author, handle, text, quoted, postedAt, views, replies, reposts, likes, bookmarks |
| `replies [--limit N]` / `quotes` | scroll with PageDown, dedupe, drop ads |
| `research <url> [--out FILE]` | post, replies and quotes as a markdown dossier, verbatim |
| `scheduled` | sites with a queue (LinkedIn): every scheduled post with its date and time, and the **last** one; prints `{count, latest, posts}` |
| `close` | close the tabs these actions opened; prints `{closed, skipped}` |
| `like`, `repost`, `bookmark`, `reply "<text>"` (`comment "<text>"` on LinkedIn), `post "<text>"` | **write verbs: refused without `--confirm`** |
| `article --title "T" --body FILE.md [--cover IMAGE]` | X Articles: a new **draft** (nothing is public); prints `{draft, title, words, cover}` |
| `article-schedule <draft url> --at "YYYY-MM-DD HH:MM" [--caption TEXT \| --caption-file FILE] [--dry-run]` | sites that can (LinkedIn): schedule the draft (the site's own clock: UTC on the computer); **refused without `--confirm`**; `--dry-run` does every step but the final button and needs no `--confirm` |
| `article-publish <draft url>`, `article-delete <draft url>` | **refused without `--confirm`**; publish is public, delete cannot be undone |

Flags: `--json`, `--confirm`, `--latest`, `--limit N`, `--out FILE`, `--title`, `--body`, `--cover`, `--at`; `--id computer-xxxxxxxx` goes before the plugin name.

Counts that the copied text lacks (replies, reposts, likes, bookmarks) need a way to read the screen, which a computer does not
have. They are `null` unless a plugin supplies the optional `readMetrics`; views come from the copied text. Nothing is guessed.

**Articles** (X, `x.com/compose/articles`). The body is markdown, rendered to HTML ([`src/markdown.ts`](src/markdown.ts)), put on the
computer's clipboard as `text/html` and pasted with Ctrl+V, so headings, bold, italic, links, lists and quotes arrive as rich text.
X has two heading levels: `#` is Heading, `##` and deeper are Subheading. Images in the markdown are dropped; `--cover` takes a file
on this Mac (X recommends 5:2). Nothing is clicked by position: a step finds a visible text with the browser's find bar (Ctrl+F,
Return, Escape keeps it selected) and reaches the control beside it with Tab / Shift+Tab. The labels it relies on are in the `articles`
table of [`src/plugins/x.ts`](src/plugins/x.ts):

- the Articles page's empty state "create a new Article": Tab is the **Write** button; the editor url is `/compose/articles/edit/<id>`
- "Add a cover": Shift+Tab is its button (Enter opens the file dialog: Ctrl+L, the path, Enter); Tab is the **title** field; Enter in the title goes to the body
- the editor header, anchored on "Preview": Tab is **Publish**, three Tabs the "..." menu (Delete Article, then a dialog that opens on Cancel)
- the status line "Draft · N words · Saved"

`article-publish` has not been run live (a draft is as far as it was tested); its confirmation step is assumed to open like the delete
dialog. An account without Articles stops at the first step with an error. Never run these on a draft you did not make.

**LinkedIn** (`src/plugins/linkedin.ts`)

LinkedIn has no keyboard-shortcut panel, so the article steps are the find bar plus Tab / Shift+Tab, and every step that activates a control reads the screen by OCR first (needs `brew install tesseract` on this Mac) (`shortcuts` lists these paths without
touching the computer). Rule of thumb: after `Session.anchor(text)`, Shift+Tab is the button that holds the whole label, Tab the control after
it; a partial label (`Scheduled (` of `Scheduled (10)`) counts as inside its button, so Tab is the control after that button. Dates and
times are UTC: the computer's clock is UTC and LinkedIn shows it as is (its next free slot read 8:00 AM when the clock said 08:0x).

    computer linkedin scheduled [--json]        # the queue and its LAST post, date and time
    computer linkedin feed --limit 5            # home; search "<q>" [--latest]; go home|network|jobs|messaging|notifications|profile|activity
    computer linkedin article --title "T" --body FILE.md --cover IMAGE    # a DRAFT; prints {draft, title, words, cover}
    computer linkedin article-schedule <draft url> --at "2026-12-20 09:00" [--caption TEXT | --caption-file FILE] --confirm
    computer linkedin article-schedule <draft url> --at "2026-12-20 09:00" --dry-run   # every step, stops before the final Schedule button; needs no --confirm
    computer linkedin article-publish <draft url> [--caption TEXT | --caption-file FILE] --confirm | article-delete <draft url> --confirm
    computer linkedin post "<text>" --confirm | comment "<text>" --confirm | like --confirm

Posts (feed, search) are the text after each "Feed post" line: author (the line after "View <name>'s profile", skipping a reactor's
"... likes this"), age ("16h", "2d"), text; counts and the sidebar are dropped; `handle` is the display name (LinkedIn has none).
`quotes` finds nothing (LinkedIn has no quotes page); `read`/`replies` use the same parser on a post page and were not run live.

Labels and key paths relied on (change them in `src/plugins/linkedin.ts` if LinkedIn changes one):

- Scheduled posts (`scheduled`, read-only): feed, **"Start a post" clicked where OCR reads it** (the composer is `/sharing/compose`), then the footer's **clock**, clicked
  on its count (the one bare number low and right: "10"), then the dialog "Schedule post | Scheduled (N)": the "Scheduled" word is clicked (N is read by OCR). The list is scrolled
  with the mouse wheel over it and copied (Ctrl+A, Ctrl+C); **nothing in the list is ever clicked** (a click opens the post for editing). Escape (checked against "Discard changes" /
  "Save as draft" first) steps back to the composer and closes it. Entries read "Posting Thu, Dec 17, 2026 at 9:00 AM" + "Feed post" + text.
- Pressing rule: nothing presses Return or Space in a dialog that has Publish, Post or Schedule. A control is activated only by a click where OCR just read its label (an icon with no label,
  the article dialog's clock, by a fixed offset from the "Publish" word read at 70% zoom); no label, or two, and the step stops with an error and presses nothing.
- Article editor `linkedin.com/article/new/`: anchor "Upload from computer" (Shift+Tab = the cover button, Enter: file dialog, Ctrl+L, the path, Enter),
  dialog "Add cover image or video": anchor it, 4 Tabs = **Next** (Edit, thumbnail, Delete, Next). The draft url `/article/edit/<id>/` exists from
  the cover on, which is why the cover goes first (the first save of a draft without one re-renders the editor and loses the body).
- Title and body: anchor "Advertise" (nav), then "Manage" (first match), Tab x5 = **title** (Next, cover Edit, cover Delete, caption, title), type, Tab = **body**,
  paste. Headings: `#` and `##` both arrive (`#` larger); lists, bold, italic, quote and links arrive. The title field is not in the copied text; the body is.
- Saved: status pill "Draft - saved" (copied text). The page is copied from the top bar (`Session.copyAbove`: anchor "Advertise", Shift+Tab, Ctrl+A, Ctrl+C) because the
  editor keeps focus in its title or body, and Ctrl+A there copies only that field.
- Header, anchored on "Manage" (Shift+Tab = its button; Tab = **Next**). "Manage" menu: Preview, Duplicate as draft, Settings, **Drafts** (4 Tabs), Scheduled, Published.
  The search for "Manage" is made from the top bar ("Advertise" first) because a body can contain "management" and a find goes on from the caret.
- Delete: Manage -> Drafts (a dialog over the editor, `/article/manage/drafts/`); row r is found with "Last modified on" (r-th match), Tab = its "..." (Enter), menu
  Delete / Edit / Duplicate as draft. Each row is first opened with Edit and the tab's url compared with the draft's id (the list shows no address the computer can read);
  only that row is then deleted (Tab = Delete, Enter, the confirmation opens on "Not now": Tab, Enter; the toast "Your draft was deleted."). A draft just made is row 0.
- "Next" (the header's, clicked where OCR reads it) opens the announcement post ("Post to Anyone + Subscribers": the article also goes to the newsletter's subscribers). It can take 30 s+
  to load (a spinner first); the dialog's text cannot be copied, so it is read by OCR. `--caption` / `--caption-file` fill its text field (found by its "Tell your network" placeholder) before
  scheduling or publishing. Ctrl+minus x3 (70%) brings the footer (clock, Publish / Schedule) on the 640px screen; zoom is reset with Ctrl+0 afterwards.
- `article-schedule`: the clock (found from the "Publish" word) opens "Schedule post"; **typing in the Date field does not take**, so the field is clicked, the calendar opens, and the day is
  clicked (OCR; only the month the calendar opens on can be picked); the Time field is typed into (or its option clicked); the line above must read "<Weekday>, <Mon> <d>, <h:mm AM/PM>";
  its Next returns to the first dialog, which must say "Posting <Weekday>, <Mon> <d> at <h:mm AM/PM>" before the footer's "Schedule" is clicked; then the tab goes to `/article/new/`.
  `--dry-run` stops at that check. **Not run live** (a test draft was never taken past the dialog's footer): the steps are covered by unit tests with a scripted screen; the Time field's
  behaviour (text or list) and the Date field's offset below its label are from the hand description, not yet observed.
- `article-publish`: the footer's "Publish", found by OCR (the one such word low in the dialog), is clicked. **Do not run it on anything real while testing.**

Flaky: LinkedIn sometimes stays on its splash screen (the verbs reload once); the screen is 1024x640
(the header scrolls out of view as soon as the editor focuses its body). `post`, `comment` and `like` were not run live (Ctrl+Enter is assumed to send).

**Safety**

- Read-only by default. A write verb without `--confirm` prints what it would do and exits with code 3, without touching the
  computer. Use write verbs only when the person asked for that exact action.
- `close` only closes tabs the actions opened. Each such tab is recorded (in `quick-state.json` under `COMPUTER_HOME`) with its
  id and every exact url it was opened or navigated to. Tab positions shift whenever any tab closes, so `close` re-lists the tabs
  every round, switches to the candidate, re-reads the tab in front and presses Ctrl+W only if its url is in the recorded set
  ([`src/guard.ts`](src/guard.ts), tested in `test/guard.test.ts` with a fake tab list). Anything else is skipped and reported.
- Nothing is typed into a tab the actions did not open.

**Add a plugin**

1. Open the site's shortcut panel and note the keys for help, search, next, prev, like, repost, bookmark, reply, post and send, and its go-to sequences.
2. Copy `src/plugins/x.ts` to `src/plugins/<name>.ts` (for a site with no shortcuts, `src/plugins/linkedin.ts` shows the find-bar and Tab way); keep the one `definePlugin({...})` object: `name`, `description`, `origin`, `home`, `keys`, `go`, `ready`, `searchUrl`, `quotesUrl`, `endMarker`.
3. Write the parsers for the text that Ctrl+A, Ctrl+C copies from that site: `parseShortcuts`, `parsePost`, `parseReplies`, `parseQuotes`, `parseFeed`. `readMetrics` is optional.
4. Register it in `src/plugins/index.ts`. `computer <name> <verb>` and `pc.quick("<name>")` now work, with the same verbs and guards.
5. Unit-test the parsers against copied-page text you write yourself (see `test/x-plugin.test.ts`), then try the read verbs live. Never try write verbs with `--confirm` on a real account.

## Recordings

Press **Record** in the page and do the task. Type a note whenever the reason matters ("only jobs from this week").
Then name it and press **Finish**. The recording is saved in `~/.openwork-computer/recordings/<name>/`:

```
steps.md      # one line per step, written for an agent to read
steps.json    # the same, with each element's label, selector and screen position
0001.jpg …    # the screen as each step was done
```

```
1. Clicked search field "Search Wikipedia" at 512,590 on www.wikipedia.org (0001.jpg)
2. Typed "Nairobi" into search field "Search Wikipedia" (0002.jpg)
3. Pressed Enter in search field "Search Wikipedia" (0003.jpg)
4. Page opened (form_submit): https://en.wikipedia.org/wiki/Nairobi (0004.jpg)
5. Note from the person recording: open the first result (0005.jpg)
```

## Where things are kept

Everything is in `~/.openwork-computer/`, which only your Mac user can read. Set `COMPUTER_HOME` to move it.

| | |
|---|---|
| `profiles/<id>/` | Each computer's Firefox profile. **It holds live sign-ins: treat it like a password.** |
| `recordings/` | Your recordings |
| `uploads/` | Files for sites' upload buttons. Every computer sees this folder as `~/Uploads` |
| `computers.json` | The list of computers |
| `app/` | The installed app |

**Security.** The page and every screen listen on 127.0.0.1 only, and each boot sets a new screen password. Only the
page itself can call its API, so other websites cannot. Each VM sees only its own profile folder, and the shared `uploads/`.

## When something is off

| | |
|---|---|
| `container: …` errors | Check that `container` is installed and run `container system start` |
| Port 41800 in use | `PORT=41900 computer serve` |
| "No computer is running" | Start one in the page or with `computer create`; resume a saved one from the ⓘ list or with `computer --id <id> resume` |
| The screen is black or frozen | Reload the page; the computer keeps running |
| A site's button stays grey, or sign-in goes nowhere | `computer logs` shows the site's errors. Reloading the site's tab often clears a failed check |
| Signed out after Save | That site's sign-in did not ask to be remembered. Tick "stay signed in" or "remember me" when signing in |

**Remove everything:** delete your computers in the page, then `rm -rf ~/.openwork-computer ~/.local/bin/computer`.

## Develop

```sh
git clone https://github.com/openwork-africa/computer && cd computer
bun install
bun run start          # builds the page, then serves it like `computer serve`
bun run dev            # the server, with the page on Vite at http://localhost:5173
bun test
bun run typecheck
bun run image          # rebuild the VM image after changing image/ (saved computers pick it up on Resume)
bun run release        # the binary and tarball that install.sh downloads
```

A `v*` tag publishes a release ([`.github/workflows/release.yml`](.github/workflows/release.yml)).

```
web/ (React)  ──HTTP──▶  src/server.ts  ──▶  src/sdk.ts ──▶ ComputerService · RecordingService · Desktop
   │                                                              │
   └──── noVNC websocket ────────────────────────────▶  container VM (image/): Xvfb · openbox · Firefox
                                                         x11vnc → websockify :6080 · recorder add-on
```

| Path | What it is |
|---|---|
| `src/runtime.ts` | Adapter over the `container` command line; every computer name is checked first |
| `src/computers.ts` | Facade for making, saving, resuming and deleting computers |
| `src/desktop.ts` | What can be done on a running screen (xdotool, ImageMagick, xclip) |
| `src/recordings.ts` | Recording, with one narrator per kind of step (Strategy) |
| `src/quick.ts`, `src/guard.ts`, `src/markdown.ts`, `src/plugins/` | Quick actions: the plugin interface, shared verbs, session, close guard, markdown for rich-text paste; one table per site |
| `src/sdk.ts` | `Computer`: the public API, used by the CLI and the server alike |
| `src/cli.ts`, `src/server.ts` | Command tables: one entry per command or route |
| `image/` | The VM: Debian, Firefox, the boot script and the recorder add-on |
| `web/` | The page: Vite, React 19, Tailwind 4 and [Wirekyt UI](https://ui.wirekyt.com) |

## License

MIT. noVNC is MPL-2.0; Firefox is Mozilla's.
