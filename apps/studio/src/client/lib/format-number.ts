import { displayLocale } from "@/client/lib/display-locale";

const compact = new Intl.NumberFormat(displayLocale, {
  maximumFractionDigits: 1,
  notation: "compact",
});

/** A count short enough for a meter: `950`, `1.5K`, `12.3K`, `1M`. */
export function formatNumber(num: number): string {
  return compact.format(num);
}
