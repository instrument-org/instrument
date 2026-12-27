// ---- setup ------------------------------------------------------------------------
// Setup over the whole app window, drawn at a first launch's 1240x840 (WINDOW_WIDTH and
// WINDOW_HEIGHT in app-window-options.ts). Measured 2026-12-24 in a first
// launch (studio-drive's scenario `new`); no snapshot state reaches Setup. It draws setup-host.tsx (the ground, its glow, the 40px
// band), setup-page.tsx (the page: picture, serif title, gray line, footer),
// setup-row.tsx, brand-tile.tsx, model-row.tsx and folder-row.tsx (the rows and cards,
// PlaceRow for the folder's iCloud Drive choice), setup-website-wait.tsx and
// website-wait-row.tsx (a page's wait on the browser), terms-footer.tsx,
// notification-preview.tsx, and each step in SETUP_STEPS' order
// (step-pages.tsx): welcome-back.tsx, folder.tsx (Welcome, then the folder),
// choose-ai.tsx (the choices, then the subscriptions), free-account.tsx, model.tsx,
// apps.tsx, notifications.tsx and look.tsx (the theme, then All set); text-size.tsx, after
// the folder, has no piece here. A first launch runs Welcome, the folder, the text size, Which AI, (a subscription's free account), the main model, the apps,
// notifications and the theme; Welcome back stands first for someone coming from the beta.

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
    <h1 class="max-w-235 text-center font-serif text-3xl/[38px] font-normal">${title}</h1>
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

/** The images setup's pictures use, as the app has them (assets/setup). */
const SETUP_URI = {
  photo: "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjUyIiBoZWlnaHQ9IjY0IiB2aWV3Qm94PSIwIDAgNTIgNjQiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJGcmFtZSI+CjxyZWN0IHdpZHRoPSI1MiIgaGVpZ2h0PSI2NCIgcng9IjUiIGZpbGw9InVybCgjcGFpbnQwX2xpbmVhcl8wXzMwOCkiLz4KPGNpcmNsZSBpZD0iRWxsaXBzZSIgY3g9IjE2IiBjeT0iMTcuOCIgcj0iNSIgZmlsbD0iI0ZGRjVERSIvPgo8ZyBpZD0iRnJhbWVfMiIgY2xpcC1wYXRoPSJ1cmwoI2NsaXAwXzBfMzA4KSI+CjxwYXRoIGlkPSJWZWN0b3IiIGQ9Ik0wIDM5LjQ2NjdDOC4zMiAzMy4wNjY3IDE2LjY0IDM0LjEzMzMgMjQuOTYgMzguNEMzMy4yOCA0Mi42NjY3IDQxLjYgNDMuNzMzMyA1MiAzNi4yNjY3VjY0SDBWMzkuNDY2N1oiIGZpbGw9IiNEOTkyNjIiLz4KPHBhdGggaWQ9IlZlY3Rvcl8yIiBkPSJNMCA0NS44NjY3QzEwLjQgMzkuNDY2NyAyMS44NCA0MS42IDMxLjIgNDQuOEM0MC41NiA0OCA0NC43MiA0OCA1MiA0My43MzMzVjY0SDBWNDUuODY2N1oiIGZpbGw9IiNCODY5M0YiLz4KPC9nPgo8L2c+CjxkZWZzPgo8bGluZWFyR3JhZGllbnQgaWQ9InBhaW50MF9saW5lYXJfMF8zMDgiIHgxPSIyNiIgeTE9IjAiIHgyPSIyNiIgeTI9IjY0IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CjxzdG9wIHN0b3AtY29sb3I9IiM5Q0MyRTMiLz4KPHN0b3Agb2Zmc2V0PSIwLjQyIiBzdG9wLWNvbG9yPSIjRERFM0UyIi8+CjxzdG9wIG9mZnNldD0iMC42MiIgc3RvcC1jb2xvcj0iI0Y1RDdBNiIvPgo8c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNFQ0I2ODQiLz4KPC9saW5lYXJHcmFkaWVudD4KPGNsaXBQYXRoIGlkPSJjbGlwMF8wXzMwOCI+CjxyZWN0IHdpZHRoPSI1MiIgaGVpZ2h0PSIzMiIgZmlsbD0id2hpdGUiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDAgMzIpIi8+CjwvY2xpcFBhdGg+CjwvZGVmcz4KPC9zdmc+Cg==",
  folderBack: "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjE5MCIgaGVpZ2h0PSIxOTAiIHZpZXdCb3g9IjAgMCAxOTAgMTkwIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPgo8ZyBpZD0iRm9sZGVyIGJhY2siPgo8cGF0aCBpZD0iVmVjdG9yIiBkPSJNOC45MDYyNSA1NC4xNzk3VjMzLjM5ODRDOC45MDYyNSAyNy40NjA5IDExLjg3NSAyNC40OTIyIDE3LjgxMjUgMjQuNDkyMkg1My44MDg2QzU2LjUyOTkgMjQuNDkyMiA1OC43NTY1IDI1LjYwNTUgNjAuNDg4MyAyNy44MzJMNjQuOTQxNCAzMy4zOTg0QzY2LjE3ODQgMzQuODgyOCA2OC4wMzM5IDM1LjYyNSA3MC41MDc4IDM1LjYyNUgxNzIuMTg4QzE3OC4xMjUgMzUuNjI1IDE4MS4wOTQgMzguNTkzOCAxODEuMDk0IDQ0LjUzMTJWMTUzLjYzM0MxODEuMDk0IDE2MC41NiAxNzcuNjMgMTY0LjAyMyAxNzAuNzAzIDE2NC4wMjNIMTkuMjk2OUMxMi4zNjk4IDE2NC4wMjMgOC45MDYyNSAxNjAuNTYgOC45MDYyNSAxNTMuNjMzVjU0LjE3OTdaIiBmaWxsPSJ1cmwoI3BhaW50MF9saW5lYXJfMF8zMDUpIiBzdHJva2Utd2lkdGg9IjAuNzQyMTg4IiBzdHJva2U9IiMxMjZGNjgiLz4KPC9nPgo8ZGVmcz4KPGxpbmVhckdyYWRpZW50IGlkPSJwYWludDBfbGluZWFyXzBfMzA1IiB4MT0iOC45MDYyNSIgeTE9IjI0LjQ5MjIiIHgyPSI4LjkwNjI1IiB5Mj0iMTY0LjAyMyIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgo8c3RvcCBzdG9wLWNvbG9yPSIjMzZCNUFEIi8+CjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzBCNjI1QiIvPgo8L2xpbmVhckdyYWRpZW50Pgo8L2RlZnM+Cjwvc3ZnPgo=",
  folderFront: "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjE5MCIgaGVpZ2h0PSIxOTAiIHZpZXdCb3g9IjAgMCAxOTAgMTkwIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPgo8ZyBpZD0iRm9sZGVyIGZyb250Ij4KPHBhdGggaWQ9IlZlY3RvciIgb3BhY2l0eT0iMC4xOCIgZD0iTTE2LjMyODEgNTQuMTc5N0gxNzMuNjcyQzE3OS4xMTUgNTQuMTc5NyAxODEuODM2IDU2LjkwMSAxODEuODM2IDYyLjM0MzhWMTU1LjQ4OEMxODEuODM2IDE2MS42NzMgMTc4Ljc0MyAxNjQuNzY2IDE3Mi41NTkgMTY0Ljc2NkgxNy40NDE0QzExLjI1NjUgMTY0Ljc2NiA4LjE2NDA2IDE2MS42NzMgOC4xNjQwNiAxNTUuNDg4VjYyLjM0MzhDOC4xNjQwNiA1Ni45MDEgMTAuODg1NCA1NC4xNzk3IDE2LjMyODEgNTQuMTc5N1oiIGZpbGw9IiMwNTNGM0IiLz4KPHBhdGggaWQ9IlZlY3Rvcl8yIiBkPSJNMTczLjMwMSA1MS45NTMxSDE2LjY5OTJDMTEuOTg1NCA1MS45NTMxIDguMTY0MDYgNTUuNzc0NCA4LjE2NDA2IDYwLjQ4ODNWMTU1LjQ4OEM4LjE2NDA2IDE2MC4yMDIgMTEuOTg1NCAxNjQuMDIzIDE2LjY5OTIgMTY0LjAyM0gxNzMuMzAxQzE3OC4wMTUgMTY0LjAyMyAxODEuODM2IDE2MC4yMDIgMTgxLjgzNiAxNTUuNDg4VjYwLjQ4ODNDMTgxLjgzNiA1NS43NzQ0IDE3OC4wMTUgNTEuOTUzMSAxNzMuMzAxIDUxLjk1MzFaIiBmaWxsPSJ1cmwoI3BhaW50MF9saW5lYXJfMF8yNzYpIiBzdHJva2Utd2lkdGg9IjAuNzQyMTg4IiBzdHJva2U9IiM1RkM0QjgiIHN0cm9rZS1vcGFjaXR5PSIwLjYiLz4KPHBhdGggaWQ9IlZlY3Rvcl8zIiBkPSJNMTYuNjk5MiA1My4wNjY0SDE3My4zMDEiIHN0cm9rZS13aWR0aD0iMC43NDIxODgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlPSIjODVEOENGIiBzdHJva2Utb3BhY2l0eT0iMC4zNSIvPgo8ZyBpZD0iR3JvdXAgNCI+CjxwYXRoIGlkPSJWZWN0b3JfNCIgb3BhY2l0eT0iMC40IiBkPSJNNjMuMDQ2NSA5Ny4wOTY2QzY1LjQyODMgOTAuNjIxOCA2OS43NzI5IDg1LjAyNzYgNzUuNDg5OSA4MS4wNzQyQzgxLjIwNjggNzcuMTIwOCA4OC4wMTg3IDc1IDk1IDc1QzEwMS45ODEgNzUgMTA4Ljc5MyA3Ny4xMjA4IDExNC41MSA4MS4wNzQyQzEyMC4yMjcgODUuMDI3NiAxMjQuNTcyIDkwLjYyMTggMTI2Ljk1MyA5Ny4wOTY2SDYzLjA0NjVaTTYxLjY4NjggMTAxLjc5Mkg4NS40ODE5Qzg3LjI4NSAxMDEuNzkyIDg5LjAxNDMgMTAyLjQ5OSA5MC4yODkzIDEwMy43NTdDOTEuNTY0MyAxMDUuMDE1IDkyLjI4MDYgMTA2LjcyMSA5Mi4yODA2IDEwOC41QzkyLjI4MDYgMTEwLjI3OSA5MS41NjQzIDExMS45ODUgOTAuMjg5MyAxMTMuMjQzQzg5LjAxNDMgMTE0LjUwMSA4Ny4yODUgMTE1LjIwOCA4NS40ODE5IDExNS4yMDhINjEuNjg2OEM2MC43NzExIDExMC43ODIgNjAuNzcxMSAxMDYuMjE4IDYxLjY4NjggMTAxLjc5MlpNMTI4LjMxMyAxMDEuNzkySDEwNC41MThDMTAyLjcxNSAxMDEuNzkyIDEwMC45ODYgMTAyLjQ5OSA5OS43MTA3IDEwMy43NTdDOTguNDM1NyAxMDUuMDE1IDk3LjcxOTQgMTA2LjcyMSA5Ny43MTk0IDEwOC41Qzk3LjcxOTQgMTEwLjI3OSA5OC40MzU3IDExMS45ODUgOTkuNzEwNyAxMTMuMjQzQzEwMC45ODYgMTE0LjUwMSAxMDIuNzE1IDExNS4yMDggMTA0LjUxOCAxMTUuMjA4SDEyOC4zMTNDMTI5LjIyOSAxMTAuNzgyIDEyOS4yMjkgMTA2LjIxOCAxMjguMzEzIDEwMS43OTJaTTYzLjA0NjUgMTE5LjkwM0gxMjYuOTUzQzEyNC41NzIgMTI2LjM3OCAxMjAuMjI3IDEzMS45NzIgMTE0LjUxIDEzNS45MjZDMTA4Ljc5MyAxMzkuODc5IDEwMS45ODEgMTQyIDk1IDE0MkM4OC4wMTg3IDE0MiA4MS4yMDY4IDEzOS44NzkgNzUuNDg5OSAxMzUuOTI2QzY5Ljc3MjkgMTMxLjk3MiA2NS40MjgzIDEyNi4zNzggNjMuMDQ2NSAxMTkuOTAzWiIgZmlsbD0iIzY3QzFCNiIvPgo8cGF0aCBpZD0iVmVjdG9yXzUiIG9wYWNpdHk9IjAuODUiIGQ9Ik02My4wNDY1IDk1LjQyNjRDNjUuNDI4MyA4OC44NTUgNjkuNzcyOSA4My4xNzcyIDc1LjQ4OTkgNzkuMTY0OEM4MS4yMDY4IDc1LjE1MjUgODguMDE4NyA3MyA5NSA3M0MxMDEuOTgxIDczIDEwOC43OTMgNzUuMTUyNSAxMTQuNTEgNzkuMTY0OEMxMjAuMjI3IDgzLjE3NzIgMTI0LjU3MiA4OC44NTUgMTI2Ljk1MyA5NS40MjY0SDYzLjA0NjVaTTYxLjY4NjggMTAwLjE5Mkg4NS40ODE5Qzg3LjI4NSAxMDAuMTkyIDg5LjAxNDMgMTAwLjkwOSA5MC4yODkzIDEwMi4xODZDOTEuNTY0MyAxMDMuNDYzIDkyLjI4MDYgMTA1LjE5NCA5Mi4yODA2IDEwN0M5Mi4yODA2IDEwOC44MDYgOTEuNTY0MyAxMTAuNTM3IDkwLjI4OTMgMTExLjgxNEM4OS4wMTQzIDExMy4wOTEgODcuMjg1IDExMy44MDggODUuNDgxOSAxMTMuODA4SDYxLjY4NjhDNjAuNzcxMSAxMDkuMzE2IDYwLjc3MTEgMTA0LjY4NCA2MS42ODY4IDEwMC4xOTJaTTEyOC4zMTMgMTAwLjE5MkgxMDQuNTE4QzEwMi43MTUgMTAwLjE5MiAxMDAuOTg2IDEwMC45MDkgOTkuNzEwNyAxMDIuMTg2Qzk4LjQzNTcgMTAzLjQ2MyA5Ny43MTk0IDEwNS4xOTQgOTcuNzE5NCAxMDdDOTcuNzE5NCAxMDguODA2IDk4LjQzNTcgMTEwLjUzNyA5OS43MTA3IDExMS44MTRDMTAwLjk4NiAxMTMuMDkxIDEwMi43MTUgMTEzLjgwOCAxMDQuNTE4IDExMy44MDhIMTI4LjMxM0MxMjkuMjI5IDEwOS4zMTYgMTI5LjIyOSAxMDQuNjg0IDEyOC4zMTMgMTAwLjE5MlpNNjMuMDQ2NSAxMTguNTc0SDEyNi45NTNDMTI0LjU3MiAxMjUuMTQ1IDEyMC4yMjcgMTMwLjgyMyAxMTQuNTEgMTM0LjgzNUMxMDguNzkzIDEzOC44NDggMTAxLjk4MSAxNDEgOTUgMTQxQzg4LjAxODcgMTQxIDgxLjIwNjggMTM4Ljg0OCA3NS40ODk5IDEzNC44MzVDNjkuNzcyOSAxMzAuODIzIDY1LjQyODMgMTI1LjE0NSA2My4wNDY1IDExOC41NzRaIiBmaWxsPSIjMDc1QjU1Ii8+CjwvZz4KPC9nPgo8ZGVmcz4KPGxpbmVhckdyYWRpZW50IGlkPSJwYWludDBfbGluZWFyXzBfMjc2IiB4MT0iOC4xNjQwNiIgeTE9IjUxLjk1MzEiIHgyPSIyMi45NTk5IiB5Mj0iMTY2LjU5NyIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgo8c3RvcCBzdG9wLWNvbG9yPSIjMjQ5Rjk4Ii8+CjxzdG9wIG9mZnNldD0iMC40OCIgc3RvcC1jb2xvcj0iIzE0ODE3QiIvPgo8c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMwQzYwNTkiLz4KPC9saW5lYXJHcmFkaWVudD4KPC9kZWZzPgo8L3N2Zz4K",
  folderShadow: "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjE2MC40IiBoZWlnaHQ9IjM4IiB2aWV3Qm94PSIwIDAgMTYwLjQgMzgiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJTaGFkb3ciIGZpbHRlcj0idXJsKCNmaWx0ZXIwX2ZfMF8zMDcpIj4KPGVsbGlwc2UgY3g9IjgwLjIiIGN5PSIxOSIgcng9IjcyLjIiIHJ5PSIxMSIgZmlsbD0iIzBCNEE0MyIgZmlsbC1vcGFjaXR5PSIwLjIyIi8+CjwvZz4KPGRlZnM+CjxmaWx0ZXIgaWQ9ImZpbHRlcjBfZl8wXzMwNyIgeD0iMCIgeT0iMCIgd2lkdGg9IjE2MC40IiBoZWlnaHQ9IjM4IiBmaWx0ZXJVbml0cz0idXNlclNwYWNlT25Vc2UiIGNvbG9yLWludGVycG9sYXRpb24tZmlsdGVycz0ic1JHQiI+CjxmZUZsb29kIGZsb29kLW9wYWNpdHk9IjAiIHJlc3VsdD0iQmFja2dyb3VuZEltYWdlRml4Ii8+CjxmZUJsZW5kIG1vZGU9Im5vcm1hbCIgaW49IlNvdXJjZUdyYXBoaWMiIGluMj0iQmFja2dyb3VuZEltYWdlRml4IiByZXN1bHQ9InNoYXBlIi8+CjxmZUdhdXNzaWFuQmx1ciBzdGREZXZpYXRpb249IjQiIHJlc3VsdD0iZWZmZWN0MV9mb3JlZ3JvdW5kQmx1cl8wXzMwNyIvPgo8L2ZpbHRlcj4KPC9kZWZzPgo8L3N2Zz4K",
};

/**
 * The six little pages of setup's pictures (work-illustrations.tsx), at their size in the
 * 560-wide pictures: sheet, page, doc, chart, photo, pdf. `at` places and tilts it.
 * `scale` is the picture's own, which keeps each page's 9px corner and 1px edge on screen.
 */
const setupVignette = (kind, at = "", { scale = 1 } = {}) => {
  const bar = (cls, style = "") => `<span class="absolute rounded-xs ${cls}" style="${style}"></span>`;
  const [size, inner] = {
    sheet: [
      "h-16 w-23 bg-gray-200",
      [[0, 25.43], [26.43, 21.19], [48.62, 21.19], [70.81, 21.19]]
        .map(
          ([left, w], c) =>
            `<span class="absolute top-0 h-2.75 bg-brand-50" style="left:${left}px;width:${w}px"><span class="absolute top-[4.5px] left-0.75 h-0.5 w-3 rounded-[1px] bg-brand-700 opacity-45"></span></span>${[12, 24, 36, 48, 60]
              .map((top) => `<span class="absolute h-2.75 ${c ? "bg-white" : "bg-gray-50"} ${top === 36 && c === 2 ? "border-2 border-brand-500" : ""}" style="left:${left}px;top:${top}px;width:${w}px">${c ? "" : `<span class="absolute top-[4.5px] left-0.75 h-0.5 w-3.5 rounded-[1px] bg-gray-600 opacity-30"></span>`}</span>`)
              .join("")}`,
        )
        .join(""),
    ],
    doc: ["h-20 w-24 bg-white", bar("top-2.25 left-2.25 h-1 bg-yellow-300", "width:29.6px") + bar("top-4.5 left-2.25 h-1.5 bg-gray-300", "width:62.4px") + [[31, 73.3], [39, 59.3], [47, 68.6], [55, 46.8]].map(([top, w]) => bar("left-2.25 h-0.75 bg-gray-200", `top:${top}px;width:${w}px`)).join("")],
    page: ["h-18.5 w-25 bg-white", `<span class="absolute inset-x-0 top-0 h-3.5 bg-gray-100"></span>${bar("top-1 left-5.5 h-1.5 w-14 bg-white")}<span class="absolute top-5.25 left-1.75 h-6 w-21.5 rounded-[5px] bg-linear-to-b from-[#cddff2] to-[#eaf0f7]"></span>${bar("top-12.5 left-1.75 h-1 bg-gray-300", "width:67px")}${bar("left-1.75 h-0.75 bg-gray-200", "top:59px;width:81px")}${bar("left-1.75 h-0.75 bg-gray-200", "top:67px;width:60px")}`],
    chart: ["h-18 w-22 bg-white", bar("top-2 left-2 h-1 bg-gray-300", "width:38.9px") + bar("top-3.75 left-2 h-0.75 bg-gray-200", "width:24.5px") + [[8, 50.36, 17.64], [23.2, 41.12, 26.88], [38.4, 47, 21], [53.6, 29.36, 38.64], [68.8, 37.76, 30.24]].map(([left, top, h], n) => `<span class="absolute bg-brand-500 ${n === 3 ? "" : "opacity-30"}" style="left:${left}px;top:${top}px;width:11.2px;height:${h}px"></span>`).join("") + `<span class="absolute top-17 left-2 h-px w-18 bg-black/6"></span>`],
    photo: ["h-18 w-15 bg-white", `<img src="${SETUP_URI.photo}" class="absolute top-1 left-1 h-16 w-13 max-w-none" style="border-radius:${9 / scale - 4}px" alt="">`],
    pdf: ["flex h-17 w-14 items-center justify-center bg-white text-brand-500", `<i class="ph ph-file-pdf text-[22px]"></i>`],
  }[kind];
  return `<div class="absolute ${at}"><div class="relative overflow-hidden ${size}" style="border-radius:${9 / scale}px;box-shadow:0 0 0 ${1 / scale}px rgb(10 13 18/0.06),0 1px 2px -1px rgb(10 13 18/0.06),0 2px 4px 0 rgb(10 13 18/0.04)">${inner}</div></div>`;
};

/** Welcome's picture (welcome-burst.tsx): the app icon with the six pages around it, at rest, drawn 560 wide and scaled as the app does. */
const welcomeBurst = `<div class="relative h-37.5 w-107"><div class="absolute top-0 left-0 h-49 w-140 origin-top-left scale-[0.765]">${[
  ["sheet", "top-6 left-37.5 z-2 -rotate-6"],
  ["page", "top-[17px] left-77 z-2 rotate-5"],
  ["doc", "top-19.5 left-26 z-3 -rotate-9"],
  ["chart", "top-20 left-91 z-3 rotate-8"],
  ["photo", "top-28.5 left-47 z-4 rotate-7"],
  ["pdf", "top-29.5 left-80 z-4 -rotate-8"],
]
  .map(([kind, at]) => setupVignette(kind, at, { scale: 0.765 }))
  .join("")}<div class="absolute top-11 left-57 z-10">${brandMark("size-26 drop-shadow-md")}</div></div></div>`;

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

/** The folder's picture (folder-illustration.tsx PackedFolder): the Instrument folder with a photo, a sheet, a document, a chart and a PDF standing in it, on a 560x184 stage. */
const packedFolder = `<div class="relative h-46 w-140"><img src="${SETUP_URI.folderShadow}" class="absolute top-[164.3px] left-[199.8px] h-9.5 w-[160.4px] max-w-none" alt=""><img src="${SETUP_URI.folderBack}" class="absolute top-4.5 left-[185px] size-47.5 max-w-none" alt="">${[
  ["photo", "top-[42px] left-[143.2px] -rotate-60"],
  ["pdf", "top-[39.25px] left-[359.45px] rotate-60"],
  ["sheet", "top-[6.28px] left-46 -rotate-30"],
  ["chart", "top-[2.82px] left-71 rotate-30"],
  ["doc", "top-[6px] left-58"],
]
  .map(([kind, at]) => setupVignette(kind, at))
  .join("")}<img src="${SETUP_URI.folderFront}" class="absolute top-4.5 left-[185px] size-47.5 max-w-none" alt=""></div>`;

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
          <div class="flex min-w-0 items-center gap-3 px-4 py-3"><span class="flex w-7 shrink-0 justify-center">${fileMark("folder", "text-[20px]")}</span><span class="flex min-w-0 flex-1 flex-col gap-0.5"><span class="flex min-w-0 items-center text-sm font-medium">${path.map((p, i) => `${i ? `${pathSeparator}` : ""}<span class="${i < path.length - 1 ? "text-muted-foreground" : ""}">${p}</span>`).join("")}</span>${line ? `<span class="text-xs text-muted-foreground">${line}</span>` : ""}</span>${button("Change", { tone: "outline", cls: "px-3" })}</div>
          ${note ? `<div class="px-2 pb-2"><div class="flex items-center gap-4 rounded-2xl border border-black/5 bg-brown-100 px-4 py-3"><span class="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-brown-300 text-brown-700"><i class="ph ph-${note[3] ?? "shield-warning"} text-[20px]"></i></span><div class="min-w-0 flex-1"><p class="text-sm font-medium text-pretty">${note[0]}</p><p class="text-xs/4.5 text-pretty text-gray-600">${note[1]}</p></div>${note[2] ? setupRowButton(note[2]) : ""}</div></div>` : ""}
        </div>
      </div>`,
    }),
    foot: setupFoot(),
  });

/** A page's wait on the browser (SetupWebsiteWait), under its title: the spinner and what it waits for (`waiting`), then Reopen the page as wide as the page's buttons, and Cancel as a quiet link under it. */
const setupWebsiteWait = (waiting) =>
  `<div class="mt-6 flex w-95 max-w-full flex-col items-center">${waiting ? `<div class="flex items-center justify-center gap-2.5 text-sm text-muted-foreground">${spinner("text-[18px]")}<span>${waiting}</span></div>` : ""}${setupButton("Reopen the page", { w: "mt-6 w-95" })}${button("Cancel", { tone: "ghost-muted", cls: "mt-1.5 px-5" })}</div>`;

/**
 * "Which AI should Instrument use?", the step a new person signs in on (choose-ai.tsx
 * ChoicesPage): Google's button for the Instrument plan (with `trialDays`, the trial
 * the server offers; `signedIn` makes it See plans), Use an existing subscription,
 * then Or use an API key or local model (setupProviders), and the terms at the foot.
 * `waiting` is the browser's turn: the app icon over "Finish in your browser" and the
 * wait, with only Reopen the page and Cancel. `passedOnPlan`, back from the plans without
 * one, puts the subscription first.
 */
const setupChooseAI = ({ waiting = false, signedIn = false, passedOnPlan = false, trialDays = 7, google = (b) => b, subs = (b) => b } = {}) => {
  const instrument = google(setupButton(signedIn ? "See plans" : trialDays ? "Sign in to try Instrument’s AI free" : "Sign in to use Instrument’s AI", { marks: signedIn ? "" : brand("google") }));
  const subscription = subs(setupButton("Use an existing subscription", { marks: `${brand("openai")}${brand("claude")}${brand("grok")}` }));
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
      body: waiting
        ? setupWebsiteWait(signedIn ? "Choosing a plan in your browser" : "Signing in with Google in your browser")
        : `<div class="mt-10 flex w-95 max-w-full flex-col gap-3">${passedOnPlan ? subscription + instrument : instrument + subscription}</div>
      <span class="mt-3 flex h-9 items-center px-5 text-sm font-medium text-muted-foreground">Or use an API key or local model</span>`,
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
          ["grok", "Grok", "Plus, Premium or another paid plan"],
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
      sub: `Sign in with Google for a few extras that work with any AI. It’s free, and ${plan ? `it doesn’t count against your ${plan} subscription` : "it doesn’t use your subscription or your key"}.`,
      body: `<div class="mt-7 flex max-w-full flex-wrap justify-center gap-3">${[
        ["globe-simple", "bg-[#c8fae5]", "Web search", "Fast, up-to-date answers from the web"],
        ["microphone", "bg-[#c8ecef]", "Dictation", "Talk to Instrument rather than typing"],
        ["image", "bg-[#f6e3cf]", "Images", "ChatGPT’s image generation, in any chat"],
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
    ["GPT-6.1 Sol", "openai", "", "Recommended"],
    ["GPT-6 Astra", "openai"],
    ["GPT-6 Luna", "openai"],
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

/** The search over a setup list: white, `ph` its hint, 40px high or `h` in Tailwind's scale. */
const setupSearch = (ph, h = "h-10") =>
  `<div class="flex ${h} w-full shrink-0 items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 text-sm text-muted-foreground shadow-xs"><i class="ph ph-magnifying-glass text-[16px]"></i>${ph}</div>`;

/** "Add an AI provider" (choose-ai.tsx KeyPage), from Or use an API key or local model: a search over every provider on a row of its own under API keys, `rows` as [mark, name, line], the list fading at the footer. */
const setupProviders = ({
  rows = [
    ["openrouter", "OpenRouter", "Access an extensive catalog of models across providers"],
    ["anthropic", "Anthropic", "Claude models from Anthropic"],
    ["openai", "OpenAI", "GPT and reasoning models from OpenAI"],
    ["gemini", "Google", "Google AI Studio with Gemini and other models"],
    ["deepseek", "DeepSeek", "Advanced reasoning models with strong coding and mathematical capabilities"],
    ["minimax", "MiniMax", "MiniMax models"],
  ],
} = {}) =>
  setupWin({
    body: setupPage({
      title: "Add an AI provider",
      sub: "Use your own key from an AI company, or a model running on your computer.",
      body: `<div class="mt-6 flex w-130 max-w-full flex-col">${setupSearch("Search providers", "h-9")}<p class="pt-5 pb-2.5 pl-0.5 text-xs font-medium text-muted-foreground">API keys</p><div class="overflow-hidden rounded-xl border border-border bg-card">${rows
        .map(([mark, name, line], i) => `<div class="flex h-14 items-center gap-4 px-5 ${i ? "border-t border-border" : ""}">${brand(mark, "size-5")}<span class="flex min-w-0 flex-1 flex-col"><span class="text-sm font-medium">${name}</span><span class="truncate text-xs text-muted-foreground">${line}</span></span><i class="ph ph-caret-right text-[14px] text-muted-foreground"></i></div>`)
        .join("")}</div></div>`,
    }),
    foot: setupFoot({ next: "" }),
  });

/**
 * "Which apps do you use?" (apps.tsx), between the main model and notifications: a search,
 * the chips, the apps found on this Mac (`here`) over the popular ones (`popular`), three
 * to a row, each [mark, name]; `picked` names wear the brand's edge and a tick. Skip in the
 * footer, with Continue beside it once any is picked.
 */
const setupApps = ({
  here = [["slack", "Slack"], ["figma", "Figma"], ["zoom", "Zoom"]],
  popular = [["notion", "Notion"], ["gmail", "Gmail"], ["googlecalendar", "Google Calendar"], ["linear", "Linear"], ["asana", "Asana"], ["trello", "Trello"], ["todoist", "Todoist"], ["github", "GitHub"], ["spotify", "Spotify"], ["strava", "Strava"], ["hubspot", "HubSpot"], ["calendly", "Calendly"]],
  picked = [],
} = {}) => {
  const tile = ([mark, name]) =>
    `<div class="flex h-13 min-w-0 items-center gap-3 rounded-xl border px-3.5 ${picked.includes(name) ? "border-brand-600 bg-brand-50" : "border-border bg-card shadow-xs"}"><span class="grid size-8 shrink-0 place-items-center">${brand(mark, "size-6.5")}</span><span class="min-w-0 flex-1 truncate text-sm font-medium">${name}</span>${picked.includes(name) ? `<span class="grid size-5 shrink-0 place-items-center rounded-full bg-brand-600 text-white"><i class="ph ph-check text-[12px]"></i></span>` : ""}</div>`;
  const section = (label, apps, cls) => (apps.length ? `<section class="${cls}"><p class="pb-2.5 pl-0.5 text-xs font-medium text-muted-foreground">${label}</p><div class="grid grid-cols-3 gap-2">${apps.map(tile).join("")}</div></section>` : "");
  return setupWin({
    body: setupPage({
      title: "Which apps do you use?",
      sub: "Pick the apps you use most, so you can work with them in your chats.",
      body: `<div class="mt-6 flex w-165 max-w-full flex-col">${setupSearch("Search 1,101 apps")}<div class="mt-3 flex gap-1.5">${["Popular", "Mail & messages", "Calendar & meetings", "Notes & docs", "Tasks & projects", "Files"].map((c, i) => `<span class="flex h-7 items-center rounded-full px-3 text-[13px] whitespace-nowrap ${i ? "text-muted-foreground" : "bg-foreground/8 font-medium"}">${c}</span>`).join("")}</div>${section("On this Mac", here, "mt-1 pt-5")}${section("Popular", popular, here.length ? "pt-8" : "mt-1 pt-5")}</div>`,
    }),
    foot: setupFoot({ next: picked.length ? "Continue" : "", skip: "Skip" }),
  });
};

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
      sub: "Get a heads-up when a task is done or needs you.",
      body: `<div class="mt-8">${setupRow(row)}</div>`,
    }),
    foot: setupFoot({ next: on ? "Continue" : "Skip", tone: state === "allowed" ? "brand" : "quiet" }),
  });
};

/** The app drawn small in one theme (look.tsx AppPicture), 232x150. (checked 2026-12-24) */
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
      sub: "You can change this any time in Settings.",
      body: `<div class="mt-8 flex items-center gap-5 rounded-[32px] border-2 border-white/30 bg-white/30 p-6">${["Light", "Dark", "System"]
        .map(
          (t) =>
            `<div class="flex flex-col items-center gap-3"><span class="rounded-2xl p-1.25 ${t === pick ? "ring-3 ring-brand-500 inset-ring inset-ring-brand-500" : "bg-card shadow-xs"}"><span class="relative block h-37.5 w-58 overflow-hidden rounded-[11px]">${t === "System" ? `${themePicture(false)}<span class="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">${themePicture(true)}</span>` : themePicture(t === "Dark")}</span></span><span class="text-sm font-medium ${t === pick ? "" : "text-muted-foreground"}">${t}</span></div>`,
        )
        .join("")}</div>`,
    }),
    foot: setupFoot(),
  });

/** The last page (look.tsx AllSetPage): the 88px icon, "Instrument is ready, <name>" (the name only from an Instrument account), and Open Instrument, which finishes setup. (checked 2026-12-24) */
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
