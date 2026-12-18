// ---- setup ------------------------------------------------------------------------
// Setup over the whole app window, drawn at a first launch's 1240x840 (WINDOW_WIDTH and
// WINDOW_HEIGHT in app-window-options.ts). Measured 2026-12-17 from components; no
// snapshot state reaches Setup. It draws setup-host.tsx (the ground, its glow, the 40px
// band), setup-page.tsx (the page: picture, serif title, gray line, footer),
// setup-row.tsx, brand-tile.tsx, model-row.tsx and folder-row.tsx (the rows and cards,
// PlaceRow for the folder's iCloud Drive choice), setup-website-wait.tsx and
// website-wait-row.tsx (a page's wait on the browser), terms-footer.tsx,
// notification-preview.tsx, and each step in SETUP_STEPS' order
// (step-pages.tsx): welcome-back.tsx, folder.tsx (Welcome, then the folder),
// choose-ai.tsx (the choices, then the subscriptions), free-account.tsx, model.tsx,
// notifications.tsx and look.tsx (the theme, then All set). A first launch runs Welcome,
// the folder, Which AI, (a subscription's free account), the main model, notifications
// and the theme; Welcome back stands first for someone coming from the beta.

/**
 * The app mark, as BrandMark draws it: the app icon from BRAND_URI, which has the icon's own
 * outline (the soft, App Store kind of corner, rounder than `rounded-[22%]`). Never round or
 * clip it, and give it a shadow with `drop-shadow-*`, which follows that outline, where the
 * app does.
 */
const brandMark = (cls = "size-20") =>
  `<img src="${BRAND_URI.instrument}" class="block ${cls} shrink-0" alt="">`;

const SETUP = { w: 1240, h: 840 };

/** The window while setup is up: the green wash fading to gray halfway, the glow at the top, the lights in the 40px band, then `body` and `foot`. */
const setupWin = ({ body = "", foot = "", over = "" } = {}) => `
  <div class="relative flex h-full flex-col overflow-hidden bg-linear-to-b from-brand-50 to-gray-100 to-50% text-foreground [color-scheme:light]">
    <div class="pointer-events-none absolute top-[-442px] left-1/2 h-220 w-[1123px] -translate-x-1/2 bg-[radial-gradient(closest-side,#d9e8e2,transparent_74%)]"></div>
    <div class="relative flex h-10 shrink-0 items-center">${trafficLights}</div>
    <div class="relative flex min-h-0 flex-1 flex-col">${body}</div>
    <div class="relative">${foot}</div>
    ${over}
  </div>`;

/**
 * Setup's footer (SetupFooter): Back at the left (`back`), and at the right `skip` (a
 * quiet word such as "Not now") and Continue (`next`, its label, or "" for none) as
 * `tone` brand (the way on), quiet (plain, read as a skip) or off (not yet available).
 */
const setupFoot = ({ back = true, next = "Continue", skip = "", tone = "brand" } = {}) => `
  <div class="flex shrink-0 items-center justify-between px-8 pt-5 pb-6">
    <div class="flex min-w-50">${back ? `<span class="flex h-9 items-center gap-2.5 px-5 text-sm font-medium text-muted-foreground"><i class="ph ph-caret-left text-[14px]"></i>Back</span>` : ""}</div>
    <div class="flex items-center gap-6">
      ${skip ? `<span class="flex h-9 items-center px-5 text-sm font-medium text-muted-foreground">${skip}</span>` : ""}
      ${next ? `<span class="flex h-10 items-center rounded-lg px-5 text-base font-medium ${tone === "quiet" ? "bg-card text-foreground shadow-sm" : "bg-brand-600 text-white shadow-xs"} ${tone === "off" ? "opacity-50" : ""}">${next}</span>` : ""}
    </div>
  </div>`;

/** The terms line that stands in for the footer on Welcome and Which AI. */
const setupTerms = `<p class="shrink-0 px-8 pt-5 pb-6 text-center text-xs text-foreground/40">By continuing, you agree to the <u class="underline-offset-4">Terms of Service</u> and <u class="underline-offset-4">Privacy Policy</u>.</p>`;

/** One setup page (SetupPage): optional `hero` over the serif title and the gray line, then `body`. `align` center sits mid-window; `cls` replaces the top's 44px. */
const setupPage = ({ hero = "", title, sub = "", body = "", align = "top", cls = "" }) => `
  <div class="flex flex-1 flex-col items-center px-17 pb-6 ${align === "center" ? "justify-center" : cls || "pt-11"}">
    ${hero ? `<div class="mb-6 flex justify-center">${hero}</div>` : ""}
    <h1 class="max-w-235 text-center font-serif text-3xl/[38px] font-medium">${title}</h1>
    ${sub ? `<p class="mt-3 max-w-150 text-center text-base text-pretty text-muted-foreground">${sub}</p>` : ""}
    ${body}
  </div>`;

/** A 40px setup button, 380 wide (`w`, "" sizes it to its label): `tone` plain (white, raised), outline (a hairline on a faint white) or brand. `marks` lead the label. `waiting` is its browser wait: a spinner and Cancel. */
const setupButton = (label, { tone = "plain", marks = "", waiting = false, w = "w-95" } = {}) => {
  const t = tone === "brand" ? "bg-brand-600 text-white shadow-xs" : tone === "outline" ? "border border-black/5 bg-white/30 text-foreground" : "bg-card text-foreground shadow-sm";
  return `<div class="flex h-10 ${w || "px-8"} items-center justify-center gap-2 rounded-lg text-base font-medium ${t}">${waiting ? `${spinner("text-[16px] text-muted-foreground")}<span class="text-muted-foreground">Cancel</span>` : `${marks ? `<span class="flex items-center gap-1.5">${marks}</span>` : ""}${label}`}</div>`;
};

/** A provider's mark on a white tile (BrandTile): 48 across to start a row (`size` 40), 64 over a page. */
const brandTile = (mark, { size = 64 } = {}) =>
  `<span class="flex shrink-0 items-center justify-center border border-border bg-card shadow-xs ${size === 64 ? "size-16 rounded-[17px]" : "size-12 rounded-xl"}">${brand(mark, size === 64 ? "size-10" : "size-7.5")}</span>`;

/** The small button at a row's end (SetupRowButton): plain or `primary`, 30 tall, or 36 when `large`. */
const setupRowButton = (label, { primary = false, large = false } = {}) =>
  `<span class="flex shrink-0 items-center justify-center rounded-lg font-medium ${large ? "h-9 px-5 text-sm" : "h-7.5 px-4.5 text-xs"} ${primary ? "bg-brand-600 text-white shadow-xs" : "bg-card text-foreground shadow-sm"}">${label}</span>`;

/** A row in its own white card (SetupRow), 460 wide: a Phosphor `icon` in its 36px gray well (brown when `muted`), the title over its line, `end`. */
const setupRow = ({ icon, title, line = "", end = "", muted = false }) =>
  `<div class="flex w-115 max-w-full items-center gap-3.5 rounded-2xl border border-border bg-card py-3 pr-4 pl-3"><span class="flex size-9 shrink-0 items-center justify-center rounded-[11px] ${muted ? "bg-brown-100 text-brown-700" : "bg-foreground/5 text-foreground/70"}"><i class="ph ph-${icon} text-[20px]"></i></span><div class="min-w-0 flex-1"><p class="text-sm font-medium">${title}</p>${line ? `<p class="text-xs text-muted-foreground">${line}</p>` : ""}</div>${end}</div>`;

/** Rows in one 560-wide white card (SetupRowList), a hairline between each two from where the words start: [mark, title, line, end] each, the mark drawn as given. */
const setupRows = (rows, { cls = "mt-7" } = {}) => `
  <div class="${cls} flex max-w-full flex-col rounded-2xl border border-border bg-card p-2">
    ${rows
      .map(
        ([mark, title, line, end], i) =>
          `${i ? `<div class="pl-17.5"><div class="h-px bg-gray-100"></div></div>` : ""}<div class="flex h-16 w-140 max-w-full items-center gap-3.5 py-3 pr-3 pl-2">${mark}<div class="min-w-0 flex-1"><p class="text-sm font-medium">${title}</p>${line ? `<p class="text-xs text-muted-foreground">${line}</p>` : ""}</div>${end}</div>`,
      )
      .join("")}
  </div>`;

/** Welcome back, for someone who used the beta: the 96px icon over its words and Get started, no footer. */
const setupWelcomeBack = () =>
  setupWin({
    body: setupPage({
      cls: "pt-26.5",
      hero: `<div class="mb-4">${brandMark("size-24")}</div>`,
      title: "Welcome to the new Instrument",
      sub: "Thanks for testing it. Your chats and files are right where you left them. Instrument now has its own plans, and it still works with your own paid ChatGPT, Claude or Grok subscription.",
      body: `<div class="mt-8">${setupButton("Get started", { tone: "brand", w: "" })}</div>`,
    }),
  });

/** The six little pages of setup's pictures (work-illustrations.tsx), as plain sheets: sheet, page, doc, chart, photo, pdf. */
const setupVignette = (kind, cls = "") => {
  const lines = (n) => Array.from({ length: n }, (_, i) => `<span class="block h-1 rounded-xs bg-gray-200" style="width:${[80, 64, 72, 56][i % 4]}%"></span>`).join("");
  const inner = {
    sheet: `<div class="grid grid-cols-3 gap-px bg-gray-100 p-1.5">${`<span class="h-2 bg-white"></span>`.repeat(15)}</div>`,
    page: `<div class="h-4 bg-brand-50"></div><div class="flex flex-col gap-1.5 p-2">${lines(3)}</div>`,
    doc: `<div class="flex flex-col gap-1.5 p-2.5">${lines(6)}</div>`,
    chart: `<div class="flex h-full items-end gap-1.5 p-3">${[40, 70, 55, 85].map((h) => `<span class="w-3 rounded-t-xs bg-[#a3c9c0]" style="height:${h}%"></span>`).join("")}</div>`,
    photo: `<div class="h-full bg-linear-to-b from-[#cddff2] to-[#eaf0f7]"></div>`,
    pdf: `<div class="flex flex-col gap-1.5 p-2.5"><span class="w-6 rounded-xs bg-error-100 px-0.5 text-[7px] font-semibold text-error-700">PDF</span>${lines(4)}</div>`,
  }[kind];
  return `<div class="absolute h-20 w-16 overflow-hidden rounded-md bg-white shadow-sm ring-1 ring-black/6 ${cls}">${inner}</div>`;
};

/** Welcome's picture (welcome-burst.tsx): the app icon with the six pages around it, at rest. */
const welcomeBurst = `<div class="relative h-37.5 w-107">${[
  ["sheet", "top-4 left-28 -rotate-6"],
  ["page", "top-3 left-59 rotate-5"],
  ["doc", "top-15 left-19 -rotate-9"],
  ["chart", "top-15 left-69 rotate-8"],
  ["photo", "top-22 left-36 rotate-7"],
  ["pdf", "top-23 left-61 -rotate-8"],
]
  .map(([k, c]) => setupVignette(k, c))
  .join("")}<div class="absolute top-8 left-43.5 z-10">${brandMark("size-20 drop-shadow-md")}</div></div>`;

/** A first launch's first page: what the app is, Get started, and the terms at the foot. */
const setupWelcome = () =>
  setupWin({
    body: setupPage({
      align: "center",
      hero: `<div class="mb-2">${welcomeBurst}</div>`,
      title: "Welcome to Instrument",
      sub: "Instrument is a desktop app for doing your best work with AI. It works in your files and its own browser, and connects with all your favorite apps.",
      body: `<div class="mt-10">${setupButton("Get started", { tone: "outline", w: "" })}</div>`,
    }),
    foot: setupTerms,
  });

/** The folder's picture (folder-illustration.tsx PackedFolder): a folder with pages tucked in, on a 560x184 stage. */
const packedFolder = `<div class="relative h-46 w-140">${setupVignette("photo", "top-10 left-50 -rotate-12")}${setupVignette("doc", "top-9 left-74 rotate-12")}<div class="absolute top-16 left-[205px] flex h-28 w-37.5 items-end justify-center rounded-xl bg-linear-to-b from-[#8cc0f2] to-[#5aa1e6] shadow-md"><span class="mb-3 h-1 w-14 rounded-full bg-white/50"></span></div></div>`;

/**
 * A place the folder can go (folder-row.tsx PlaceRow), 64 tall: the radio, a Phosphor
 * `icon` in its gray well, the title over its `line` and the folder it makes (`path`,
 * parents muted), `end` at the right; `off` dims all but `end`, `picked` lays the pale
 * brand fill under it.
 */
const setupPlaceRow = ({ icon, title, line = "", path = [], end = "", off = false, picked = false }) =>
  `<div class="flex min-h-16 w-full items-center gap-3.5 rounded-xl px-4 py-3 ${picked ? "bg-brand-50" : ""}"><span class="grid size-5 shrink-0 place-items-center rounded-full ${picked ? "border-[1.5px] border-brand-600" : "border border-gray-400"} bg-card ${off ? "opacity-60" : ""}">${picked ? `<span class="size-2.5 rounded-full bg-brand-600"></span>` : ""}</span><span class="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-foreground/5 text-foreground/70 ${off ? "opacity-60" : ""}"><i class="ph ph-${icon} text-[20px]"></i></span><span class="flex min-w-0 flex-1 flex-col ${off ? "opacity-60" : ""}"><span class="text-sm font-medium">${title}</span>${line ? `<span class="text-xs text-pretty text-muted-foreground">${line}</span>` : ""}${path.length ? `<span class="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground/80">${fileMark("folder", "text-[12px]")}<span class="truncate">${path.map((p, i) => `<span class="${i < path.length - 1 ? "text-muted-foreground/70" : "text-muted-foreground"}">${p}</span>`).join(`<span class="px-0.5">›</span>`)}</span></span>` : ""}</span>${end}</div>`;

/**
 * Where the Instrument folder goes: the packed folder, the title, and Location over a
 * card with the folder's path (its last name in ink) and Change. `note` is the inset
 * brown note under the path, [title, line, action]; `back` is on (the welcome page).
 * `iCloud` is a Mac whose Documents iCloud doesn't sync (FolderChoice): iCloud Drive and
 * This Mac as two places in one card, with Choose another folder… under it. Its value is
 * "on" (iCloud Drive picked), "mac" (This Mac picked), "off" (iCloud Drive turned off)
 * or "denied" (macOS refused it), the last two dimming iCloud Drive with Open System Settings.
 */
const setupFolder = ({ path = ["mac-user", "Documents", "Instrument"], line = "", note, iCloud = "" } = {}) =>
  setupWin({
    body: setupPage({
      hero: packedFolder,
      title: "Where do you want to place your Instrument folder?",
      sub: iCloud ? "This is where Instrument keeps your chats, projects and the files it makes." : "This is where Instrument keeps your chats, projects and the files it makes. Most people put it in their Documents folder.",
      body: iCloud
        ? `<div class="mt-8 flex w-140 max-w-full flex-col gap-3">
        <div class="flex flex-col rounded-2xl border border-border bg-card p-2">
          ${setupPlaceRow({
            icon: "cloud",
            title: "iCloud Drive",
            line: iCloud === "denied" ? "Turn on iCloud Drive for Instrument in System Settings." : iCloud === "off" ? "Turn on iCloud Drive in System Settings to use Instrument on your other Macs." : "Use Instrument on your other Macs too.",
            path: iCloud === "off" || iCloud === "denied" ? [] : ["mac-user", "iCloud Drive", "Instrument"],
            off: iCloud === "off" || iCloud === "denied",
            picked: iCloud === "on",
            end: iCloud === "off" || iCloud === "denied" ? setupRowButton("Open System Settings") : "",
          })}
          ${setupPlaceRow({ icon: "desktop", title: "This Mac", path: ["mac-user", "Documents", "Instrument"], picked: iCloud !== "on" })}
        </div>
        <span class="self-center text-sm text-muted-foreground underline underline-offset-4">Choose another folder…</span>
      </div>`
        : `<div class="mt-8 flex w-140 max-w-full flex-col gap-1.5">
        <p class="pl-4 text-xs font-medium text-muted-foreground">Location</p>
        <div class="overflow-hidden rounded-2xl border border-border bg-card">
          <div class="flex min-w-0 items-center gap-3 px-4 py-3"><span class="flex w-7 shrink-0 justify-center">${fileMark("folder", "text-[20px]")}</span><span class="flex min-w-0 flex-1 flex-col gap-0.5"><span class="flex min-w-0 items-center text-sm font-medium">${path.map((p, i) => `${i ? `<i class="ph ph-caret-right shrink-0 px-1 text-[10px] text-muted-foreground"></i>` : ""}<span class="${i < path.length - 1 ? "text-muted-foreground" : ""}">${p}</span>`).join("")}</span>${line ? `<span class="text-xs text-muted-foreground">${line}</span>` : ""}</span>${button("Change", { tone: "outline", cls: "px-3" })}</div>
          ${note ? `<div class="px-2 pb-2"><div class="flex items-center gap-4 rounded-2xl border border-black/5 bg-brown-100 px-4 py-3"><span class="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-brown-300 text-brown-700"><i class="ph ph-${note[3] ?? "shield-warning"} text-[20px]"></i></span><div class="min-w-0 flex-1"><p class="text-sm font-medium text-pretty">${note[0]}</p><p class="text-xs/4.5 text-pretty text-gray-600">${note[1]}</p></div>${note[2] ? setupRowButton(note[2]) : ""}</div></div>` : ""}
        </div>
      </div>`,
    }),
    foot: setupFoot(),
  });

/** A page's wait on the browser (SetupWebsiteWait), under its title: the spinner and what it waits for (`waiting`), then Reopen the page as wide as the page's buttons, and Cancel as a quiet link under it. */
const setupWebsiteWait = (waiting) =>
  `<div class="mt-6 flex w-95 max-w-full flex-col items-center gap-1.5">${waiting ? `<div class="flex items-center justify-center gap-2.5 text-sm text-muted-foreground">${spinner("text-[18px]")}<span>${waiting}</span></div>` : ""}${setupButton("Reopen the page", { w: "mt-6 w-95" })}${button("Cancel", { tone: "ghost-muted" })}</div>`;

/**
 * "Which AI should Instrument use?", the step a new person signs in on (choose-ai.tsx
 * ChoicesPage): Google's button for the Instrument plan (with `trialDays`, the trial
 * the server offers; `signedIn` makes it See plans), Use an existing subscription,
 * then Or add an API provider manually, and the terms at the foot. `waiting` is the
 * browser's turn: the app icon over "Finish in your browser", the wait with Open the
 * page again and Cancel, and only the subscription under it. `passedOnPlan`, back from
 * the plans without one, puts the subscription first as the raised button.
 */
const setupChooseAI = ({ waiting = false, signedIn = false, passedOnPlan = false, trialDays = 7, google = (b) => b, subs = (b) => b } = {}) => {
  const instrument = google(setupButton(signedIn ? "See plans" : trialDays ? "Sign in to try Instrument AI free" : "Sign in to use Instrument AI", { tone: passedOnPlan ? "outline" : "plain", marks: signedIn ? "" : brand("google") }));
  const subscription = subs(setupButton("Use an existing subscription", { tone: passedOnPlan ? "plain" : "outline", marks: `${brand("openai")}${brand("claude")}${brand("grok")}` }));
  return setupWin({
    body: setupPage({
      align: "center",
      hero: waiting ? brandMark("size-16") : "",
      title: waiting ? "Finish in your browser" : "Which AI should Instrument use?",
      sub: waiting
        ? signedIn
          ? "Choose a plan on the Instrument website, then return here."
          : "Sign in with Google to use Instrument’s AI models."
        : `Pick your AI provider to begin. An Instrument plan lets you pick models from OpenAI, Anthropic and more, at one affordable price.${signedIn || !trialDays ? "" : ` Try it free for ${trialDays} days.`}`,
      body: `${waiting ? setupWebsiteWait(signedIn ? "Choosing a plan in your browser" : "Signing in with Google in your browser") : ""}<div class="mt-10 flex w-95 max-w-full flex-col gap-3">
        ${waiting ? subscription : passedOnPlan ? subscription + instrument : instrument + subscription}
      </div>
      <span class="mt-3 flex h-9 items-center px-5 text-sm font-medium text-muted-foreground">Or add an API provider manually</span>`,
    }),
    foot: setupTerms,
  });
};

/** "Which subscription do you have?" with ChatGPT, Claude and Grok, each with Sign in. `sub` replaces the line under the title; `pick` wraps one row's button. */
const setupSubscriptions = ({ sub, pick = {} } = {}) =>
  setupWin({
    body: setupPage({
      title: "Which subscription do you have?",
      sub: sub ?? "Instrument will use it for AI. You’ll sign in on their site, and you’ll have the option to add a free Instrument account after that.",
      body: setupRows(
        [
          ["openai", "ChatGPT", "Plus, Pro or another paid plan"],
          ["claude", "Claude", "Pro, Max or another paid plan"],
          ["grok", "Grok", "Your plan needs to include Grok API access."],
        ].map(([key, title, line]) => [brandTile(key, { size: 40 }), title, line, (pick[key] ?? ((b) => b))(button("Sign in", { cls: "w-29" }))]),
      ),
    }),
    foot: setupFoot({ next: "" }),
  });

/** The free Instrument account, offered after a subscription or a key (free-account.tsx): three perk tiles, Continue with Google, and Not now in the footer. `plan` names the subscription just signed in to; `waiting` is Google's turn in the browser, the wait in place of the tiles and the button. */
const setupFreeAccount = ({ plan = "ChatGPT", waiting = false } = {}) =>
  setupWin({
    body: waiting
      ? setupPage({
          align: "center",
          hero: brandMark("size-16"),
          title: "Finish in your browser",
          sub: "Sign in with Google, then return here.",
          body: setupWebsiteWait("Signing in with Google in your browser"),
        })
      : setupPage({
      align: "center",
      title: "Add a free Instrument account",
      sub: `Sign in with Google for a few extras that work with any AI. It’s free, and ${plan ? `it doesn’t count against your ${plan} plan` : "it doesn’t use your plan or your key"}.`,
      body: `<div class="mt-7 flex max-w-full flex-wrap justify-center gap-1">${[
        ["globe-simple", "bg-[#c8fae5]", "Web search", "Fast, up-to-date answers from the web"],
        ["microphone", "bg-[#c8ecef]", "Dictation", "Talk to Instrument rather than typing"],
        ["image", "bg-[#f6e3cf]", "Images", "Make images in any chat with ChatGPT’s image generation"],
      ]
        .map(([icon, tint, title, line]) => `<div class="flex min-h-35 w-58 flex-col gap-3 rounded-[20px] border border-border bg-card p-4"><span class="flex size-9 items-center justify-center rounded-[11px] ${tint}"><i class="ph ph-${icon} text-[20px]"></i></span><div class="flex flex-col gap-0.5"><p class="text-sm font-medium">${title}</p><p class="text-xs text-muted-foreground">${line}</p></div></div>`)
        .join("")}</div>
      <div class="mt-8">${setupButton("Continue with Google", { marks: brand("google"), w: "px-5" })}</div>`,
    }),
    foot: setupFoot({ next: "", skip: "Not now" }),
  });

/** A model to pick (model-row.tsx ModelRow), 48 tall: the radio, the maker's mark, the name and its quieter line, Recommended or Current, on the pale brand fill when picked. */
const setupModelRow = ([name, mark, sub = "", tag = ""], picked = false) =>
  `<div class="flex h-12 w-full items-center gap-3.5 rounded-xl px-4 ${picked ? "bg-brand-50" : ""}"><span class="grid size-5 shrink-0 place-items-center rounded-full ${picked ? "border-[1.5px] border-brand-600" : "border border-gray-400"} bg-card">${picked ? `<span class="size-2.5 rounded-full bg-brand-600"></span>` : ""}</span>${brand(mark, "size-5")}<span class="flex min-w-0 flex-1 items-center gap-2 text-sm"><span class="truncate font-medium">${name}</span>${sub ? `<span class="truncate text-gray-400">${sub}</span>` : ""}${tag ? `<span class="shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${tag === "Current" ? "ml-auto bg-black/5 text-gray-600" : "bg-brand-50 text-brand-700"}">${tag}</span>` : ""}</span></div>`;

/**
 * The main model (model.tsx): after a subscription's sign-in its tile over "Pick your
 * main <plan> model", the line saying what is connected, and the short list of models
 * in one card, a hairline between rows but none beside the picked one. `models` are
 * [name, mark, line, tag]; `pick` the index picked. Past a few the app draws a 380px
 * box with "Search n models" over Suggested and a group per maker instead.
 */
const setupModel = ({
  plan = "ChatGPT",
  mark = "openai",
  sub = "ChatGPT is connected. New chats start with your default model. You can change it any time.",
  models = [
    ["GPT-5.2", "openai", "", "Recommended"],
    ["GPT-5.2 Thinking", "openai"],
    ["GPT-5.1 Codex", "openai"],
    ["GPT-5 mini", "openai"],
  ],
  pick = 0,
} = {}) =>
  setupWin({
    body: setupPage({
      hero: plan ? brandTile(mark) : "",
      title: plan ? `Choose a default ${plan} model` : "Choose a default model",
      sub,
      body: `<div class="mt-7 flex w-140 max-w-full flex-col rounded-2xl border border-border bg-card p-2">${models
        .map((m, i) => `${i ? `<div class="ml-13 h-px ${i === pick || i - 1 === pick ? "" : "bg-gray-100"}"></div>` : ""}${setupModelRow(m, i === pick)}`)
        .join("")}</div>`,
    }),
    foot: setupFoot(),
  });

/** The Mac's notification as notification-preview.tsx draws it: a frosted banner in a corner of the screen's edge. */
const notificationPicture = `<div class="relative h-41 w-117.5 overflow-hidden"><div class="absolute inset-0 opacity-75 [mask-composite:intersect] [mask-image:linear-gradient(17deg,transparent_49%,black_97%),linear-gradient(90deg,transparent_12%,black_45%)]"><div class="absolute inset-x-0 top-0 h-49 rounded-[20px] border border-gray-300 bg-black/4"></div></div><div class="absolute top-7.5 left-7.5 flex w-102.5 items-center gap-3 rounded-2xl bg-black/5 p-3.5">${brandMark("size-12 shadow-none")}<div class="min-w-0 flex-1"><div class="flex justify-between text-gray-400"><span class="text-[11px] font-medium tracking-[0.04em]">INSTRUMENT</span><span class="text-xs">now</span></div><p class="text-sm font-semibold">This is an example notification</p><p class="text-sm text-gray-600">Instrument will tell you when it’s done working</p></div></div></div>`;

/**
 * Notifications (notifications.tsx), on the Mac only: the example notification, the
 * title, and the row in its `state`: ask (Allow), asking, sent, allowed, off or
 * blocked. The footer's Continue reads Skip, plain, until they're allowed.
 */
const setupNotifications = ({ state = "ask" } = {}) => {
  const row = {
    ask: { icon: "bell-simple", title: "Allow notifications?", line: "For completed tasks and questions", end: setupRowButton("Allow", { primary: true, large: true }) },
    asking: { icon: "circle-notch", title: "Check the top-right corner of your screen", line: "Your Mac is asking whether Instrument can send you notifications." },
    sent: { icon: "bell-ringing", title: "Click the notification Instrument just sent", line: "If it didn’t show up, try sending again.", end: setupRowButton("Send again") },
    allowed: { icon: "bell-simple", title: "Notifications", line: "Finished tasks and questions", end: `<span class="flex items-center gap-1.5 text-sm font-medium text-brand-700"><i class="ph ph-check-circle text-[16px]"></i>Allowed</span>` },
    off: { icon: "bell-simple-slash", muted: true, title: "Notifications are turned off", line: "Your computer is blocking them for Instrument. Enable them in settings.", end: setupRowButton("Open settings") },
    blocked: { icon: "bell-simple-slash", muted: true, title: "Your Mac turned off notifications for Instrument", line: "This happened without asking you. You can skip this step for now." },
  }[state];
  const on = state === "allowed" || state === "sent";
  return setupWin({
    body: setupPage({
      cls: "pt-22",
      hero: notificationPicture,
      title: "Allow Instrument to notify you",
      sub: "Get a heads-up when a task is done or needs you",
      body: `<div class="mt-8">${setupRow(row)}</div>`,
    }),
    foot: setupFoot({ next: on ? "Continue" : "Skip", tone: state === "allowed" ? "brand" : "quiet" }),
  });
};

/** The app drawn small in one theme (look.tsx AppPicture), 232x150. */
const themePicture = (dark) => {
  const line = dark ? "bg-gray-700" : "bg-gray-200";
  return `<span class="absolute inset-0 ${dark ? "bg-gray-900" : "bg-gray-200"}"><span class="absolute top-6 left-2 size-2.5 rounded-full bg-brand-600"></span>${[40, 53, 66, 79].map((t) => `<span class="absolute left-2.5 size-1.75 rounded-xs ${dark ? "bg-gray-600" : "bg-gray-300"}" style="top:${t}px"></span>`).join("")}<span class="absolute top-5 left-6.5 h-31 w-50 overflow-hidden rounded-md ${dark ? "bg-gray-800" : "bg-white"}"><span class="absolute top-0 left-19 h-full w-px ${line}"></span>${[[7, 55.8], [17, 43.4], [27, 49.6], [37, 37.2], [47, 46.5]].map(([t, w]) => `<span class="absolute left-1.75 h-1 rounded-xs ${line}" style="top:${t}px;width:${w}px"></span>`).join("")}<span class="absolute top-2 left-33 h-2.5 w-15 rounded-[5px] bg-brand-100 ${dark ? "opacity-55" : ""}"></span><span class="absolute top-6 left-21 h-4 w-21.5 rounded-[5px] ${line}"></span><span class="absolute top-11.5 left-21 h-2.5 w-16 rounded-[5px] ${line}"></span></span></span>`;
};

/** "Pick a theme" (look.tsx): Light, Dark and System as pictures of the app on a faint white tray, `pick` ringed in the brand. */
const setupTheme = ({ pick = "Light" } = {}) =>
  setupWin({
    body: setupPage({
      align: "center",
      title: "Pick a theme",
      sub: "You can change this any time in Settings",
      body: `<div class="mt-8 flex items-center gap-5 rounded-[32px] border-2 border-white/30 bg-white/30 p-6">${["Light", "Dark", "System"]
        .map(
          (t) =>
            `<div class="flex flex-col items-center gap-3"><span class="rounded-2xl p-1.25 ${t === pick ? "ring-3 ring-brand-500 inset-ring inset-ring-brand-500" : "bg-card shadow-xs"}"><span class="relative block h-37.5 w-58 overflow-hidden rounded-[11px]">${t === "System" ? `${themePicture(false)}<span class="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">${themePicture(true)}</span>` : themePicture(t === "Dark")}</span></span><span class="text-sm font-medium ${t === pick ? "" : "text-muted-foreground"}">${t}</span></div>`,
        )
        .join("")}</div>`,
    }),
    foot: setupFoot(),
  });

/** The last page (look.tsx AllSetPage): the 88px icon, "Instrument is ready, <name>" (the name only from an Instrument account), and Open Instrument, which finishes setup. */
const setupAllSet = ({ name = "Sam" } = {}) =>
  setupWin({
    body: setupPage({
      align: "center",
      hero: `<div class="mb-4">${brandMark("size-22")}</div>`,
      title: name ? `Instrument is ready, ${name}` : "Instrument is ready",
      body: `<div class="mt-8">${setupButton("Open Instrument", { tone: "brand", w: "" })}</div>`,
    }),
    foot: setupFoot({ back: false, next: "" }),
  });
