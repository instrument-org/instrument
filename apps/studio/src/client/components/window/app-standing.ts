import {
  connectionTitle,
  DIRECT_CONNECTION,
  furtherConnections,
  hasSeveral,
  hasSiteBeside,
  hasWaysIn,
  isKeyed,
  keyTitle,
} from "@/client/components/window/app-connection-words";
import {
  firstConnectNeed,
  waitingLine,
} from "@/client/components/window/apps-home";
import { type AppListItem as App } from "@instrument-org/workspace/client";

const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** What a connection that does not work here takes from the person to mend it. */
export function needOf(
  connection: App,
): "go-ahead" | "key" | "sign-in" | "test" | undefined {
  const { status } = connection;
  if (status === "connected" || status === "needs-steps") {
    return undefined;
  }
  // A saved key is asked for again where it can't be sent to the address the
  // app is at, was refused, or never worked. A server on this computer that
  // never started is allowed again first.
  if (
    isKeyed(connection) &&
    (!connection.hasCredential ||
      status === "needs-key" ||
      connection.connection?.keyRefused === true ||
      (status === "failed" &&
        connection.type !== "mcp-local" &&
        connection.connection?.connectedAt === undefined))
  ) {
    return "key";
  }
  if (status === "needs-approval") {
    return "go-ahead";
  }
  if (status === "needs-sign-in") {
    return "sign-in";
  }
  // One that worked and then failed its test is tried again before anything
  // is given again.
  return connection.connection?.connectedAt !== undefined &&
    status !== "declined"
    ? "test"
    : firstConnectNeed(connection);
}

/** Whether a connection that needs a sign-in had one here before. */
export function isSignedOut(connection: App): boolean {
  return (
    needOf(connection) === "sign-in" &&
    connection.neverConnected !== true &&
    connection.elsewhere === undefined &&
    connection.status !== "failed" &&
    // A site with no record here may never have been signed in to here.
    !(connection.type === "web" && connection.status === "untested")
  );
}

/** Where a connection that does not work here stands, in a few words. */
export function notWorkingLine(connection: App, name: string): string {
  if (isKeyed(connection) && connection.connection?.keyRefused === true) {
    return `${name} didn’t accept the ${keyTitle(connection, { isInSentence: true })}`;
  }
  if (connection.elsewhere !== undefined) {
    // "Connected on Mac Studio".
    return `${connection.elsewhere.charAt(0).toUpperCase()}${connection.elsewhere.slice(1)}`;
  }
  return isSignedOut(connection) ? "Signed out" : waitingLine(connection);
}

/**
 * Where an account stands as a whole, for its one row: the connections that
 * work, or the first that stopped working and has to be mended. One that was
 * disconnected, never finished or is connected on another computer alone is
 * only mentioned where nothing else of the account works.
 */
export function accountStanding(
  app: App,
  name: string,
): { isWarning: boolean; line: string; mends: App | undefined } {
  const connections = [app, ...furtherConnections(app)];
  const working = connections
    .filter((each) => each.status === "connected" && each.type !== "web")
    .map((each) => titleIn(app, each));
  if (
    app.type === "web"
      ? app.status === "connected"
      : hasSiteBeside(app) && app.connection?.site?.state === "signed-in"
  ) {
    working.push("Website");
  }
  const stopped = connections.find(
    (each) =>
      each.connection !== undefined &&
      each.elsewhere === undefined &&
      each.neverConnected !== true &&
      (each.status === "failed" ||
        each.status === "needs-approval" ||
        each.status === "needs-key" ||
        each.status === "needs-sign-in" ||
        each.status === "stale"),
  );
  const mends = stopped ?? (working.length === 0 ? app : undefined);
  if (mends === undefined) {
    // A direct connection alone is all an account needs, so nothing about the
    // line suggests its site is missing.
    const isDirectAlone =
      working.length === 1 && working[0] === DIRECT_CONNECTION;
    return {
      isWarning: false,
      line: hasWaysIn(app) && !isDirectAlone ? listed(working) : "Connected",
      mends,
    };
  }
  const line = notWorkingLine(mends, name);
  // Which one it is, where the account has others; a refused key's line
  // names the key.
  const isNamed =
    (working.length === 0 && mends === app) ||
    mends.connection?.keyRefused === true;
  return {
    isWarning: stopped !== undefined,
    line: isNamed ? line : `${titleIn(app, mends)} · ${line}`,
    mends,
  };
}

/** A connection's title in its app's dialog, which tells keys and sign-ins apart only where it has several. */
function titleIn(app: App, connection: App): string {
  return hasSeveral(app) ||
    connection.type === "web" ||
    connection.type === "cli"
    ? connectionTitle(connection)
    : DIRECT_CONNECTION;
}

/** Titles as one line: "Direct connection, API key and website". */
function listed(titles: string[]): string {
  return LIST.format(
    titles.map((title, index) =>
      index === 0 || /^[A-Z]{2}/.test(title)
        ? title
        : `${title.charAt(0).toLowerCase()}${title.slice(1)}`,
    ),
  );
}
