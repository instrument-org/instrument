/**
 * The locale every date and number a person reads is formatted in: English
 * words, since the app is in English, with the conventions of the region the
 * OS is set to (`en-DE` writes `5 November`, `15:40` and `1.234,5`). Formatting
 * with the default locale instead follows the OS language, which puts a German
 * month name inside an English sentence.
 */
export function displayLocaleFor(region: string | undefined): string {
  return region ? `en-${region}` : "en-US";
}
