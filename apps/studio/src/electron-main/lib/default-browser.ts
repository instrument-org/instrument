import { defaultBrowserLabel } from "@/shared/link-menu";
import { app } from "electron";

/**
 * The name of the browser the system has for `https:` as it is now
 * ("Safari"), or null when that browser is this app, where a row opening a
 * link there would open it back here.
 */
export function defaultBrowserName(): null | string {
  if (app.isDefaultProtocolClient("https")) {
    return null;
  }
  const name = app
    .getApplicationNameForProtocol("https://")
    .replace(/\.(app|exe)$/i, "");
  return name === app.getName() ? null : name;
}

/**
 * The name of the app the system has for `mailto:` ("Mail"), or null where
 * it names none, for the row of a mail link's menu that opens it there.
 */
export function defaultMailAppName(): null | string {
  const name = app
    .getApplicationNameForProtocol("mailto:")
    .replace(/\.(app|exe)$/i, "");
  return name === "" ? null : name;
}

/** What the row that opens a website in the default browser says, naming it ("Open Link in Safari"), or nothing where it is this app. */
function defaultBrowserRowLabel(label: string): string | undefined {
  const name = defaultBrowserName();
  return name === null ? undefined : defaultBrowserLabel(label, name);
}

/**
 * A menu's rows with the default browser's named, or left out where it is
 * this app, and no line left beside another or at either end.
 */
export function withDefaultBrowserNamed<
  T extends
    | { id: string; label: string; opensInDefaultBrowser?: true }
    | { separator: true },
>(items: readonly T[]): T[] {
  const named = items.flatMap((item): T[] => {
    if (!("opensInDefaultBrowser" in item) || !item.opensInDefaultBrowser) {
      return [item];
    }
    const label = defaultBrowserRowLabel(item.label);
    return label === undefined ? [] : [{ ...item, label }];
  });
  return named.filter(
    (item, index) =>
      !("separator" in item) ||
      (index > 0 &&
        index < named.length - 1 &&
        !("separator" in (named[index - 1] ?? item))),
  );
}
