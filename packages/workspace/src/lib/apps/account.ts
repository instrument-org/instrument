import { catalogEntryForApp } from "./catalog";
import { type AppConnection } from "./connection";
import { type AppInfo } from "./store";

type NamedApp = Pick<AppInfo, "manifest" | "slug">;

/**
 * The account an app is signed in as on this computer, or undefined where
 * nobody has named it here since it signed in. Each computer signs in for
 * itself, so the name in the workspace's setup (`manifest.account`), which
 * another computer or an earlier sign-in may have left, is only a name
 * (`accountLabel`). The one exception is a web app at an address that opens
 * one account (`accountHome`): the setup picks that account on every
 * computer.
 */
export function accountHere(
  app: NamedApp,
  connection: AppConnection | undefined,
): string | undefined {
  if (connection?.status !== "connected") {
    return undefined;
  }
  return opensOneAccount(app) ? app.manifest.account : connection.account;
}

/**
 * The name to tell an app's account apart by: the account it is signed in as
 * here, else the last one named, which may not be the one a call reaches.
 */
export function accountLabel(
  app: NamedApp,
  connection: AppConnection | undefined,
): string | undefined {
  const { account } = app.manifest;
  // The directory is looked up only where it decides, for a list of many apps.
  return connection?.account === undefined || opensOneAccount(app)
    ? account
    : connection.account;
}

function opensOneAccount({ manifest, slug }: NamedApp): boolean {
  return (
    manifest.type === "web" &&
    catalogEntryForApp(slug, manifest)?.accountHome !== undefined
  );
}
