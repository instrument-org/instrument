// ---- Settings ---------------------------------------------------------------------
// Settings as a page in a tab (settings-page.tsx, use-settings-tabs.ts, settings-tab-icons.ts,
// field-keys.tsx, tab-location-row.tsx), filling a group's side card: the 40px row (the
// sidebar toggle, bare back and forward, the gear and "Settings / <page>", the star, then
// + and Show Side Panel), a 176px column of the search and the pages in ruled groups, and
// the page in a 720px column, its title over sections of white cards.
// Measured 2026-12-08 off settings (General). The other pages are measured from their
// components, which no state reaches: general-section.tsx, providers-section.tsx,
// instrument-account-card.tsx, plan-accounts-card.tsx, chatgpt-account-card.tsx,
// claude-account-card.tsx, grok-account-card.tsx, permissions-section.tsx, folder-row.tsx,
// memory-section.tsx.

/** The pages in the column's groups (use-settings-tabs.ts), each [name, icon]; Developer joins the last group in developer mode. */
const SETTINGS_GROUPS = [
  [
    ["General", "faders-horizontal"],
    ["Dictation", "microphone"],
  ],
  [
    ["Account", "user-circle"],
    ["AI providers", "cpu"],
    ["Apps", "shapes"],
    ["Memory", "fingerprint"],
    ["Skills", "cube"],
  ],
  [
    ["Permissions", "shield-check"],
    ["History", "clock-counter-clockwise"],
    ["Storage", "hard-drives"],
  ],
  [
    ["Support", "question"],
    ["About", "info"],
  ],
];

/**
 * Settings as a side (pass it as appWindow's `body`): `on` is the page shown and named
 * in the row, `body` what it shows (settingsGeneral() and the others below, or a
 * proposal's own), `dev` adds Developer in its blue, `search` types into the search,
 * `extra` adds pages a proposal brings as [name, icon] to the last group. `toggle`
 * false leaves the sidebar toggle out; `panel` takes Show Side Panel away while the
 * panel shows.
 */
const settingsSide = ({ on = "General", body, dev = false, search = "", extra = [], toggle = true, panel = false } = {}) => {
  const groups = SETTINGS_GROUPS.map((g, i) => (i === SETTINGS_GROUPS.length - 1 ? [...g, ...extra, ...(dev ? [["Developer", "wrench"]] : [])] : g));
  const row = `
    <div class="flex h-10 shrink-0 items-center gap-1.5 bg-background pr-1.5">
      ${toggle ? `<span class="flex shrink-0 items-center pr-1 pl-1.5">${sidebarToggle}</span>` : `<span class="w-1.5"></span>`}
      <span class="flex shrink-0 items-center gap-0.5">${headGlyph("arrow-left")}${headGlyph("arrow-right", { dim: true })}</span>
      <span class="flex h-8 shrink-0 items-center gap-1.5 px-1 text-sm"><i class="ph ph-gear text-[16px] text-muted-foreground"></i><span class="-mx-1 flex items-center"><span class="px-1 py-0.5 text-muted-foreground">Settings</span><span class="mx-0.5 text-foreground/30">/</span><span class="px-1 font-medium">${on}</span></span></span>
      ${headGlyph("star")}
      <span class="flex-1"></span>
      <span class="flex shrink-0 items-center gap-0.5">${headGlyph("plus")}${panel ? "" : panelToggle}</span>
    </div>`;
  const field = `<div class="relative flex h-8 shrink-0 items-center gap-2 rounded-lg bg-linear-to-b from-white to-[#fafaf9] pr-2 pl-2.5 text-sm shadow-sm"><i class="ph ph-magnifying-glass text-[16px] text-muted-foreground"></i><span class="min-w-0 flex-1 truncate ${search ? "text-foreground" : "text-muted-foreground"}">${search || "Search"}</span>${search ? "" : `<span class="inline-flex h-4.5 items-center rounded-[4px] bg-foreground/[0.04] px-1 text-[11px] font-medium text-muted-foreground ring-1 ring-foreground/[0.06]">⌘F</span>`}</div>`;
  const nav = groups
    .map((g) =>
      g
        .map(
          ([name, icon]) =>
            `<div class="flex h-8 items-center gap-2 rounded-lg px-2 text-sm ${name === on ? "bg-foreground/8 font-medium" : ""} ${name === "Developer" ? "text-blue-600" : ""}"><i class="ph ph-${icon} text-[16px]"></i>${name}</div>`,
        )
        .join(""),
    )
    .join(`<div class="mx-2 my-1.5 h-px bg-border"></div>`);
  return `
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    ${row}
    <div class="flex min-h-0 flex-1 bg-background">
      <div class="flex w-44 shrink-0 flex-col gap-2 border-r border-border/60 px-3 py-3">${field}<div class="flex flex-col gap-0.5">${nav}</div></div>
      <div class="min-w-0 flex-1 overflow-hidden"><div class="mx-auto flex max-w-4xl flex-col gap-4 p-6">${body ?? settingsGeneral()}</div></div>
    </div>
  </div>`;
};

/** A page's head (the h3 every section draws first): its name, and under it what it is for where the page has a line. */
const settingsHead = (title, line = "") =>
  `<div class="space-y-1.5"><div class="text-base font-semibold">${title}</div>${line ? `<p class="text-sm text-muted-foreground">${line}</p>` : ""}</div>`;

/** A section (SettingsSection): its label, 14px medium and muted, with `right` (buttons) at its end, over `inner` (settingsCard). `tight` sets them 8px apart, as Permissions does. */
const settingsSection = (label, inner, { right = "", tight = false } = {}) =>
  `<div class="${tight ? "space-y-2" : "space-y-3"}"><div class="flex min-h-5 items-center justify-between gap-2"><span class="text-sm font-medium text-muted-foreground">${label}</span>${right ? `<span class="flex shrink-0 gap-2">${right}</span>` : ""}</div>${inner}</div>`;

/** A white card (ui/card.tsx with p-4) of rows 20px apart (`apart` for 40px, as the cards of switch rows are), or a list of hairline-divided rows on a bordered ground with `divided`, as Permissions draws its places. */
const settingsCard = (rows, { divided = false, apart = false } = {}) =>
  divided
    ? `<div class="divide-y divide-border overflow-hidden rounded-lg border border-border">${rows.join("")}</div>`
    : `<div class="flex flex-col ${apart ? "gap-10" : "gap-5"} rounded-xl bg-card p-4 text-card-foreground shadow-sm">${rows.join("")}</div>`;

/**
 * A row in a card: an optional `icon` (a Phosphor name drawn in a 36px brand tile with
 * `tile`, else on a 28px muted tile as Permissions' places are, or finished HTML), its
 * `title` over its `line`, and `end` at the right (a button, a toggle, a selectBox).
 * `top` sets the end against the title, as a switch row does. `divided` rows pad
 * themselves 12px, as the rows of a divided card do.
 */
const settingsRow = ({ title, line = "", icon = "", tile = false, end = "", top = false, divided = false, dim = false } = {}) => {
  const ico = !icon
    ? ""
    : icon.startsWith("<")
      ? `<span class="flex w-7 shrink-0 justify-center">${icon}</span>`
      : tile
        ? `<span class="grid size-9 shrink-0 place-items-center rounded-[10px] bg-brand-600 text-white"><i class="ph ph-${icon} text-[20px]"></i></span>`
        : `<span class="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><i class="ph ph-${icon} text-[16px]"></i></span>`;
  return `<div class="flex ${top ? "items-start" : "items-center"} ${divided ? "gap-3 p-3" : tile ? "gap-3.5" : "justify-between gap-4"} ${dim ? "opacity-50" : ""}">${ico}<div class="min-w-0 flex-1 ${top ? "space-y-1" : "space-y-0.5"}"><div class="text-sm ${divided ? "" : top ? "font-medium" : "leading-none font-medium"}">${title}</div>${line ? `<div class="truncate text-xs text-muted-foreground">${line}</div>` : ""}</div>${end}</div>`;
};

/** The zoom stepper General draws: −, the percent, +, on a raised white ground. */
const zoomStepper = (pct = 100) =>
  `<span class="inline-flex h-9 shrink-0 items-stretch divide-x divide-border overflow-hidden rounded-lg bg-card text-sm shadow-sm"><span class="grid w-9 place-items-center text-muted-foreground"><i class="ph ph-minus text-[14px]"></i></span><span class="grid min-w-12 place-items-center px-2 font-medium tabular-nums">${pct}%</span><span class="grid w-9 place-items-center text-muted-foreground"><i class="ph ph-plus text-[14px]"></i></span></span>`;

/** General as built: Interface, Browser, Notifications, Chats. `notify` draws notifications once allowed (no Allow button). */
const settingsGeneral = ({ notify = false } = {}) =>
  settingsHead("General") +
  settingsSection(
    "Interface",
    settingsCard([
      settingsRow({ title: "Theme", line: "Choose your preferred color scheme.", end: selectBox("Light", { icon: "sun" }) }),
      settingsRow({ title: "Zoom", line: "Scale the app. Websites have their own zoom.", end: zoomStepper() }),
    ]),
  ) +
  settingsSection(
    "Browser",
    settingsCard([
      settingsRow({ title: "Search engine", line: "Words you type in the address field are searched here.", end: selectBox("Google") }),
      settingsRow({ title: "Suggest searches", line: "What you type in the address field goes to Google as you type, so it can suggest searches.", end: toggle(true) }),
    ]),
  ) +
  settingsSection(
    "Notifications",
    (notify ? "" : settingsCard([settingsRow({ icon: "bell-simple", tile: true, title: "Notify when tasks finish", line: "Get a notification when a task finishes or needs you.", end: button("Allow", { tone: "brand", size: "sm", round: true, cls: "px-5" }) })])) +
      `<div class="${notify ? "" : "mt-3"}">${settingsCard([
        settingsRow({ top: true, title: "Alert when a chat needs you", line: "The Dock icon bounces when a chat asks you something while you’re in another app.", end: toggle(true) }),
        settingsRow({ top: true, title: "Badge the app icon", line: "The Dock icon shows how many chats are waiting for your answer.", end: toggle(true) }),
      ], { apart: true })}</div>`,
  ) +
  settingsSection("Chats", settingsRow({ top: true, title: "Suggest a next message", line: "After each reply, Instrument suggests what you might say next. It adds a little to your AI usage.", end: toggle(true) }));

/**
 * AI providers as built (providers-section.tsx): Instrument first, then ChatGPT, Claude
 * and Grok, each a white card. Signed out, Instrument offers what the server's offer
 * says (a trial here, on the brand's tint); `signedIn` names the account, its plan and
 * email, with Account. `connected` names the subscriptions already signed in.
 */
const settingsProviders = ({ signedIn = false, connected = [], plan = "Pro", email = "mac-user@example.com" } = {}) => {
  const card = (mark, title, line, end, lead = false) =>
    `<div class="flex items-start gap-4 rounded-xl p-4 shadow-sm ${lead ? "border border-brand-200 bg-brand-50" : "bg-card"}"><span class="flex min-w-0 flex-1 items-start gap-3"><span class="flex h-6 w-8 shrink-0 items-center justify-center">${mark}</span><span class="min-w-0 flex-1 space-y-1"><span class="flex items-center gap-2 font-medium">${title}</span><span class="block truncate text-sm text-muted-foreground">${line}</span></span></span>${end}</div>`;
  const plan_ = (mark, name, empty) =>
    connected.includes(name)
      ? card(mark, `${name} account`, `mac-user@example.com`, button("Manage usage", { tone: "outline" }))
      : card(mark, `${name} account`, empty, button("Sign in"));
  return (
    settingsHead("AI providers") +
    settingsSection(
      "AI providers",
      `<div class="flex flex-col gap-3">${[
        signedIn
          ? card(brand("instrumentglyph", "size-5"), `Instrument account ${badge(plan)}`, email, button("Account", { tone: "outline" }))
          : card(brand("instrumentglyph", "size-5"), "Try Instrument free", "Sign in with Google for 7 days free. No card needed.", button("Start free trial", { tone: "brand" }), true),
        plan_(brand("openai", "size-5"), "ChatGPT", "Pay for ChatGPT Plus or Pro? Use it here."),
        plan_(brand("claude", "size-5 grayscale brightness-0"), "Claude", "Pay for a Claude plan? Use it here."),
        plan_(brand("grok", "size-5"), "Grok", "Use your eligible Grok or X subscription here."),
      ].join("")}</div>`,
      { right: button("Add provider", { icon: "plus" }) },
    )
  );
};

/** Permissions as built: the head, then Folders, each place with its path and how it is answered, Apps, and Folders every chat can use folded. `answers` sets a place's answer by name. */
const settingsPermissions = ({ answers = {} } = {}) =>
  `<div class="flex flex-col gap-6">` +
  settingsHead("Permissions", "Instrument asks you in a chat the first time it needs a folder or an app. You can change your answer here anytime.") +
  settingsSection(
    "Folders",
    settingsCard(
      [
        ["Desktop", "folder", "mac-user › Desktop"],
        ["Documents", "folder", "mac-user › Documents"],
        ["Downloads", "folder", "mac-user › Downloads"],
        ["iCloud Drive", "cloud", ""],
        ["Drives you plug in", "hard-drive", "/Volumes"],
        ["Other apps’ files", "folder", "mac-user/Library"],
        ["Photos library", "images", "mac-user/Pictures/Photos Library.photoslibrary"],
        ["Music and TV libraries", "music-notes", "mac-user/Music/Music, mac-user/Music/iTunes, mac-user/Movies/TV"],
        ["Passwords and keys", "key", "Folders like .ssh ask first. Your browsers and Keychain stay closed."],
      ].map(([name, icon, path]) =>
        settingsRow({
          divided: true,
          icon: icon === "folder" ? fileMark("folder", "text-[22px]") : icon,
          title: name,
          line: path,
          end: selectBox(answers[name] || "Ask first", { w: 112 }),
        }),
      ),
      { divided: true },
    ),
    { right: button("Add folder…", { icon: "plus", size: "sm", tone: "outline" }) + `<span class="grid size-8 shrink-0 place-items-center rounded-lg border border-[light-dark(#0000000d,#ffffff1a)] text-muted-foreground"><i class="ph ph-dots-three text-[16px]"></i></span>`, tight: true },
  ) +
  `<div class="space-y-2"><div class="text-sm font-medium text-muted-foreground">Apps</div><p class="text-sm text-muted-foreground">Instrument hasn’t asked to control any apps yet.</p></div>` +
  `<div class="flex items-center gap-1 text-sm font-medium text-muted-foreground"><i class="ph ph-caret-right text-[14px]"></i>Folders every chat can use</div>` +
  `</div>`;

/** Memory with nothing in it, as built: the head, then the dashed offer to import. */
const settingsMemory = () =>
  `<div class="space-y-4">` +
  `<div class="flex min-h-8 items-center gap-3"><div class="min-w-0 flex-1"><div class="text-base font-semibold">Memory</div><p class="mt-0.5 text-sm text-muted-foreground">What Instrument remembers about you, one file each in your Memory folder.</p></div></div>` +
  `<div class="flex flex-col items-center rounded-lg border border-dashed border-border px-6 py-10 text-center"><p class="text-sm font-medium">No memories yet</p><p class="mt-1 max-w-sm text-sm text-muted-foreground">Instrument remembers things as you chat.</p><span class="mt-4">${button("Import from another AI", { tone: "outline", size: "sm" })}</span></div>` +
  `</div>`;
