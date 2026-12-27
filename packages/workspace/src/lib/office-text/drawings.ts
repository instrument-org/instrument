import { table } from "./phrases.ts";
import { type OfficePackage } from "./office-package.ts";
import { all, attr, type El, isTrue, kid, kids, words } from "./xml.ts";

/** Elements named `name`, none inside another or inside one named `except`. */
export function outermost(
  el: El | undefined,
  name: string,
  except?: string,
): El[] {
  return kids(el).flatMap((child) =>
    child.name === name
      ? [child]
      : child.name === except
        ? []
        : outermost(child, name, except),
  );
}

/** A DrawingML paragraph's words: what a shape, a diagram or a chart title says. */
export const drawnText = (el: El | undefined): string =>
  all(el, "p")
    .map((p) =>
      kids(p)
        .map((run) => (run.name === "br" ? "\n" : words(kid(run, "t"))))
        .join(""),
    )
    .filter((line) => line.trim() !== "")
    .join("\n");

/** `barChart` as `bar chart`. */
const kindOf = (name: string) =>
  name.replace(/Chart$/, "").replace(/3D$/, "") + " chart";

/**
 * A chart's title and the figures it was saved with, as a table; in a
 * workbook, which cells it shows, since the cells are there to read.
 */
export function chartLines(
  pkg: OfficePackage,
  part: string,
  show: "cells" | "figures",
): string[] {
  const doc = pkg.extra(part, "a chart");
  const chart = kid(kid(doc, "chartSpace"), "chart");
  const title = kid(chart, "title");
  const named =
    drawnText(title).replaceAll("\n", " ") ||
    all(title, "v").map(words).join(" ");
  const plot = kid(chart, "plotArea");
  const newer = all(plot, "series");
  if (newer.length > 0) {
    return newerChartLines(kid(doc, "chartSpace"), newer, named);
  }
  const kinds = [
    ...new Set(
      kids(plot)
        .filter(({ name }) => name.endsWith("Chart"))
        .map(({ name }) => kindOf(name)),
    ),
  ];
  const heading = `${kinds.join(" and ") || "chart"}${named ? ` "${named}"` : ""}`;
  const series = all(plot, "ser");
  const cells = [
    ...new Set(series.flatMap((ser) => all(ser, "f").map(words))),
  ].join(", ");
  const points = (el: El | undefined) =>
    new Map(
      all(el, "pt").map((pt) => [Number(attr(pt, "idx")), words(kid(pt, "v"))]),
    );
  const read = series.map((ser) => ({
    labels: labelsOf(kid(ser, "cat") ?? kid(ser, "xVal")),
    name: all(kid(ser, "tx"), "v").map(words).join(" ") || "Value",
    sizes: points(kid(ser, "bubbleSize")),
    values: points(kid(ser, "val") ?? kid(ser, "yVal")),
  }));
  const indexes = [
    ...new Set(read.flatMap(({ values }) => [...values.keys()])),
  ].sort((a, b) => a - b);
  if (show === "cells" || indexes.length === 0) {
    return [
      `[${heading}${cells ? ` of ${cells}` : ", with no figures saved in it"}]`,
    ];
  }
  // Each series has its own points across, as in a scatter chart, or they share one set.
  const [first] = read;
  const shared = read.every(({ labels }) =>
    indexes.every(
      (i) => (labels.get(i) ?? "") === (first?.labels.get(i) ?? ""),
    ),
  );
  const columns = read.flatMap(({ labels, name, sizes, values }) => [
    ...(shared ? [] : [{ name: `${name}, across`, values: labels }]),
    { name, values },
    ...(sizes.size > 0 ? [{ name: `${name}, size`, values: sizes }] : []),
  ]);
  return [
    `[${heading}, its figures:]`,
    ...table([
      [...(shared ? [""] : []), ...columns.map(({ name }) => name)],
      ...indexes.map((i) => [
        ...(shared ? [first?.labels.get(i) || `${i + 1}`] : []),
        ...columns.map(({ values }) => values.get(i) ?? ""),
      ]),
    ]),
  ];
}

/** What each point is of. Labels in levels, as a month under its year, are joined, the outer first. */
function labelsOf(el: El | undefined): Map<number, string> {
  const levels = all(el, "lvl");
  if (levels.length === 0) {
    return new Map(
      all(el, "pt").map((pt) => [Number(attr(pt, "idx")), words(kid(pt, "v"))]),
    );
  }
  const [inner, ...outer] = levels.map((level) =>
    kids(level)
      .filter(({ name }) => name === "pt")
      .map((pt) => [Number(attr(pt, "idx")), words(kid(pt, "v"))] as const),
  );
  return new Map(
    inner?.map(([index, label]) => [
      index,
      [
        // An outer label stands for every point up to the next one.
        ...outer
          .map((level) => level.findLast(([from]) => from <= index)?.[1])
          .reverse(),
        label,
      ]
        .filter(Boolean)
        .join(", "),
    ]),
  );
}

/** A kind of chart Office added in 2016 (waterfall, funnel, map), which keeps its figures its own way. */
function newerChartLines(
  space: El | undefined,
  series: El[],
  named: string,
): string[] {
  const data = new Map(all(space, "data").map((el) => [attr(el, "id"), el]));
  return series.flatMap((each) => {
    const own = data.get(attr(kid(each, "dataId"), "val"));
    const dimension = (name: string) =>
      new Map(
        all(all(own, name)[0], "pt").map((pt) => [attr(pt, "idx"), words(pt)]),
      );
    const labels = dimension("strDim");
    const values = dimension("numDim");
    return [
      `[${attr(each, "layoutId") ?? ""} chart${named ? ` "${named}"` : ""}, its figures:]`,
      ...table([
        ["", words(all(kid(each, "tx"), "v")[0]) || "Value"],
        ...[...values].map(([index, value]) => [
          labels.get(index) ?? "",
          value,
        ]),
      ]),
    ];
  });
}

/** A SmartArt diagram as an outline: what is under what, as it is drawn. */
export function diagramLines(pkg: OfficePackage, part: string): string[] {
  const model = kid(pkg.extra(part, "a diagram"), "dataModel");
  const points = new Map(
    kids(kid(model, "ptLst"))
      .filter((pt) =>
        ["asst", "doc", "node"].includes(attr(pt, "type") ?? "node"),
      )
      .map((pt) => [attr(pt, "modelId") ?? "", pt]),
  );
  const under = new Map<string, { at: number; id: string }[]>();
  for (const link of kids(kid(model, "cxnLst"))) {
    if ((attr(link, "type") ?? "parOf") === "parOf") {
      const above = attr(link, "srcId") ?? "";
      under.set(above, [
        ...(under.get(above) ?? []),
        {
          at: Number(attr(link, "srcOrd") ?? 0),
          id: attr(link, "destId") ?? "",
        },
      ]);
    }
  }
  const seen = new Set<string>();
  const outline = (id: string, depth: number): string[] => {
    const point = points.get(id);
    if (!point || seen.has(id)) {
      return [];
    }
    seen.add(id);
    const text = drawnText(kid(point, "t")).replaceAll("\n", " / ");
    return [
      ...(text ? [`${"  ".repeat(depth)}- ${text}`] : []),
      ...(under.get(id) ?? [])
        .toSorted((a, b) => a.at - b.at)
        .flatMap((below) => outline(below.id, text ? depth + 1 : depth)),
    ];
  };
  const top = [...points].filter(([, pt]) => attr(pt, "type") === "doc");
  const lines = [...top, ...points].flatMap(([id]) => outline(id, 0));
  return lines.length > 0 ? ["[diagram, as an outline:]", ...lines] : [];
}

/** A picture, by the part that holds it, so it can be taken out and looked at. */
export const pictureLabel = (
  target: string | undefined,
  description: string | undefined,
) =>
  `[picture${target ? ` ${target}` : ""}${description?.trim() ? `: ${description.trim().replaceAll(/\s+/g, " ")}` : ""}]`;

/** Whether a drawing is set to be hidden. */
export const isHiddenDrawing = (properties: El | undefined) =>
  isTrue(attr(properties, "hidden"));
