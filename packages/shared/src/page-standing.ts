import { z } from "zod";

/** The most of a page's text a standing holds, its start and its end. */
const HEAD_MAX = 4000;
const TAIL_MAX = 1000;

/** The most text the frames below the page's own add between them. */
const FRAMES_MAX = 1000;

const FIELDS_MAX = 40;

/**
 * Runs in the page: its text as rendered, web components included, and a line
 * per form field on screen saying whether it is filled and never with what.
 * The address goes without its query, where a sign-in carries its codes, and
 * without a fragment that is not a route. Nothing while the document loads,
 * or on the blank page a tab starts on.
 */
export const READ_PAGE_STANDING = `(() => {
  if (document.readyState === "loading" || location.href === "about:blank") return null;
  const fold = (words) => String(words ?? "").replace(/\\s+/g, " ").trim();
  const roots = [document];
  for (const root of roots) {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
    }
  }
  const text = [
    document.body?.innerText ?? "",
    ...roots.slice(1).flatMap((root) => [...root.children].map((el) => el.innerText ?? "")),
  ].map((part) => part.trim()).filter(Boolean).join("\\n");
  const fields = [];
  for (const el of roots.flatMap((root) => [...root.querySelectorAll("input, select, textarea")])) {
    if (fields.length >= ${FIELDS_MAX}) break;
    const type = el.localName === "input" ? (el.getAttribute("type") || "text").toLowerCase() : el.localName;
    if (type === "hidden" || el.getClientRects().length === 0) continue;
    if (type === "submit" || type === "button" || type === "reset") {
      fields.push({ label: fold(el.value).slice(0, 80), type: "button" });
      continue;
    }
    const label = fold(
      el.labels?.[0]?.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("name"),
    ).slice(0, 80);
    const filled = type === "checkbox" || type === "radio" ? el.checked : el.value !== "";
    fields.push({ filled, label, type });
  }
  const route = location.hash.startsWith("#/") ? location.hash.split("?")[0] : "";
  return { address: location.origin + location.pathname + route, document: performance.timeOrigin, fields, text, title: document.title };
})()`;

const StandingSchema = z.object({
  address: z.string(),
  document: z.number(),
  fields: z.array(
    z.object({
      filled: z.boolean().optional(),
      label: z.string(),
      type: z.string(),
    }),
  ),
  text: z.string(),
  title: z.string(),
});

/** Where a page a person is working in stands, read without what they typed. */
export interface PageStanding {
  /** Another one once the tab loads another document or goes to another route. */
  document: string;
  /**
   * The same for two reads of a page nothing has happened to: what the page's
   * own frame shows, without its numbers (a countdown, a clock) or whether a
   * field is filled.
   */
  mark: string;
  /** The page in words, for a model to read. */
  words: string;
}

/**
 * The standing in what `READ_PAGE_STANDING` returned in each frame of a page,
 * its own frame first. Nothing while the page loads, or when it answered with
 * something else.
 */
export function pageStandingOf(
  frames: readonly { origin: string; raw: unknown }[],
): PageStanding | undefined {
  const [page, ...below] = frames.map(({ origin, raw }) => ({
    origin,
    read: StandingSchema.safeParse(raw).data,
  }));
  if (!page?.read) {
    return undefined;
  }
  const { address, document, fields, text, title } = page.read;
  const cut =
    text.length > HEAD_MAX + TAIL_MAX
      ? `${text.slice(0, HEAD_MAX)}\n[…]\n${text.slice(-TAIL_MAX)}`
      : text;
  const framed = below
    .flatMap(({ origin, read }) => {
      const words = [read?.text, ...(read?.fields ?? []).map(fieldLine)]
        .filter(Boolean)
        .join("\n");
      return words === ""
        ? []
        : `[in a frame from ${URL.parse(origin)?.host || origin}]\n${words}`;
    })
    .join("\n")
    .slice(0, FRAMES_MAX);
  return {
    document: `${document} ${address}`,
    mark: [
      address,
      title,
      text,
      ...fields.map(({ label, type }) => `${label} ${type}`),
    ]
      .join("\n")
      .replaceAll(/\d+/g, "#"),
    words: [
      `Address: ${address}`,
      `Title: ${title}`,
      cut || "(no text)",
      ...fields.map(fieldLine),
      framed,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

function fieldLine({
  filled,
  label,
  type,
}: z.output<typeof StandingSchema>["fields"][number]): string {
  const name = label || "unlabeled";
  return filled === undefined
    ? `[${type}] ${name}`
    : type === "checkbox" || type === "radio"
      ? `[${type}] ${name}: ${filled ? "ticked" : "not ticked"}`
      : `[${type} field] ${name}: ${filled ? "filled" : "empty"}`;
}
