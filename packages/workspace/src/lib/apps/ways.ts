import { APP_NAME } from "@instrument-org/shared";

import {
  type AppCatalogEntry,
  type AppStep,
  type AppWay,
  type CatalogInterface,
  catalogEntryAppServer,
  catalogEntryComputerSettings,
  catalogEntryMcpEndpoint,
  catalogEntryScriptedApp,
  catalogInterfaceSignsIn,
  isDesktopAppOnly,
  keyVariableOf,
} from "./catalog";
import { COMPUTER_SETTINGS_FORMAT } from "../computer-settings/apps";
import { APP_SCRIPTS_FORMAT } from "../mac-apps/app-scripts";
import { catalogKeyPlacement } from "./way-in";

/**
 * The ways to connect a service, in the order they are offered: the ones its
 * entry writes, else the ones read from its interfaces, in the order
 * `catalogWayIn` tries them and each kind in the directory's order of the
 * interfaces. Every list ends with the `agent` way, which hands the setup to
 * a chat.
 *
 * Read from interfaces, a hosted server signed in to and an API Instrument's
 * own client signs in to are `sign-in`; a key made on the service's page
 * (`keyPage`) is `token`; a hosted server that wants nothing, or one that
 * runs here, is `server`; an app on this computer that serves or ships its
 * own server is `app`, last where its interface says it is one of the other
 * ways (`otherWay`), and so are a Mac app the directory has scripts for and
 * this computer's settings; the
 * Mac's own app is `mac-app`; a Chrome extension
 * is `extension` and nothing else; and the site is `site`, for an entry with
 * no interface or a web app of its own. A command on this computer (`cli`)
 * is a way only where the entry writes it: one such as `gh`, whose sign-in
 * the sandbox hides, is an app of its own (`commandSignIn`).
 */
export function catalogWays(entry: AppCatalogEntry): AppWay[] {
  const written = entry.ways ?? [];
  return [
    ...(written.length > 0 ? written : waysFromInterfaces(entry)),
    agentWay(entry),
  ];
}

function waysFromInterfaces(entry: AppCatalogEntry): AppWay[] {
  const extension = entry.interfaces.find(
    (surface) => surface.format === "extension" && surface.storeId,
  );
  if (extension) {
    // Reached only through it, and added by the person from its page.
    return [
      {
        id: "extension",
        label: "Add the extension",
        line: `${entry.name} works in the browser’s pages.`,
        reach: extension,
        steps: [],
      },
    ];
  }
  const ways: AppWay[] = [];
  const add = (way: AppWay) => {
    if (!ways.some((each) => each.id === way.id)) {
      ways.push(way);
    }
  };
  // The first hosted server the app can open, as `catalogWayIn` takes it.
  const mcpEndpoint = catalogEntryMcpEndpoint(entry);
  const mcp =
    mcpEndpoint === undefined
      ? undefined
      : entry.interfaces.find((surface) => surface.endpoint === mcpEndpoint);
  if (mcp) {
    const placement =
      mcp.auth === "none" ? "none" : catalogKeyPlacement(mcp.auth);
    if (placement === "none") {
      add(serverWay(entry, mcp, "Connects with no sign-in.", []));
    } else if (!isKeyPlacement(placement)) {
      add(signInWay(entry, mcp));
    } else if (mcp.keyPage !== undefined) {
      add(tokenWay(entry, mcp, mcp.keyPage));
    }
  }
  const signedInApi = entry.interfaces.find(catalogInterfaceSignsIn);
  if (signedInApi) {
    add(signInWay(entry, signedInApi));
  }
  // The app on this computer, beside whatever else reaches the service:
  // a server it ships inside itself or as a download, or one it serves
  // while it runs.
  const inApp = catalogEntryAppServer(entry);
  const local = entry.interfaces.find(
    (surface) => surface.format === "mcp-local" && surface.package,
  );
  if (local) {
    add(
      serverWay(entry, local, "Runs on this computer.", [
        ...(local.steps ?? []),
        ...keyStep(local),
        {
          action: { allowRun: true },
          text: "Allow it to run on this computer.",
        },
      ]),
    );
  }
  if (inApp && inApp.otherWay !== true) {
    add(appWay(entry, inApp));
  }
  const scripted = catalogEntryScriptedApp(entry);
  if (scripted) {
    add(appWay(entry, scripted.reach));
  }
  const settings = catalogEntryComputerSettings(entry);
  if (settings) {
    add(appWay(entry, settings.reach));
  }
  // Beside a sign-in, a key opens a hosted server, or an API whose guide
  // the directory has; otherwise, an API whatever it has.
  const besideSignIn = ways[0]?.id === "sign-in";
  const keyed = entry.interfaces.find((surface) => {
    const auth = catalogKeyPlacement(surface.auth);
    if (
      surface.endpoint === undefined ||
      surface.keyPage === undefined ||
      auth === undefined
    ) {
      return false;
    }
    return surface.format === "mcp"
      ? besideSignIn && isKeyPlacement(auth)
      : !besideSignIn || entry.apiGuide?.test !== undefined;
  });
  if (keyed?.keyPage !== undefined) {
    add(tokenWay(entry, keyed, keyed.keyPage));
  }
  const macApp = entry.interfaces.find(
    (surface) => surface.format === "mac-app" && surface.bundleId,
  );
  if (macApp) {
    add({
      id: "mac-app",
      label: `Use ${macApp.name} on this Mac`,
      line: `Works with the accounts added in ${macApp.name}.`,
      reach: macApp,
      steps: [
        {
          action: { allowRun: true },
          text: `Allow ${APP_NAME} to use ${macApp.name}.`,
        },
      ],
    });
  }
  if (
    !isDesktopAppOnly(entry) &&
    (ways.length === 0 ||
      entry.interfaces.length === 0 ||
      entry.signIn !== undefined ||
      entry.home !== undefined)
  ) {
    add({
      id: "site",
      label: "Use the website",
      line: `Sign in on ${entry.domain} in ${APP_NAME}’s browser.`,
      reach: {
        endpoint: entry.home ?? `https://${entry.domain}`,
        format: "web",
        name: entry.name,
      },
      steps: [{ action: { site: true }, text: `Sign in on ${entry.domain}.` }],
    });
  }
  if (inApp?.otherWay === true) {
    add(appWay(entry, inApp));
  }
  return ways;
}

/** Whether a key placement puts a key on a hosted server's requests. */
function isKeyPlacement(placement: string | undefined): boolean {
  return placement === "bearer" || placement?.startsWith("header:") === true;
}

function signInWay(entry: AppCatalogEntry, reach: CatalogInterface): AppWay {
  return {
    id: "sign-in",
    label: `Sign in with ${entry.name}`,
    line: `Connect the ${entry.name} account you sign in with.`,
    reach,
    steps: [
      { action: { signIn: true }, text: `Sign in to ${entry.name}.` },
      ...(reach.thenSteps ?? []),
    ],
  };
}

/** The step that gives a server on this machine the key it reads from its environment, where it takes one. */
function keyStep(reach: CatalogInterface): AppStep[] {
  return keyVariableOf(reach).envVar === undefined
    ? []
    : [
        {
          action: { key: true },
          text: `Paste the ${reach.keyName ?? "key"}.`,
        },
      ];
}

/**
 * The app on this computer as the way in: the steps its interface writes,
 * then, for a server it ships inside itself or as a download, the go-ahead to run it, and
 * for the directory's scripts, the go-ahead to use the app, which is when
 * macOS asks about controlling it.
 */
function appWay(entry: AppCatalogEntry, reach: CatalogInterface): AppWay {
  return {
    id: "app",
    label: `Use the ${entry.name} app`,
    line: `Works through ${entry.name} on this computer.`,
    reach,
    steps: [
      ...(reach.steps ?? []),
      ...(reach.program !== undefined || reach.bundle !== undefined
        ? [
            ...keyStep(reach),
            {
              action: { allowRun: true as const },
              text: `Allow ${entry.name}’s own server to run.`,
            },
          ]
        : reach.format === APP_SCRIPTS_FORMAT ||
            reach.format === COMPUTER_SETTINGS_FORMAT
          ? [
              {
                action: { allowRun: true as const },
                text: `Allow ${APP_NAME} to use ${reach.name}.`,
              },
            ]
          : []),
    ],
  };
}

function serverWay(
  entry: AppCatalogEntry,
  reach: CatalogInterface,
  line: string,
  steps: AppWay["steps"],
): AppWay {
  return {
    id: "server",
    label: `Connect ${entry.name}`,
    line,
    reach,
    steps,
  };
}

/** A key made on `keyPage`, under what the service calls it. */
function tokenWay(
  entry: AppCatalogEntry,
  reach: CatalogInterface,
  keyPage: string,
): AppWay {
  const keyName =
    reach.keyName ?? (reach.auth === "api_key" ? "API key" : "key");
  const aKey = `${/^[aeiou]/i.test(keyName) ? "an" : "a"} ${keyName}`;
  return {
    id: "token",
    label: `Use ${aKey}`,
    line: `Make ${aKey} on ${entry.name}’s site and paste it here.`,
    reach,
    steps: [
      {
        action: { open: keyPage },
        text: reach.keySteps ?? `Make ${aKey}.`,
      },
      { action: { key: true }, text: `Paste the ${keyName}.` },
    ],
  };
}

function agentWay(entry: AppCatalogEntry): AppWay {
  return {
    id: "agent",
    label: `Set up with ${APP_NAME}`,
    line: `A chat sets ${entry.name} up with you.`,
    steps: [],
  };
}
