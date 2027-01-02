// ---- model picker ----------------------------------------------------------------
// The model picker (model-picker.tsx, media-model-picker.tsx), measured 2026-12-24 in the
// running app. A 680x520 popover with the composer's 20px corners: the Chat and Images
// tabs and the search over the rail of AI providers and the open one's list, or, with
// none connected, a 380-wide panel offering the first.

/** The picker's size as built: PANEL_WIDTH and PANEL_HEIGHT in model-picker.tsx (42.5rem by 32.5rem). (checked 2026-12-24) */
const PICKER_W = 680;
const PICKER_H = 520;

/** The connections in the picker's rail, Instrument first. */
const PICKER_CONNS = [
  { k: "instrument", name: "Instrument", mark: "instrumentglyph" },
  { k: "chatgpt", name: "ChatGPT", mark: "openai" },
  { k: "anthropic", name: "Anthropic", mark: "anthropic" },
  { k: "openrouter", name: "OpenRouter", mark: "openrouter" },
];

/** The chosen row: the pressed tint and a check at its end. */
const PICKED = "bg-accent text-accent-foreground";
const pickedCheck = `<i class="ph ph-check text-[16px]"></i>`;

/** The picker's popover in a window frame, opening from the model trigger by `anchor` (`side: "top"` over the composer) or placed by `left` and `top` (placeAt). */
const pickerPop = (inner, { left = 0, top = 0, ...at } = {}) => `
  <div class="absolute z-50 flex flex-col overflow-hidden rounded-[20px] bg-popover text-foreground shadow-float-sm" ${placeAt({ left, top, ...at }, `width:${PICKER_W}px;height:${PICKER_H}px`)}>${inner}</div>`;

/** The picker alone, filling a PICKER_W x PICKER_H frame, for a frame about what is inside it. */
const pickerCrop = (inner) => `<div class="flex h-full flex-col bg-popover text-foreground">${inner}</div>`;

/** The composer's two tabs, Chat and Images, with `on` raised. */
const pickerTabs = (on = "Chat") =>
  `<span class="inline-flex h-8 shrink-0 items-center rounded-xl bg-foreground/4 p-0.5">${["Chat", "Images"]
    .map((t) => `<span class="inline-flex h-[27px] items-center rounded-[10px] border border-transparent px-3 text-[13px] font-medium ${t === on ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}">${t}</span>`)
    .join("")}</span>`;

/** The head of the panel: `tab` ("Chat" or "Images") puts the composer's tabs before the search; Settings' pickers have none. */
const pickerSearch = (q = "", { tab = "Chat", ph = tab === "Images" ? "Search image models" : "Search models" } = {}) => `
  <div class="flex shrink-0 items-center gap-2 border-b border-border p-2">
    ${tab ? pickerTabs(tab) : ""}
    <div class="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-xl bg-foreground/4 px-2.5 text-sm">
      <i class="ph ph-magnifying-glass text-[16px] opacity-50"></i>
      <span class="${q ? "" : "text-muted-foreground"}">${q || ph}</span>${q ? `<span class="-ml-1.5 h-4 w-px bg-foreground"></span>` : ""}
    </div>
  </div>`;

/** The rail: `open` is lit, `held` (the connection with the chosen model) has the model's name, `chosen`, under its own, `mark` gets the click. */
const pickerRail = (open, { held = "", chosen = "Auto", mark = "" } = {}) => `
  <div class="flex w-50 shrink-0 flex-col gap-0.5 border-r border-border bg-muted/40 p-2">
    ${PICKER_CONNS.map((c) => {
      const it = `<div class="flex min-h-8 items-center gap-2.5 rounded-xl px-2 py-1 text-sm ${open === c.k ? "bg-foreground/6 font-medium" : ""}">${brand(c.mark)}<span class="flex min-w-0 flex-1 flex-col"><span class="truncate">${c.name}</span>${held === c.k && chosen ? `<span class="truncate text-xs font-normal text-muted-foreground">${chosen}</span>` : ""}</span></div>`;
      return mark === c.k ? clickable(it) : it;
    }).join("")}
    <div class="flex-1"></div>
    <div class="flex min-h-8 items-center gap-2.5 rounded-xl px-2 text-sm text-muted-foreground"><i class="ph ph-plus text-[16px]"></i>Add a provider</div>
  </div>`;

/** A group label in the list (a maker under OpenRouter, Older versions). */
const pickerHead = (t) =>
  `<div class="px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">${t}</div>`;

/**
 * A model row as ModelRow draws it: the maker's mark, the name, an optional line under it,
 * the check when chosen (`on`). `levels` shows the sliders button that opens its effort
 * and speed, which the chosen row keeps and any other shows under the pointer.
 */
const pickerRow = (name, { mark = "", sub = "", on = false, levels = false } = {}) => `
  <div class="flex items-center gap-2.5 rounded-xl px-2.5 ${sub ? "py-1.5" : "min-h-9"} ${on ? PICKED : ""}">
    ${mark ? brand(mark) : ""}
    <span class="flex min-w-0 flex-1 flex-col"><span class="truncate text-sm ${on ? "font-medium" : ""}">${name}</span>${sub ? `<span class="truncate text-xs ${on ? "opacity-80" : "text-muted-foreground"}">${sub}</span>` : ""}</span>
    ${levels ? `<span class="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground"><i class="ph ph-sliders-horizontal text-[16px]"></i></span>` : ""}
    ${on ? pickedCheck : ""}
  </div>`;

const PICKER_RECOMMENDED = `<span class="shrink-0 text-xs font-medium text-[light-dark(var(--color-brand-700),var(--color-brand-300))]">Recommended</span>`;

/** Auto as AutoRow draws it, first in a longer Instrument list. */
const pickerAutoRow = ({ on = false } = {}) => `
  <div class="flex min-h-9 items-center gap-2.5 rounded-xl px-2.5 ${on ? PICKED : ""}">
    ${brand("instrumentglyph")}
    <span class="flex min-w-0 flex-1 items-baseline gap-2"><span class="text-sm ${on ? "font-medium" : ""}">Auto</span>${PICKER_RECOMMENDED}</span>
    ${on ? pickedCheck : ""}
  </div>`;

/** Auto as AutoOnly draws it when it is all Instrument offers: centered, with its one button and what includes it ("Included with your free trial" on a trial). */
const pickerAutoOnly = ({ on = false, line = "Included with your plan" } = {}) => `
  <div class="flex flex-col items-center gap-3 px-6 pt-16 pb-10 text-center">
    ${brand("instrumentglyph", "size-9")}
    <div class="flex flex-col items-center gap-1">
      <span class="flex items-center gap-2 text-base font-medium">Auto${PICKER_RECOMMENDED}</span>
      <span class="text-sm text-muted-foreground">${line}</span>
    </div>
    ${on ? `<span class="mt-1 flex h-8 items-center gap-1.5 px-3 text-sm font-medium">${pickedCheck}In use</span>` : `<span class="mt-1 flex h-8 items-center rounded-lg bg-brand-600 px-3 text-sm font-medium text-white">Use Auto</span>`}
  </div>`;

/** What stands under a connection's list: the privacy line under Instrument's own models, the usage link under ChatGPT's, the balance link under an API key's. */
const PICKER_FEET = {
  instrument: `<div class="shrink-0 border-t border-border px-4.5 py-2.5"><p class="flex items-start gap-1.5 text-xs/4.5 text-muted-foreground"><i class="ph ph-shield-check mt-0.5 text-[13px]"></i><span class="min-w-0 flex-1 text-pretty">Chats aren’t stored on Instrument servers or used to train AI. <span class="font-medium text-foreground/70 underline underline-offset-2">Privacy</span></span></p></div>`,
  key: `<div class="flex shrink-0 items-center justify-end gap-3 border-t border-border py-2.5 pr-3 pl-4.5">${button("View balance", { tone: "outline", size: "compact" })}</div>`,
  chatgpt: `<div class="flex shrink-0 items-center justify-end border-t border-border py-2.5 pr-3 pl-4.5">${button("View your ChatGPT usage", { tone: "outline", size: "compact" })}</div>`,
};

/** The whole panel: tabs and search over the rail and the open connection's list. `tab` is "Chat", "Images" (whose lists have no foot) or "" as Settings opens it; `held` and `chosen` as pickerRail takes them. */
const modelPicker = ({ open = "instrument", held = "", chosen, list = "", q = "", mark = "", tab = "Chat" } = {}) =>
  `${pickerSearch(q, { tab })}<div class="flex min-h-0 flex-1">${pickerRail(q ? "" : open, { held, chosen, mark })}<div class="flex min-w-0 flex-1 flex-col"><div class="min-h-0 flex-1 overflow-hidden p-2">${list}</div>${q || tab === "Images" ? "" : (PICKER_FEET[open] ?? "")}</div></div>`;

/** Images with nothing connected that makes any (media-model-picker.tsx NoMediaModels): the trial and Add a provider, under the tabs with no search. */
const pickerNoImages = () => `
  <div class="flex shrink-0 items-center border-b border-border p-2">${pickerTabs("Images")}</div>
  <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 py-8 text-center">
    <div class="flex items-center gap-1.5">${brand("instrumentglyph", "size-7")}${brand("gemini", "size-7")}${brand("grok", "size-7")}</div>
    <p class="text-base font-medium">No image model yet</p>
    <p class="text-sm text-muted-foreground">Start a free trial, or add a provider that makes images.</p>
    <div class="flex gap-2">${button("Start free trial", { tone: "brand" })}${button("Add a provider", { tone: "outline", icon: "plus" })}</div>
  </div>`;

/**
 * What the pointer resting on a model's row opens off the picker's right edge
 * (model-details-card.tsx), 272px wide: who makes the model and how the person reaches it,
 * a sentence on it, its figures in pairs and a link to read more. `reads` are the kinds of
 * file it takes, as Phosphor names; `tiles` are [label, value, unit].
 */
const modelCard = ({
  name = "Claude Sonnet 5.6",
  mark = "anthropic",
  by = "Anthropic, with your API key",
  reads = ["image", "file-pdf"],
  line = "Fast and capable for everyday work.",
  tiles = [["Context", "1M", "tokens"], ["Released", "Nov 2026"], ["Input", "$3.00", "/ 1M tokens"], ["Output", "$15.00", "/ 1M tokens"]],
  link = `About ${name}`,
} = {}) => `<div class="flex w-68 flex-col gap-2.5 rounded-2xl bg-popover p-3 text-popover-foreground shadow-float-sm">
    <div class="flex items-center gap-2.5"><span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground/4">${brand(mark, "size-4.5")}</span><div class="flex min-w-0 flex-1 flex-col"><span class="truncate text-sm leading-4.5 font-medium">${name}</span><span class="truncate text-[11px] leading-4 text-muted-foreground">${by}</span></div><span class="flex shrink-0 items-center gap-1.5 self-start text-muted-foreground">${reads.map((r) => `<i class="ph ph-${r} text-[15px]"></i>`).join("")}</span></div>
    <p class="text-xs leading-[1.45]">${line}</p>
    <div class="grid grid-cols-2 gap-px overflow-hidden rounded-[10px]">${tiles.map(([label, value, unit]) => `<div class="flex flex-col bg-foreground/4 px-2.5 py-2 last:odd:col-span-2"><span class="text-[10px] leading-3.5 text-muted-foreground">${label}</span><span class="text-[11px] leading-4 font-medium whitespace-nowrap tabular-nums">${value}${unit ? `<span class="text-[10px] font-normal text-muted-foreground"> ${unit}</span>` : ""}</span></div>`).join("")}</div>
    <span class="inline-flex items-center gap-1 text-xs font-medium text-[light-dark(var(--color-brand-600),var(--color-brand-300))]">${link}<i class="ph ph-arrow-up-right text-[11px]"></i></span>
  </div>`;

/** The panel while no AI provider is connected (model-picker.tsx NoModelsYet), PICKER_EMPTY_W wide: four providers' marks, "No AI provider yet", what brings models, and Add a provider. Draw it with pickerCrop in a frame of that width, about 250 high. */
const PICKER_EMPTY_W = 380;
const pickerNoProvider = () => `
  <div class="flex flex-col items-center gap-3 px-8 py-8 text-center">
    <div class="flex items-center gap-1.5">${brand("instrumentglyph", "size-7")}${brand("openai", "size-7")}${brand("claude", "size-7")}${brand("grok", "size-7")}</div>
    <p class="text-base font-medium">No AI provider yet</p>
    <p class="text-sm text-muted-foreground">Sign in to Instrument for a free trial, or bring your own paid ChatGPT, Claude or Grok subscription.</p>
    ${button("Add a provider", { tone: "brand", icon: "plus" })}
  </div>`;
