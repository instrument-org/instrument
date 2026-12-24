// ---- controls -------------------------------------------------------------------
// Studio's buttons and form controls (components/ui), for dialogs, Settings and cards,
// so a frame never hand-rolls a switch or a checkbox again. Measured 2026-12-17 from
// field-surface.ts (one fill for every field), input.tsx, select.tsx, switch.tsx,
// checkbox.tsx, radio-group.tsx, textarea.tsx, badge.tsx, theme-toggle.tsx (the segmented
// look) and spinner.tsx, and 2026-12-23 from button.tsx and button-group.tsx: switches,
// checks and picked radios in the brand teal, fields white with the shadow's ring as their
// edge.

/** What a raised button casts, which joined ones cast as one: in the dark theme a secondary one has a ring inside its edge in place of it. */
const BUTTON_SHADOWS = {
  default: "shadow-sm",
  brand: "shadow-xs",
  secondary:
    "shadow-[0_1px_2px_light-dark(rgb(0_0_0/0.05),transparent),0_0_0_1px_light-dark(rgb(10_13_18/0.05),transparent),inset_0_0_0_1px_light-dark(transparent,rgb(255_255_255/0.08))]",
};

/**
 * A button as ui/button.tsx draws it. `tone`: default (white, raised), brand (the teal
 * fill), secondary, outline, ghost, ghost-muted (ghost in gray words, the lesser of two),
 * ghost-destructive (red words, as Reset permissions… is), destructive or link; `size`:
 * default (36), sm (32), compact (28, the size in a chat's boxes), xs (24) or lg (40).
 * `icon` leads the label, a Phosphor name at the size's icon size and with the size's
 * tighter padding, or a mark's HTML; `round` makes it a pill; `caret` ends it in a second
 * part with a caret, for a menu of other ways to do the same thing. `part` is its place in
 * a buttonGroup ("first", "middle" or "last"), which leaves the shadow to the group.
 */
const button = (label, { tone = "default", size = "default", icon = "", cls = "", round = false, caret = false, part = "" } = {}) => {
  if (caret) return buttonGroup([[label, icon], ["", `<i class="ph ph-caret-down text-[12px]"></i>`]], { tone, size, cls });
  const tones = {
    default: "bg-card text-card-foreground",
    brand: "bg-brand-600 text-white",
    secondary:
      "bg-[light-dark(var(--color-secondary),rgb(255_255_255/0.09))] text-[light-dark(var(--color-secondary-foreground),rgb(250_250_249/0.75))]",
    outline: "border border-[light-dark(#0000000d,#ffffff1a)] text-muted-foreground",
    ghost: "text-foreground",
    "ghost-muted": "text-muted-foreground",
    "ghost-destructive": "text-destructive",
    destructive: "bg-destructive text-white",
    link: "text-primary underline underline-offset-4",
  };
  // [height and type, padding, padding beside an icon, icon px]
  const sizes = {
    default: ["h-9 gap-2 text-sm", "px-4", "px-3", 16],
    sm: ["h-8 gap-1.5 text-sm", "px-3", "px-2.5", 14],
    compact: ["h-7 gap-1.5 text-[13px]", "px-2.5", "px-2.5", 14],
    xs: ["h-6 gap-1.5 text-xs", "px-2.5", "px-2", 12],
    lg: ["h-10 gap-2 text-sm", "px-6", "px-4", 18],
  };
  const [box, pad, iconPad, iconPx] = sizes[size];
  const corners = round ? "rounded-full" : size === "compact" ? "rounded-[7px]" : "rounded-lg";
  const joins = { first: "rounded-r-none", middle: "rounded-none", last: "rounded-l-none" }[part] ?? BUTTON_SHADOWS[tone] ?? "";
  const mark = !icon ? "" : icon.startsWith("<") ? icon : `<i class="ph ph-${icon} text-[${iconPx}px]"></i>`;
  const divider = part === "middle" || part === "last" ? `<span class="absolute inset-y-1/4 left-0 w-px ${tone === "brand" ? "bg-white/40" : "bg-current/20"}"></span>` : "";
  return `<span class="relative inline-flex shrink-0 items-center justify-center ${corners} font-medium whitespace-nowrap ${box} ${!label ? "px-2" : icon ? iconPad : pad} ${tones[tone]} ${joins} ${cls}">${mark}${label}${divider}</span>`;
};

/** Buttons joined into one control (ui/button-group.tsx), a short line between them: `parts` are [label, icon]. */
const buttonGroup = (parts, { tone = "secondary", size = "default", cls = "" } = {}) =>
  `<span class="inline-flex shrink-0 ${size === "compact" ? "rounded-[7px]" : "rounded-lg"} ${BUTTON_SHADOWS[tone] ?? ""} ${cls}">${parts.map(([label, icon = ""], i) => button(label, { tone, size, icon, part: i === 0 ? "first" : i === parts.length - 1 ? "last" : "middle" })).join("")}</span>`;

/** A square icon button: `ring` for the ringed toolbar kind Files uses, `on` for pressed. */
const iconButton = (icon, { size = 8, ring = false, on = false, cls = "" } = {}) =>
  `<span class="grid ${size === 7 ? "size-7" : size === 6 ? "size-6" : "size-8"} shrink-0 place-items-center rounded-lg ${ring ? "bg-card ring-1 ring-border" : ""} ${on ? "bg-foreground/8 text-foreground" : "text-foreground/70"} ${cls}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** A switch (ui/switch.tsx), on in the brand teal, off in the input grey. */
const toggle = (on = false) =>
  `<span class="inline-flex h-[18px] w-8 shrink-0 items-center rounded-full p-px shadow-xs ${on ? "bg-brand-500" : "bg-input"}"><span class="block size-4 rounded-full bg-background shadow-xs ${on ? "translate-x-[14px]" : ""}"></span></span>`;

/** A checkbox (ui/checkbox.tsx): `on` checked in the brand teal, `"mixed"` for the dash. */
const checkbox = (on = false) =>
  on
    ? `<span class="grid size-4 shrink-0 place-items-center rounded-[4px] bg-brand-500 text-white"><i class="ph ph-${on === "mixed" ? "minus" : "check"} text-[14px]"></i></span>`
    : `<span class="block size-4 shrink-0 rounded-[4px] border border-[light-dark(var(--color-input),rgb(255_255_255/0.1))] bg-[light-dark(transparent,rgb(255_255_255/0.03))] shadow-xs"></span>`;

/** A radio dot (ui/radio-group.tsx): picked, a teal ring around a 10px teal dot. */
const radio = (on = false) =>
  on
    ? `<span class="grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] border-brand-500 shadow-xs"><span class="size-2.5 rounded-full bg-brand-500"></span></span>`
    : `<span class="block size-4 shrink-0 rounded-full border border-input shadow-xs"></span>`;

/** A segmented control, as theme-toggle.tsx draws Light, Dark and System: `options` are labels (or [label, icon], a Phosphor name or finished HTML), `on` the chosen index, a raised white chip. */
const segmented = (options, on = 0) =>
  `<span class="inline-flex h-8 shrink-0 items-center rounded-lg bg-foreground/6 p-0.5 text-sm">${options
    .map((o, i) => {
      const [label, icon] = Array.isArray(o) ? o : [o, ""];
      return `<span class="flex h-7 items-center gap-1.5 rounded-md px-2.5 ${i === on ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground"}">${icon.startsWith("<") ? icon : icon ? `<i class="ph ph-${icon} text-[14px]"></i>` : ""}${label}</span>`;
    })
    .join("")}</span>`;

/** The fill every field shares (field-surface.ts): white fading to stone, the shadow's ring its only edge. */
const FIELD_SURFACE = "bg-linear-to-b from-[light-dark(#fff,#ffffff0d)] to-[light-dark(#fafaf9,#ffffff0d)] shadow-sm";

/** A select's trigger (select.tsx SelectTrigger): the value and a caret, `icon` leading it; 36px with 12px corners, or `sm` for 32px with 8px, the size Settings' rows take. */
const selectBox = (value, { icon = "", w = "", sm = false } = {}) =>
  `<span class="inline-flex ${sm ? "h-8 rounded-lg" : "h-9 rounded-xl"} shrink-0 items-center gap-2 ${FIELD_SURFACE} px-3 text-sm whitespace-nowrap text-foreground" ${w ? `style="width:${w}px"` : ""}>${icon ? `<i class="ph ph-${icon} text-[16px] text-muted-foreground"></i>` : ""}<span class="min-w-0 flex-1 truncate">${value}</span><i class="ph ph-caret-down text-[16px] opacity-50"></i></span>`;

/** A text field (ui/input.tsx): 36px with 12px corners, `h: 8` for 32px with 8px, `h: 7` for 28px with 6px. `value` in ink, else `ph` as its placeholder; `focus` rings it. */
const textField = ({ value = "", ph = "", icon = "", focus = false, h = 9, cls = "" } = {}) =>
  `<span class="flex ${{ 7: "h-7 rounded-md", 8: "h-8 rounded-lg" }[h] ?? "h-9 rounded-xl"} min-w-0 items-center gap-2 ${FIELD_SURFACE} px-3 text-sm ${focus ? "outline-3 outline-ring/50 outline-solid" : ""} ${cls}">${icon ? `<i class="ph ph-${icon} text-[16px] text-muted-foreground"></i>` : ""}<span class="min-w-0 flex-1 truncate ${value ? "text-foreground" : "text-muted-foreground"}">${value || ph}</span>${focus ? `<span class="-ml-2 h-4 w-px bg-foreground"></span>` : ""}</span>`;

/** A many-line field (ui/textarea.tsx): the field's fill with 12px corners. */
const textArea = ({ value = "", ph = "", rows = 3, focus = false } = {}) =>
  `<div class="rounded-xl ${FIELD_SURFACE} px-3 py-2 text-sm leading-5 ${focus ? "outline-3 outline-ring/50 outline-solid" : ""}" style="min-height:${rows * 20 + 18}px"><span class="${value ? "" : "text-muted-foreground"}">${value || ph}</span></div>`;

/** A small badge, 18px with 6px corners as the plan chip draws ui/badge.tsx: `tone` default, brand (the lit pale teal), warn or muted. */
const badge = (label, { tone = "muted" } = {}) =>
  `<span class="inline-flex h-4.5 shrink-0 items-center rounded-md px-1.5 text-[11px] leading-none font-semibold tracking-[0.01em] ${{ default: "bg-foreground text-background", brand: "bg-linear-to-b from-brand-500/9 to-brand-500/18 text-brand-700 shadow-[inset_0_1px_0_rgb(255_255_255/0.8),inset_0_0_0_0.5px_color-mix(in_srgb,var(--color-brand-500)_28%,transparent)]", warn: "bg-yellow-50 text-yellow-800 ring-1 ring-yellow-200", muted: "bg-foreground/6 text-muted-foreground" }[tone]}">${label}</span>`;

/** A usage meter: `filled` from 0 to 1, `tone` brand or warn. */
const meter = (filled, { tone = "brand", w = "100%" } = {}) =>
  `<span class="block h-1.5 overflow-hidden rounded-full bg-foreground/8" style="width:${w}"><span class="block h-full rounded-full ${tone === "warn" ? "bg-warning-500" : "bg-brand-500"}" style="width:${Math.round(filled * 100)}%"></span></span>`;

/** A spinner (ui/spinner.tsx): a 16px ring whose arc turns, a faint full ring under it. `cls` sets its color with `text-*` and its size with `size-*` or `text-[Npx]`. */
const spinner = (cls = "text-[16px] text-muted-foreground") =>
  `<span class="relative inline-flex size-[1em] shrink-0 ${cls}"><span class="absolute inset-0 rounded-full border-2 border-current opacity-15"></span><span class="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-current border-r-current border-b-current"></span></span>`;
