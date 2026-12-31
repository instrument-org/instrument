# Studio wireframe kit

This folder builds and checks pages of frames for the `wireframe` skill and makes them look like Studio. The skill's `SKILL.md` has the part format, the marks and the rules for titles and notes. That file and this one are all a first page needs: don't read component source, the kit's source, older wireframes or the whole of `REFERENCE.md` to get started.

## Where a frame starts

Choose per frame, and mix them freely on a page.

- **Gray boxes**, for a question of structure or flow, and for any part of a screen the proposal isn't about: `box` and `bars`, inside `card` or a plain bordered `div`.
- **A snapshot** of Studio as it runs, edited by name, for a frame judged by how it sits in a real screen: `snap(state, edit)`. [`SNAPSHOTS.md`](SNAPSHOTS.md) is a short read and has the list of states. Use one for a current-design frame that needs the real look, and for a screen whose look is finished and being kept.
- **The kit's pieces**, for something new in Studio's look: `appWindow` draws the window as it is now (the sidebar, the tab group up as one card per side, the side panel), with `chatSide`, `pageSide`, `filesSide` and `newTabSide` filling a side. There is no rail, window tab bar or chat list column; a page that draws one is drawing the old app. The rest: `win`, `card`, `composer`, `bar`, `chip`, `pill`, `crop`, and a function per surface. Look one up with `node .agents/wireframe-kit/piece.mjs appWindow chatSide menu`: its arguments with their defaults and a working call. A word (`"side panel"`) lists the pieces about it. The kit's surfaces lag the app, so take today's screen from a snapshot.

## Build and check

```bash
node .agents/wireframe-kit/build.mjs <part>.frames.html <page>.html
node .agents/wireframe-kit/check.mjs <page>.html            # one picture of the grid, marks on, to the temp folder
node .agents/wireframe-kit/check.mjs <page>.html --frame 3,5-7  # those frames at true size, small ones stacked in one picture
```

- The build prints a FAIL line with the part's line for each problem and writes the page either way, with an error tile where a frame failed.
- [`check.mjs`](check.mjs) opens the page in a downloaded headless Chromium (never the Chrome in Applications), prints what the picture is too small to settle, and stands in for the skill's browser-tool check. Reach for `--frame` only when a line needs a closer look, and name every frame you want in one run: it opens the page once, and its last line has each picture's path.
- Both read the skill from `~/.claude/skills/wireframe`, or from `WIREFRAME_SKILL_DIR`.

## Rules

- **Invent nothing around the proposal.** A control, menu item or panel you haven't seen in the app is a gray box or left out.
- **Copy is short and real**: the app's own words for its controls, and the "UI copy" section of the repo's `CLAUDE.md` for new ones. No taglines or blurbs inside a frame; a zero state is a line.
- **One scenario.** Invented data is the kit's help desk pricing chat (`pricing(stage)`, `ROWS`, `FILES`, `SITES`; REFERENCE.md, `scenario.js`), and the `source` line says it is invented. Home folders are `mac-user`.
- **A menu opens from its control.** Put `anchor("name")` in the class of the button or row that opens it and pass `anchor: "name"` to `menu`, `popover`, `tooltip` or the kit's own menus: it then sits 4px off that control however the frame is laid out. Never guess a control's place in window pixels: `left` and `top` are only for a menu that opens at the pointer (`free: true`). `check.mjs` names a menu that touches nothing.
- **Pass pieces in.** Every kit function takes HTML where a proposal puts its own thing (`tabs`, `rows`, `over`, `body`, `head`, `foot`, `lead`, `right`); don't `.replace()` its output. A part may define a helper under any kit name; only `meta` and `frame` are taken.
- **Today's app from the kit, not from older parts.** Draw the sidebar, the side panel and their rows with `sidebar`, `sidePanel` and their pieces (`panelAddRow` for an add row), and change only what the proposal changes. A helper copied from an older part keeps the app as it was then: a bell at the sidebar's foot, a dashed add row. The build prints a WARN line when a frame draws one of those.
- **The app icon is `brandMark(size)`, as it comes.** It has the icon's own outline, the soft corner of an App Store icon, which is rounder than any `rounded-*` gives. Never clip or round it, never draw a rounded square to stand in for it, and shadow it with `drop-shadow-*`, not `shadow-*`. In the app that is `BrandMark`.
- **Classes whole, icons as the app weighs them.** `bg-${tone}-500` draws nothing. `ph ph-lock` is the bold weight the app's icons take; `ph ph-fill ph-lock` is filled and `ph ph-regular ph-lock` the thin one, for the few places the app uses them. A kit function takes the bare name (`icon: "lock"`). Outside a window, set `text-foreground` and a ground, or the frame takes the reader's theme. `win(body, { dark: true })` is the dark one.
- **Names** start with the surface, as the skill says, so versions sort together (_Chat: shared project_): Sidebar, Tab group, Chat, Composer, New tab, Page, Files, Side panel, Project, Command menu, Apps, Release notes, Settings, Send feedback, Help, Setup; outside the window, Desktop, Menu bar, Dock, Notification, Finder, Website, Email.
- **Never commit a wireframe.** Pages and parts live outside the repository, wherever your own setup keeps them. A decision one settled belongs in the plan's prose or a decision record.

## When you need more

- [`REFERENCE.md`](REFERENCE.md): every kit file and function, by surface. `piece.mjs` prints one function's line.
- [`baseline.js`](baseline.js): one frame per surface the kit has, each a working call to copy.
- [`PROTOTYPE.md`](PROTOTYPE.md): one live screen instead of frames, and replaying a chat from its records in a design.
- [`MAINTAINING.md`](MAINTAINING.md): measuring the kit against the running app, and adding to or correcting it.
