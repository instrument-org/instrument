import { type ApproximateLocation } from "../schemas/approximate-location";

/** A country by its two letters, as English names it: `PT` is Portugal. */
export function countryName(code: string | undefined): string | undefined {
  if (code === undefined) {
    return undefined;
  }
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * The place a lookup found as a person says it: the city and the country
 * (`Lisbon, Portugal`), the region standing in for a city it lacks;
 * undefined when it found neither.
 */
export function placeLine(
  location: ApproximateLocation | undefined,
): string | undefined {
  if (location === undefined) {
    return undefined;
  }
  const parts = [
    location.city ?? location.region,
    countryName(location.country),
  ].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join(", ") : undefined;
}
