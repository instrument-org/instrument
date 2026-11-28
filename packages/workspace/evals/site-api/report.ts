/**
 * Prints one table from probe runs: per site and tier, the calls that came
 * back with the data, and the median time of those that did.
 *
 *   node packages/workspace/evals/site-api/report.ts <results dir>...
 *
 * Several runs (one with `--tiers studio`, say) merge by site, later ones
 * adding their tiers to earlier ones'.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Call = {
  status: number;
  expect: boolean;
  challenge: string | null;
  ms: number;
};
type TierRow = {
  calls: Call[];
  page?: { title: string; challenge: string | null };
};
/** A site's tiers by name, beside the bot vendors seen (`vendors`). */
type Row = { [tier: string]: TierRow | string[] | undefined } & {
  vendors?: string[];
};

const callsIn = (row: Row, tier: string) => {
  const cell = row[tier];
  return Array.isArray(cell) ? undefined : cell?.calls;
};

const dirs = process.argv.slice(2);
if (!dirs.length) throw new Error("usage: report.ts <results dir>...");
const results: Record<string, Row> = {};
for (const dir of dirs) {
  const run = JSON.parse(
    readFileSync(join(dir, "results.json"), "utf8"),
  ) as Record<string, Row>;
  for (const [site, row] of Object.entries(run)) {
    const vendors = [
      ...new Set([...(results[site]?.vendors ?? []), ...(row.vendors ?? [])]),
    ];
    results[site] = { ...results[site], ...row, vendors };
  }
}

const TIERS = [
  "http",
  "impersonate",
  "chrome-cookies",
  "headless",
  "chrome",
  "studio",
];
const ok = (call: Call) =>
  call.status === 200 && call.expect && !call.challenge;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : undefined;
};

const tiers = TIERS.filter((tier) =>
  Object.values(results).some((row) => callsIn(row, tier)),
);
const lines = [
  `| site | vendor | ${tiers.join(" | ")} |`,
  `| --- | --- | ${tiers.map(() => "---").join(" | ")} |`,
];
const totals = new Map(
  tiers.map((tier) => [tier, { ok: 0, all: 0, sites: 0 }]),
);
for (const [site, row] of Object.entries(results)) {
  const cells = tiers.map((tier) => {
    const calls = callsIn(row, tier);
    const total = totals.get(tier);
    if (!calls || !total) return "";
    const good = calls.filter(ok);
    total.ok += good.length;
    total.all += calls.length;
    if (good.length === calls.length) total.sites += 1;
    const ms = median(good.map((call) => call.ms));
    return `${good.length}/${calls.length}${ms === undefined ? "" : ` · ${ms}ms`}`;
  });
  lines.push(
    `| ${site} | ${row.vendors?.join(", ") || "none seen"} | ${cells.join(" | ")} |`,
  );
}
lines.push(
  `| **all** | | ${tiers
    .map((tier) => {
      const total = totals.get(tier) ?? { ok: 0, all: 0, sites: 0 };
      return `**${total.ok}/${total.all}** · ${total.sites} sites clean`;
    })
    .join(" | ")} |`,
);
console.log(lines.join("\n"));
