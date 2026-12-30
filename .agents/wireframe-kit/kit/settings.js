// ---- Settings ---------------------------------------------------------------------
// Settings as a page in a tab (settings-page.tsx, use-settings-tabs.ts, settings-tab-icons.ts,
// field-keys.tsx, tab-location-row.tsx), filling a group's side card: the 40px row (the
// sidebar toggle, bare back and forward, the gear and "Settings / <page>", the star, then
// + and Show Side Panel) over a hairline, a 240px tinted sidebar of the search and the
// pages in labeled groups, the picked one a raised white chip, and the page in a 640px
// column, every page built from settings-layout.tsx: a serif title, then sections under a
// 15px label, each a white card whose rows are ruled apart.
// Measured 2026-12-24 off settings (General). The other pages are measured from their
// components, which no state reaches: general-section.tsx, dictation-settings.tsx,
// theme-toggle.tsx, zoom-controls.tsx, providers-section.tsx, instrument-account-card.tsx,
// plan-accounts-card.tsx, chatgpt-account-card.tsx, claude-account-card.tsx,
// grok-account-card.tsx, permissions-section.tsx, folder-row.tsx, memory-section.tsx.

/** The pages in the sidebar's groups (use-settings-tabs.ts), each [name, icon]; Developer joins the last group in developer mode, and Computers the third while a second computer uses the folder. (checked 2026-12-24) */
const SETTINGS_GROUPS = [
  [
    ["General", "faders-horizontal"],
    ["Account", "user-circle"],
  ],
  [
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
    ["About", "info"],
    ["Labs", "flask"],
  ],
];

/** The small label over each of SETTINGS_GROUPS, "" for none. */
const SETTINGS_GROUP_LABELS = ["", "AI", "Data & privacy", ""];

/** The ink of a page only developer mode shows (`text-dev-700`). */
const DEV_INK = "text-[#175cd3]";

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
  const field = `<div class="relative flex h-8 shrink-0 items-center gap-2 rounded-lg ${FIELD_SURFACE} pr-2 pl-2.5 text-sm"><i class="ph ph-magnifying-glass text-[16px] text-muted-foreground"></i><span class="min-w-0 flex-1 truncate ${search ? "text-foreground" : "text-muted-foreground"}">${search || "Search"}</span>${search ? `<i class="ph ph-x text-[16px] text-muted-foreground"></i>` : `<span class="inline-flex h-4.5 items-center rounded-[4px] bg-foreground/[0.04] px-1 text-[11px] font-medium text-muted-foreground ring-1 ring-foreground/[0.06]">⌘F</span>`}</div>`;
  const nav = groups
    .map(
      (g, i) =>
        `<div>${SETTINGS_GROUP_LABELS[i] ? `<div class="px-2 pb-1 text-xs font-medium text-muted-foreground">${SETTINGS_GROUP_LABELS[i]}</div>` : ""}<div class="flex flex-col gap-px">${g
          .map(
            ([name, icon]) =>
              `<div class="flex h-8 items-center gap-2.5 rounded-lg px-2 text-sm ${name === on ? "bg-card font-medium text-foreground shadow-xs" : "text-foreground/80"} "><i class="ph ph-${icon} text-[16px] ${name === on ? "" : "text-muted-foreground"}"></i>${name === "Developer" ? `<span class="${DEV_INK}">${name}</span>` : name}</div>`,
          )
          .join("")}</div></div>`,
    )
    .join("");
  return `
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    ${row}
    <div class="flex min-h-0 flex-1 border-t border-foreground/7 bg-background">
      <div class="flex w-60 shrink-0 flex-col gap-2 border-r border-foreground/7 bg-foreground/[0.025] px-3 py-3">${field}<div class="flex flex-col gap-4 pt-1">${nav}</div></div>
      <div class="min-w-0 flex-1 overflow-hidden"><div class="mx-auto flex max-w-176 flex-col gap-9 px-8 pt-10 pb-16">${body ?? settingsGeneral()}</div></div>
    </div>
  </div>`;
};

/** A page's head (SettingsPageHead): its title in the serif, `actions` (buttons, the main one last) across from it, and `line` under both where the page needs one. */
const settingsHead = (title, line = "", { actions = "" } = {}) =>
  `<div class="-mb-1"><div class="flex min-h-8 items-center gap-4"><div class="min-w-0 flex-1 font-serif text-[26px] leading-8 font-medium tracking-[-0.01em]">${title}</div>${actions ? `<div class="flex shrink-0 items-center gap-2">${actions}</div>` : ""}</div>${line ? `<p class="mt-3 text-sm leading-5 text-pretty text-muted-foreground">${line}</p>` : ""}</div>`;

/**
 * A section (SettingsSection): its 15px label (with `count` after it in gray, and `line`
 * under it), `right` (the section's buttons) across from it, then `inner`, usually one
 * settingsCard; what else it has stands 12px from the card. `tight` is accepted and
 * changes nothing: every section is spaced the same.
 */
const settingsSection = (label, inner, { right = "", line = "", count = undefined, tight = false } = {}) =>
  `<div><div class="mb-2.5 flex min-h-6 items-end justify-between gap-3 px-0.5"><div class="min-w-0"><div class="text-[15px] leading-5 font-medium">${label}${count === undefined ? "" : ` <span class="ml-0.5 font-normal text-muted-foreground tabular-nums">${count}</span>`}</div>${line ? `<p class="mt-1 text-[13px] leading-[18px] text-pretty text-muted-foreground">${line}</p>` : ""}</div>${right ? `<div class="flex shrink-0 items-center gap-1.5">${right}</div>` : ""}</div><div class="flex flex-col gap-3">${inner}</div></div>`;

/** A card (SettingsCard): white, 12px corners, the faint `shadow-xs`, a hairline between each of its rows. `divided` and `apart` are accepted for older parts; every card is ruled now. */
const settingsCard = (rows, { divided = false, apart = false } = {}) =>
  `<div class="divide-y divide-foreground/6 overflow-hidden rounded-xl bg-card text-card-foreground shadow-xs">${rows.join("")}</div>`;

/** A row's icon on its 28px gray tile (SettingsRowIcon). */
const settingsRowIcon = (icon) =>
  `<span class="grid size-7 shrink-0 place-items-center rounded-md bg-foreground/5 text-muted-foreground"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/**
 * A row of a card (SettingsRow): at least 56px, an optional `icon` (a Phosphor name on
 * its 28px gray tile, or finished HTML such as a logo or a folder mark in the same 28px
 * box), its `title` over one gray `line`, and `end` centered at the right (a button, a
 * toggle, a selectBox). `tile`, `top` and `divided` are accepted for older parts and
 * change nothing; `dim` fades it.
 */
const settingsRow = ({ title, line = "", icon = "", tile = false, end = "", top = false, divided = false, dim = false } = {}) => {
  const lead = !icon ? "" : icon.startsWith("<") ? `<span class="grid size-7 shrink-0 place-items-center">${icon}</span>` : settingsRowIcon(icon);
  return `<div class="flex min-h-14 items-center gap-3.5 px-4 py-3 ${dim ? "opacity-50" : ""}">${lead}<div class="min-w-0 flex-1"><div class="flex items-center gap-2 text-sm leading-5 font-medium">${title}</div>${line ? `<div class="mt-0.5 text-[13px] leading-[18px] text-pretty text-muted-foreground">${line}</div>` : ""}</div>${end ? `<div class="flex shrink-0 items-center gap-2">${end}</div>` : ""}</div>`;
};

/** A list with nothing in it (SettingsEmpty), in its own card: the line, what to do, and `buttons` under them. */
const settingsEmpty = (title, line = "", buttons = "") =>
  settingsCard([`<div class="flex flex-col items-center px-6 py-10 text-center"><p class="text-sm font-medium">${title}</p>${line ? `<p class="mt-1 text-[13px] leading-[18px] text-muted-foreground">${line}</p>` : ""}${buttons ? `<div class="mt-4 flex gap-2">${buttons}</div>` : ""}</div>`]);

/** A row that is one button (SettingsButtonRow), such as the head of a part that folds open, with its caret at the end. */
const settingsButtonRow = (title, line = "", { open = false } = {}) =>
  settingsRow({ title, line, end: `<i class="ph ph-caret-right text-[14px] text-muted-foreground ${open ? "rotate-90" : ""}"></i>` });

/** The theme that follows the system (system-theme-icon.tsx): a monitor split corner to corner, light above and dark below. */
const SYSTEM_THEME = `<svg class="size-3.5 shrink-0" viewBox="0 0 256 256" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="24"><rect height="144" rx="16" width="192" x="32" y="48"/><path d="M96 224h64"/><path d="M216 56V184H40Z" fill="currentColor" stroke="none"/></svg>`;

/** The zoom stepper General draws (ZoomStepperControl, 32px there): −, the percent, +, on a raised white ground. */
const zoomStepper = (pct = 100) =>
  `<span class="inline-flex h-8 shrink-0 items-stretch divide-x divide-border overflow-hidden rounded-lg bg-card text-sm shadow-xs"><span class="grid w-9 place-items-center text-muted-foreground"><i class="ph ph-minus text-[16px]"></i></span><span class="grid min-w-12 place-items-center px-2 font-medium tabular-nums">${pct}%</span><span class="grid w-9 place-items-center text-muted-foreground"><i class="ph ph-plus text-[16px]"></i></span></span>`;

/**
 * General as built: Appearance, Browser, Notifications, Chats and Dictation. `notify`
 * draws notifications once macOS allows them: the select of when, with Send a test
 * notification under it, in place of the Allow row.
 */
const settingsGeneral = ({ notify = false } = {}) =>
  settingsHead("General") +
  settingsSection(
    "Appearance",
    settingsCard([
      settingsRow({ title: "Theme", end: segmented([["Light", "sun"], ["Dark", "moon"], ["System", SYSTEM_THEME]], 0) }),
      settingsRow({ title: "Text size", line: "Choose your preferred text reading size in Instrument.", end: zoomStepper() }),
    ]),
  ) +
  settingsSection(
    "Browser",
    settingsCard([
      settingsRow({ title: "Search engine", line: "Choose the search engine to use when you search from the browser address bar.", end: selectBox("Google", { sm: true }) }),
      settingsRow({ title: "Suggest searches", line: "Show web search suggestions as you type in the address bar. What you type there is sent to Google. Your chat messages and what you type in a new chat are not sent.", end: toggle(true) }),
    ]),
  ) +
  settingsSection(
    "Notifications",
    settingsCard([
      notify
        ? settingsRow({ title: "Notify when tasks finish", line: `<span class="font-medium text-foreground underline decoration-foreground/25 underline-offset-2">Send a test notification</span>`, end: selectBox("Not focused", { sm: true }) })
        : settingsRow({ icon: "bell-simple", title: "Notify when tasks finish", line: "Get a notification when a task finishes or needs you.", end: button("Allow", { size: "sm" }) }),
      settingsRow({ title: "Alert when a chat needs you", line: "The Dock icon bounces when a chat asks you something while you’re in another app.", end: toggle(true) }),
      settingsRow({ title: "Badge the app icon", line: "The Dock icon shows how many chats are waiting for your answer.", end: toggle(true) }),
    ]),
  ) +
  settingsSection("Chats", settingsCard([settingsRow({ title: "Instructions", line: "Add context you want Instrument to read for each new chat. Instructions are stored in a plain text file in your Instrument folder.", end: button("Create", { size: "sm", icon: "plus" }) }), settingsRow({ title: "Suggest a next message", line: "After each reply, Instrument will suggest prompts you might want to send next. Adds a very small amount of AI usage.", end: toggle(true) })])) +
  settingsSection(
    "Dictation",
    settingsCard([
      settingsRow({ title: "Microphone", end: selectBox("System default", { sm: true }) }),
      settingsRow({ title: "Language", end: selectBox("Auto-detect", { sm: true }) }),
      settingsRow({ title: "Start and stop sounds", end: toggle(true) }),
    ]),
  );

/**
 * AI providers as built (providers-section.tsx): the default model and the image model
 * (`image`, "None" for none; media-model-rows.tsx) in a card of their own, then
 * Subscriptions, one card of Instrument, ChatGPT, Claude and Grok, then Keys and local
 * models. Sign in's caret holds the other ways to sign in.
 * Signed out, Instrument offers what the server's offer says (a trial here); `signedIn`
 * names the account by its email with its plan's badge, and Account. `connected` names
 * the subscriptions already signed in, each by its account with its ⋯ (ChatGPT adds
 * Manage usage, Claude Usage). `keys` lists providers added with a key or run on this
 * computer as [name, mark, line]: its host, or what is left to spend.
 */
const settingsProviders = ({ signedIn = false, connected = [], plan = "Pro", email = "mac-user@example.com", model = "Auto", modelMark = brand("instrumentglyph", "size-4"), image = "Auto", video = "", keys = [] } = {}) => {
  const more = `<span class="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground"><i class="ph ph-dots-three text-[16px]"></i></span>`;
  const logo = (mark) => `<span class="grid size-7 shrink-0 place-items-center">${mark}</span>`;
  const picker = (name, mark) => `<span class="inline-flex h-8 max-w-72 shrink-0 items-center gap-2 rounded-lg ${FIELD_SURFACE} px-3 text-sm whitespace-nowrap ${name === "None" ? "text-muted-foreground" : ""}">${mark}<span class="min-w-0 flex-1 truncate">${name}</span><i class="ph ph-caret-down text-[16px] opacity-50"></i></span>`;
  const plan_ = (mark, name, empty, ready = "") =>
    connected.includes(name)
      ? settingsRow({ icon: logo(mark), title: name, line: email, end: more + ready })
      : settingsRow({ icon: logo(mark), title: name, line: empty, end: button("Sign in", { size: "sm", caret: true }) });
  return (
    settingsHead("AI providers") +
    settingsCard([
      settingsRow({ title: "Default model", line: "New chats start with this model.", end: picker(model, modelMark) }),
      settingsRow({ title: "Image model", line: "Chats make images with this model.", end: picker(image, image === "None" ? "" : modelMark) }),
      ...(video ? [settingsRow({ title: "Video model", line: "Chats make videos with this model.", end: picker(video, modelMark) })] : []),
    ]) +
    settingsSection(
      "Subscriptions",
      settingsCard([
        signedIn
          ? settingsRow({ icon: logo(brand("instrumentline", "size-5.5")), title: `Instrument${badge(plan, { tone: "brand" })}`, line: email, end: button("Account", { size: "sm" }) })
          : settingsRow({ icon: logo(brand("instrumentline", "size-5.5")), title: "Instrument", line: "Sign in with Google for 7 days free. No card needed.", end: button("Start free trial", { tone: "brand", size: "sm" }) }),
        plan_(brand("openai", "size-5"), "ChatGPT", "Pay for ChatGPT Plus or Pro? Use it here.", button("Manage usage", { size: "sm" })),
        plan_(brand("claude", "size-5 grayscale brightness-0"), "Claude", "Pay for a Claude subscription? Use it here.", button("Usage", { size: "sm", icon: "caret-right" })),
        plan_(brand("grok", "size-5"), "Grok", "Use your own paid Grok or X subscription here."),
      ]),
      { line: "Use Instrument’s AI or bring your own paid AI subscription." },
    ) +
    settingsSection(
      "Keys and local models",
      keys.length ? settingsCard(keys.map(([name, mark, line = ""]) => settingsRow({ icon: logo(mark), title: name, line, end: more + button("Manage", { size: "sm" }) }))) : settingsEmpty("No keys or local models", "Add a provider to use its models with your own key or on your computer."),
      { right: button("Add provider", { size: "sm", icon: "plus" }) },
    )
  );
};

/** The dot before an answer's word (LEVEL_DOTS in permissions-section.tsx). (checked 2026-12-24) */
const LEVEL_DOT = { Allowed: "bg-brand-500", "Ask first": "bg-foreground/25", "Not allowed": "bg-destructive" };

/** An answer's select (LevelSelect): 148px, its dot, then Allowed, Ask first or Not allowed. */
const levelSelect = (answer = "Ask first") =>
  `<span class="inline-flex h-8 w-37 shrink-0 items-center gap-2 rounded-lg ${FIELD_SURFACE} px-3 text-sm whitespace-nowrap"><span class="flex min-w-0 flex-1 items-center gap-2"><span class="size-1.5 shrink-0 rounded-full ${LEVEL_DOT[answer] ?? LEVEL_DOT["Ask first"]}"></span><span class="truncate">${answer}</span></span><i class="ph ph-caret-down text-[16px] opacity-50"></i></span>`;

/**
 * Permissions as built: the head and its line, then Folders (its ⋯ and Add folder…),
 * each place with its path and its answer, Apps, Location, Local network, and Folders
 * every chat can use folded at the foot. `answers` sets a place's answer by name ("Allowed", "Ask
 * first", "Not allowed"); `reset` adds Reset permissions… once anything was changed.
 */
const settingsPermissions = ({ answers = {}, reset = false } = {}) => {
  const trail = (name) => `<span class="inline-flex items-center">mac-user${pathSeparator}${name}</span>`;
  return (
  settingsHead("Permissions", "Instrument asks before using a folder or app for the first time. You can change what’s allowed here.") +
  settingsSection(
    "Folders",
    settingsCard(
      [
        ["Desktop", "folder", trail("Desktop")],
        ["Documents", "folder", trail("Documents")],
        ["Downloads", "folder", trail("Downloads")],
        ["iCloud Drive", "cloud", ""],
        ["Cloud storage", "cloud", ""],
        ["Drives you plug in", "hard-drive", "/Volumes"],
        ["Other apps’ files", "folders", "mac-user/Library"],
        ["Photos library", "images", "mac-user/Pictures/Photos Library.photoslibrary"],
        ["Music and TV libraries", "music-notes", "mac-user/Music/Music, mac-user/Music/iTunes, mac-user/Movies/TV"],
        ["Passwords and keys", "key", "Folders like .ssh ask first. Your browsers and Keychain stay closed."],
      ].map(([name, icon, path]) =>
        settingsRow({
          icon: icon === "folder" ? fileMark("folder", "text-[22px]") : icon,
          title: name,
          line: path && `<span class="block truncate">${path}</span>`,
          end: levelSelect(answers[name] || "Ask first"),
        }),
      ),
    ),
    { right: `<span class="grid size-8 shrink-0 place-items-center rounded-md bg-card text-card-foreground shadow-sm"><i class="ph ph-dots-three text-[16px]"></i></span>` + button("Add folder…", { icon: "plus", size: "sm" }) },
  ) +
  settingsSection("Apps", settingsCard([`<p class="p-4 text-[13px] leading-[18px] text-muted-foreground">Instrument hasn’t asked to control any apps yet.</p>`])) +
  settingsSection("Location", settingsCard([settingsRow({ icon: "map-pin", title: "Approximate location", line: `From your internet address <span class="mx-0.5">·</span> <span class="font-medium text-foreground underline decoration-foreground/25 underline-offset-2">Check</span>`, end: levelSelect(answers["Approximate location"] || "Ask first") })])) +
  settingsSection("Local network", settingsCard([settingsRow({ icon: "network", title: "Local network", line: "Find and connect to devices on your network, such as a file server or smart home hub.", end: `<span class="text-sm text-muted-foreground">Allowed</span>${button("Open System Settings", { size: "sm" })}` })])) +
  `<div class="flex flex-col gap-5">${settingsCard([settingsButtonRow("Folders every chat can use", "Instrument needs these to work.")])}${reset ? `<span class="-ml-3 self-start">${button("Reset permissions…", { tone: "ghost-destructive", size: "sm" })}</span>` : ""}</div>`
  );
};

/** Memory with nothing in it, as built: the head and its line, then the empty card offering an import. */
const settingsMemory = () =>
  settingsHead("Memory", "Instrument will consider these memories while working and chatting with you. Each memory is a Markdown file in your Memory folder.") +
  settingsEmpty("No memories yet", "Instrument remembers things as you chat.", button("Import from another AI", { size: "sm" }));
