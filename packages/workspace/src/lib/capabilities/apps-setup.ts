import { type WorkspaceAppsConfig } from "../../types";
import { type PersonData } from "../person-data";
import { TOOL_NAMES } from "../../tools/name";
import { APP_NAME } from "@instrument-org/shared";
import { findSecrets } from "@instrument-org/shared/secrets";
import {
  APP_CATEGORIES,
  directoryByUse,
} from "@instrument-org/shared/app-directory";
import ms from "ms";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";

import { accountHere, accountLabel } from "../apps/account";
import { isLoopbackHost } from "../apps/app-address";
import { appListChanged } from "../apps/changed";
import { isXApp } from "../apps/x-site";
import { recordSetupTouch } from "../setup-changes";
import { TRUNCATE_HEAD_BYTES, TRUNCATE_TAIL_BYTES } from "../truncate-buffer";
import { accountsDiffer } from "../apps/context";
import {
  type AppCatalogEntry,
  catalogApi,
  catalogApiAt,
  catalogApiSignInClient,
  catalogEndpointNeedsClient,
  catalogInterfaceLacksClient,
  catalogEntryAt,
  catalogEntryForApp,
  findCatalogEntry,
  getAppCatalog,
  isWebsiteEntry,
  searchAppCatalog,
  serviceManifestFields,
  type StepCheck,
  appProgramLaunch,
  appBundleFor,
  catalogEntryAppBundle,
  catalogEntryAppProgram,
  isAppServerCommand,
  isServedByApp,
} from "../apps/catalog";
import {
  disconnectApp,
  disconnectWholeApp,
  nameAppAccount,
  recordSiteSeen,
} from "../apps/connection";
import {
  otherAppsOfService,
  serviceOfApp,
  unnamedToAsk,
} from "../apps/service-siblings";
import { signerOfApp } from "../apps/app-bundle";
import { appFileOf } from "../apps/app-file";
import { appTitles } from "../apps/titles";
import {
  APP_MANIFEST_EXAMPLE,
  type AppManifest,
  AppManifestSchema,
  type AppSlug,
  AppSlugSchema,
  hasOwnAccount,
  isBundleAddress,
  manifestHash,
} from "../apps/manifest";
import {
  credentialMovedMessage,
  lookupAppKeys,
} from "../apps/credential-origin";
import { appKeySlots } from "../apps/keys";
import { credentialOrigin } from "../apps/origin-bound";
import {
  AccountNameRefused,
  AppRenameRefused,
  guidePlaceholdersLeft,
  guideSkeleton,
  listApps,
  type AppInfo,
  loadApp,
  readAppGuide,
  readAppSetup,
  renameApp,
  withWays,
  writeApp,
  writeAppGuide,
  writeAppSetup,
} from "../apps/store";
import {
  accountLooks,
  type AccountLookChange,
  AccountLookRefused,
  setAccountLook,
} from "../apps/account-look";
import { checkAppIcon, findAppIcon, setAppIcon } from "../apps/icon";
import { webSignInStanding } from "../apps/browser-site-data";
import { apiTest } from "../apps/catalog-setups";
import { appSiteFor } from "../apps/site";
import { mcpSignInSupport, packageExists } from "../apps/preflight";
import { directorySetsUp, sameAddress, siteSetup } from "../apps/set-up";
import {
  addsAccountOnWeb,
  catalogKeyPlacement,
  catalogSignInKind,
  catalogWayIn,
  parseAuths,
} from "../apps/way-in";
import { wayOfApp } from "../apps/app-way";
import {
  isReservedWayId,
  ownWayId,
  reachWord,
  splitWay,
  waySlug,
  wayTakes,
} from "../apps/app-ways";
import { apiStep, apiToAdd, otherWays } from "../apps/reach";
import { addressesOf, guideToWrite, wayReference } from "../apps/way-reference";
import {
  apiInEntry,
  connectByName,
  DIFFERENT_ACCOUNTS,
  guideOfWay,
  noAppBeside,
  onlyTheirOwnKey,
  reachedAlready,
  siteInstead,
  writeInGuide,
} from "../../model-text/commands/app-ways-model-text";
import { catalogWays } from "../apps/ways";
import { COMPUTER_SETTINGS_FORMAT } from "../computer-settings/apps";
import { APP_SCRIPTS_FORMAT } from "../mac-apps/app-scripts";
import { macAppNamed } from "../mac-apps/bundled-apps";
import { bundledMacAppHere } from "../apps/mac-app";
import { formatAppTestReport, runAppTest } from "../apps/test-app";
import { recordAppGuideHandOff } from "../apps/guide-hand-off";
import {
  APP_COMMAND,
  APP_SETUP_IS_THE_CHATS,
  appServerNotCommand,
  APPS_ARE_THE_CHATS,
  askUnnamedService,
  noSignInInBrowser,
  serviceAccounts,
} from "../../model-text/commands/app-command";
import { isRecord } from "../is-record";
import { AppField, requireApp, withTimeout } from "./apps";
import {
  CapabilityFailure,
  type CapabilityContext,
  defineCapability,
  type Role,
} from "./define";

/**
 * The words that set an app up: the directory, writing it, testing it
 * until it connects, its setup, guide, icon, name and account, and taking its key
 * away. On the command line only: a script calls connected apps, and
 * setting one up is the agent's own step, with its output in front of it.
 */

const TEST_TIMEOUT_MS = ms("1 minute");

// How many matches a query gets in full before the rest fall back to one line
// each. A word like "data" matches dozens, and rendering those in full is the
// same wall of text the bare listing used to be.
const CATALOG_DETAIL_LIMIT = 10;

/** What a setup word answers: what it did, in a line or a few. */
const Said = z.string();

/** The catalog, as lines: what each service is and how it is reached. */
function describeCatalogEntry(entry: AppCatalogEntry, role: Role): string {
  const surfaces = entry.interfaces.map((surface) => {
    // Said in words, so the endpoint is not mistaken for one to set up.
    const auth = catalogInterfaceLacksClient(surface)
      ? ` (not usable: its sign-in takes only a client registered with ${entry.name}, which ${APP_NAME} does not have yet${surface.approval ? `; ${surface.approval.why}` : ""})`
      : surface.auth
        ? // A sign-in with Instrument's own client is a sign-in like any other.
          ` (${surface.auth === "oauth-client" ? "oauth" : surface.auth})`
        : "";
    return `    ${surface.format.padEnd(9)} ${surface.endpoint ?? surface.package ?? (surface.storeId ? `${surface.storeId} on the Chrome Web Store${surface.desktopApp ? ", pairs with its desktop app" : ""}` : surface.name)}${auth}`;
  });
  const methods =
    entry.authMethods.length === 0
      ? "none needed"
      : entry.authMethods
          .map(
            (method) =>
              `${method.label}${method.note ? `: ${method.note}` : ""}`,
          )
          .join("; ");
  const way = catalogWayIn(entry);
  const macApp =
    way.kind === "mac-app" ||
    way.kind === "app-scripts" ||
    way.kind === "computer-settings"
      ? bundledMacAppHere(way.bundleId)
      : undefined;
  const start = `${APP_COMMAND.name} new ${entry.slug} --name '${entry.name}'`;
  const ways = catalogWays(entry);
  // What the user does before an app on this computer answers; the
  // go-ahead to run its server is the card's own.
  const onThisComputer = ways.find(
    (each) =>
      each.id === "app" ||
      each.reach?.format === "cli" ||
      each.reach?.format === "mcp-local",
  );
  const steps =
    onThisComputer !== undefined && onThisComputer === ways[0]
      ? onThisComputer.steps.filter(
          (step) => !(step.action && "allowRun" in step.action),
        )
      : [];
  // The app on this computer where another way comes first.
  const besides =
    onThisComputer?.id === "app" && onThisComputer !== ways[0]
      ? onThisComputer.reach
      : undefined;
  const howTo =
    way.kind === "cli"
      ? `${start} --command ${way.command}, then ask with ${TOOL_NAMES.connectApp}, whose card walks the user through the steps below that are not done. Connected, it is worked through its own command line in bash: \`${way.command} help\`.`
      : way.kind === "extension"
        ? `none: ${entry.name} is a Chrome extension the user adds to ${APP_NAME}'s browser from its page in Apps, and it fills passwords there for the user. Nothing is set up for a chat, and its own pages are refused to you.`
        : way.kind === "mcp"
          ? `${start} --mcp ${way.endpoint}${way.auth ? ` --auth ${way.auth}` : ""}`
          : way.kind === "local"
            ? `${start} --local ${way.package} --runtime ${way.runtime}${way.args.map((arg) => ` --arg='${arg}'`).join("")}${way.macApp ? ` --mac-app ${way.macApp}` : ""}${way.envVar ? ` --auth env:${way.envVar}` : ""}${steps.length > 0 ? `, then ask with ${TOOL_NAMES.connectApp}, whose card walks the user through the steps below that are not done.` : ""}`
            : way.kind === "app-program"
              ? `${appProgramSetUp(start, way)}, then ask with ${TOOL_NAMES.connectApp}: the server ${entry.name} ships inside its own app, which the user allows on the card once the steps below are done.`
              : way.kind === "app-bundle"
                ? `${appBundleSetUp(start, way)}, then ask with ${TOOL_NAMES.connectApp}: ${entry.name}'s own server, which ${APP_NAME} downloads, checks and runs itself once the user allows it on the card and the steps below are done. Never download it yourself.`
                : way.kind === "api"
                  ? `${start} --api ${way.endpoint} --auth ${way.auth} --test ${way.test ?? "<a cheap GET, such as /me>"}`
                  : way.kind === "mac-app"
                    ? macApp === undefined
                      ? entry.family === "apple"
                        ? `none: ${APP_NAME} has no way into ${way.name} in this build, and there is no other way in.`
                        : `${start} --web ${entry.home ?? `https://${entry.domain}`}  (${APP_NAME} has no way into ${way.name} in this build, so ${entry.name} is worked on its site)`
                      : entry.family === "apple"
                        ? `${APP_COMMAND.name} new ${entry.slug} --name '${macApp.name}' --local ${macApp.server} --runtime bundled, then ${TOOL_NAMES.connectApp}: ${APP_NAME}'s own way into ${macApp.name}, which reads every account added there.`
                        : `through ${macApp.name} on this Mac when its account is added there, which is \`${APP_COMMAND.name} catalog ${macApp.server}\`; otherwise \`${start} --web ${entry.home ?? `https://${entry.domain}`}\`.`
                    : way.kind === "app-scripts" ||
                        way.kind === "computer-settings"
                      ? macApp === undefined
                        ? `none: ${APP_NAME} has no way into ${way.name} in this build, and there is no other way in.`
                        : `${APP_COMMAND.name} new ${entry.slug} --name '${macApp.name}' --local ${macApp.server} --runtime bundled, then ask with ${TOOL_NAMES.connectApp}: ${APP_NAME}'s own way into ${macApp.name}, which the user allows on the card once the steps below are done.`
                      : isXApp({ type: "web", url: way.url })
                        ? `${start} --web ${way.url}  (on the web, with ${APP_NAME}'s own X tools for search and threads, which run on the user's Grok subscription; the rest of X is worked on its site in a tab)`
                        : `${start} --web ${way.url}  (on the web: ${besides ? "" : "no other way in works from here yet, so "}the user signs in on the site in ${APP_NAME}'s browser and it is worked in a tab)`;
  const byName =
    role === "chat" && directorySetsUp(entry)
      ? `${connectByName(entry.slug)}. By hand: `
      : "";
  // Beside what the entry is set up on, which is an API already where the
  // way in is one.
  const api = way.kind === "api" ? undefined : catalogApi(entry);
  const keySurface =
    way.kind === "mcp" || way.kind === "api"
      ? entry.interfaces.find((surface) => surface.endpoint === way.endpoint)
      : undefined;
  const limits = entry.interfaces.find(
    (surface) =>
      surface.format === "mac-app" ||
      (way.kind === "cli" &&
        surface.format === "cli" &&
        surface.name === way.command) ||
      (way.kind === "app-scripts" && surface.format === APP_SCRIPTS_FORMAT) ||
      (way.kind === "computer-settings" &&
        surface.format === COMPUTER_SETTINGS_FORMAT) ||
      (way.kind === "app-program" && surface.program === way.program) ||
      (way.kind === "app-bundle" && surface.bundle?.url === way.url) ||
      (way.kind === "local" && surface.package === way.package) ||
      (way.kind === "mcp" &&
        isServedByApp(surface) &&
        surface.endpoint === way.endpoint),
  )?.limits;
  const besidesInApp =
    besides?.program === undefined ? undefined : catalogEntryAppProgram(entry);
  const besidesBundle =
    besides?.bundle === undefined ? undefined : catalogEntryAppBundle(entry);
  const besidesSetUp = besidesInApp
    ? appProgramSetUp(start, besidesInApp)
    : besidesBundle
      ? appBundleSetUp(start, besidesBundle)
      : besides?.endpoint
        ? `${start} --mcp ${besides.endpoint} --auth ${catalogKeyPlacement(besides.auth) ?? "none"}`
        : undefined;
  return [
    `${entry.slug}  ${entry.name}  ${entry.domain}`,
    `  ${entry.tagline}`,
    ...surfaces,
    // A website has no key or client to ask about: its sign-in is the site's own.
    isWebsiteEntry(entry)
      ? `  sign-in: on ${entry.domain}, in ${APP_NAME}'s browser`
      : way.kind === "extension"
        ? `  sign-in: in the extension, by the user`
        : `  auth: ${methods}`,
    ...(entry.docsUrl ? [`  docs: ${entry.docsUrl}`] : []),
    // A task sets nothing up, so it is given no line it cannot run.
    `  set up: ${role === "chat" || way.kind === "extension" ? `${byName}${howTo}` : "by the chat, named in your needs fence"}`,
    ...(api === undefined
      ? []
      : [`  its API as well: ${apiInEntry(apiStep(entry.slug, api), role)}`]),
    ...(besidesSetUp
      ? [
          `  through the ${entry.name} app on this computer instead, when the user asks for that: ${besidesSetUp}, then ${TOOL_NAMES.connectApp}, whose card walks the user through its steps.${besides?.limits ? ` ${besides.limits}` : ""}`,
        ]
      : []),
    ...(steps.length > 0
      ? [
          "  steps the user takes first, in order:",
          ...steps.map(
            (step, index) =>
              `    ${index + 1}. ${step.text}${step.check ? ` (${describeStepCheck(step.check)})` : ""}`,
          ),
        ]
      : []),
    ...(addsAccountOnWeb(entry) && role === "chat"
      ? [
          `  another account: on the web, \`${APP_COMMAND.name} new ${entry.slug}-2 --name '${entry.name}' --web ${entry.home ?? `https://${entry.domain}`}\` beside the one already here; its card opens ${entry.name}'s page for adding an account.`,
        ]
      : []),
    ...(keySurface?.keyPage
      ? [
          `  key: made at ${keySurface.keyPage}${keySurface.keySteps ? `: ${keySurface.keySteps}` : ""} The key card links there.`,
        ]
      : []),
    ...(limits ? [`  limits: ${limits}`] : []),
  ].join("\n");
}

/** The set-up line for a server an installed app ships inside itself. */
function appProgramSetUp(
  start: string,
  way: { bundleId: string; envVar?: string; program: string },
): string {
  return `${start} --local '${way.program}' --runtime app --mac-app ${way.bundleId}${way.envVar ? ` --auth env:${way.envVar}` : ""}`;
}

/**
 * Refuses a server download that would be refused once it is allowed: at
 * another address than the one the directory has for the Mac app, not an
 * `.mcpb` file, or for an app that is not here to hold its signature to.
 */
async function checkBundle(
  url: string,
  macApp: string | undefined,
  args: string[],
): Promise<void> {
  if (args.length > 0) {
    throw new Error(
      "--runtime bundle takes no --arg: the server is started as its developer ships it.",
    );
  }
  if (macApp === undefined) {
    throw new Error(
      "--runtime bundle needs --mac-app <bundle id>, the installed app the server is for: it runs only when that app's developer signed it.",
    );
  }
  const listed = appBundleFor(macApp);
  if (listed !== undefined) {
    if (listed.url !== url) {
      throw new Error(
        `the directory has ${macApp}'s server at ${listed.url}, so set it up by the line \`${APP_COMMAND.name} catalog\` gives.`,
      );
    }
    return;
  }
  if (!isBundleAddress(url)) {
    throw new Error(
      `--runtime bundle takes the https address of an .mcpb file, as the developer's own docs or releases page gives it (got "${url}").`,
    );
  }
  const signer = await signerOfApp(macApp);
  if ("error" in signer) {
    throw new Error(signer.error);
  }
}

/** The set-up line for a server a Mac app's developer ships as a download. */
function appBundleSetUp(
  start: string,
  way: { bundleId: string; envVar?: string; url: string },
): string {
  return `${start} --local ${way.url} --runtime bundle --mac-app ${way.bundleId}${way.envVar ? ` --auth env:${way.envVar}` : ""}`;
}

/** When a step is done, as its check says, for the agent to look for itself. */
function describeStepCheck(check: StepCheck): string {
  if ("app" in check) {
    return `done once the app ${check.app} is installed`;
  }
  if ("command" in check) {
    return `done once \`${check.command}\` is on the PATH`;
  }
  if ("run" in check) {
    return `done once \`${check.run}\` exits 0${check.has === undefined ? "" : ` and prints "${check.has}"`}${check.lacks === undefined ? "" : ` and no longer prints "${check.lacks}"`}`;
  }
  if ("file" in check) {
    return `done once ${check.file} exists`;
  }
  if ("answers" in check) {
    return `done once ${check.answers} answers`;
  }
  return `done once the app is ${check.connection}`;
}

/** Writing or changing an app is the chat's: every chat uses it. */
const CHATS = { roleRefusal: APP_SETUP_IS_THE_CHATS, roles: ["chat"] } as const;

/** What a setup word says, with the newline the command line adds back. */
function ok(text: string) {
  return text.trimEnd();
}

async function runCatalog(
  words: string,
  { role }: Pick<CapabilityContext, "role">,
) {
  const describe = (entry: AppCatalogEntry) =>
    describeCatalogEntry(entry, role);
  const query = words.trim();
  const entries = searchAppCatalog(query);
  if (entries.length === 0) {
    if (role === "task") {
      return ok(
        `Nothing in the directory matches "${query}". ${APPS_ARE_THE_CHATS}\n`,
      );
    }
    return ok(
      `Nothing in the directory matches "${query}". Set it up by hand. For a service you do not know, look up what this command can actually take, not a manifest shape of your own: the service's MCP endpoint if it has one, otherwise its API base URL, one cheap GET that proves a key, and which of oauth, bearer, basic, basic:<user>, header:<Name>, query:<param>, or none the key rides in -- those words, not a scheme of its own. Then \`${APP_COMMAND.name} new\`. An installed Mac app's .mcpb file: \`${APP_COMMAND.name} new <name> --local <its https address> --runtime bundle --mac-app <bundle id>\`; ${APP_NAME} downloads and checks it, so do not fetch it.\n`,
    );
  }
  // Every entry in full runs past what a command's output keeps, and what gets
  // dropped is the middle: the directory went in whole and came back missing
  // the alphabet from "consensus" to "slack". So a listing nobody narrowed is
  // one line each, which fits, and a word brings back the detail.
  if (query === "") {
    return ok(listByCategory(entries));
  }
  // A category's word lists that category whole, as the Apps page's "All"
  // does, rather than everything whose tagline mentions the word. One with
  // nothing in it is a word like any other.
  const category = categoryNamed(query);
  const inCategory = directoryByUse(
    entries.filter((entry) => entry.category === category?.id),
  );
  if (category !== undefined && inCategory.length > 0) {
    return ok(
      `${category.label}: ${inCategory.length} services, most used first.\n\n${describeMatches(inCategory, `in ${category.label}`, describe)}`,
    );
  }
  return ok(describeMatches(entries, `match "${query}"`, describe));
}

/**
 * How many websites a category names in the listing before pointing at the
 * rest, as many as the Apps page shows before its "All".
 */
const WEBSITES_NAMED = 9;

/**
 * How many of a category's services, websites aside, get a line of their own
 * in the whole listing. The rest go by id on one line, so the listing fits the
 * output a command is allowed as the directory grows.
 */
const SERVICES_DESCRIBED = 12;

/** The category a query names by its id or its label, if it names one. */
function categoryNamed(query: string) {
  const word = query.toLowerCase();
  return APP_CATEGORIES.find(
    ({ id, label }) => id === word || label.toLowerCase() === word,
  );
}

/**
 * How many matches past the ones in full get a line each, whatever they are.
 * Further down, a website goes by its id alone.
 */
const MATCHES_DESCRIBED = 50;

/**
 * The bytes a list of matches stays within, under what a command's output
 * keeps before its middle is dropped.
 */
const MATCHES_BYTES = (TRUNCATE_HEAD_BYTES + TRUNCATE_TAIL_BYTES) * 0.95;

/**
 * The detail on the first few matches, a line for each of the next, and the
 * websites after those by id: a category has hundreds, more with every row
 * added, and a line each ran past what a command's output keeps. Ids that do
 * not fit either are counted.
 */
function describeMatches(
  entries: AppCatalogEntry[],
  // What the rest are, after their count: `match "data"`, `in Travel`.
  rest: string,
  describe: (entry: AppCatalogEntry) => string,
) {
  const detailed = entries
    .slice(0, CATALOG_DETAIL_LIMIT)
    .map(describe)
    .join("\n\n");
  const others = entries.slice(CATALOG_DETAIL_LIMIT);
  if (others.length === 0) {
    return `${detailed}\n`;
  }
  const further = others.slice(MATCHES_DESCRIBED);
  const byId = further.filter(isWebsiteEntry);
  const described = [
    ...others.slice(0, MATCHES_DESCRIBED),
    ...further.filter((entry) => !isWebsiteEntry(entry)),
  ];
  const listed = `${detailed}\n\n${others.length} more ${rest}:\n${described.map(summarizeCatalogEntry).join("\n")}\n`;
  if (byId.length === 0) {
    return listed;
  }
  const heading = `\n${byId.length} of them by id alone, each a website the user signs in to. \`${APP_COMMAND.name} catalog <id>\` for what one is and the line that sets it up:\n`;
  const uncounted = (count: number) =>
    `, and ${count} more, each found by its name`;
  let room =
    MATCHES_BYTES -
    Buffer.byteLength(listed + heading + uncounted(byId.length));
  const named: string[] = [];
  for (const { slug } of byId) {
    room -= slug.length + 2;
    if (room < 0) {
      break;
    }
    named.push(slug);
  }
  const more = byId.length - named.length;
  return `${listed}${heading}${named.join(", ")}${more > 0 ? uncounted(more) : ""}\n`;
}

/** The directory nobody narrowed: each category's services, a line each. */
function listByCategory(entries: AppCatalogEntry[]) {
  const groups = APP_CATEGORIES.flatMap(({ id, label }) => {
    const inCategory = entries.filter((entry) => entry.category === id);
    if (inCategory.length === 0) {
      return [];
    }
    // A website's line would say only that it is a website, and there are
    // hundreds, more with every row added: the most used go by id on one
    // line, and the category's word lists the rest, so the listing stays
    // the same size however many websites the directory grows to.
    const websites = inCategory.filter(isWebsiteEntry);
    const services = inCategory.filter((entry) => !isWebsiteEntry(entry));
    const lines = services
      .slice(0, SERVICES_DESCRIBED)
      .map(summarizeCatalogEntry);
    const others = services.slice(SERVICES_DESCRIBED);
    if (others.length > 0) {
      lines.push(
        `  ${ALSO_LABEL} ${others.map(({ slug }) => slug).join(", ")}`,
      );
    }
    if (websites.length > 0) {
      const named = websites.slice(0, WEBSITES_NAMED).map(({ slug }) => slug);
      const more = websites.length - named.length;
      lines.push(
        `  ${WEBSITES_LABEL} ${named.join(", ")}${more > 0 ? `, and ${more} more: \`${APP_COMMAND.name} catalog ${id}\`` : ""}`,
      );
    }
    return [`${label}\n${lines.join("\n")}`];
  });
  return `${entries.length} services, by category, most used first; after \`${ALSO_LABEL}\`, services by id alone; websites the user signs in to come last in each, the most used by id. \`${APP_COMMAND.name} catalog <words>\` for what one is, how it is reached, and the line that sets it up; \`${APP_COMMAND.name} catalog <category>\` for every service in one.\n\n${groups.join("\n\n")}\n`;
}

async function runDisconnect(apps: WorkspaceAppsConfig, slug: string) {
  const app = await requireApp(slug);
  // A way's name ends that way alone, `linear.tools` where the app's own
  // setup is on them too.
  await (splitWay(slug).way === undefined
    ? disconnectWholeApp(apps, app.slug)
    : disconnectApp(apps, app.slug));
  return ok(
    `Disconnected ${slug}. It stays set up; ${TOOL_NAMES.connectApp} asks the user again.\n`,
  );
}

async function runGuide(
  apps: WorkspaceAppsConfig,
  slug: string,
  text: string | undefined,
  role: Role,
) {
  const written = text?.trim();
  if (!written && (await loadApp(slug)).isErr()) {
    const listed = await apiToAdd(apps, slug, role);
    if (listed !== undefined) {
      const { reference, toConnect } = listed;
      recordAppGuideHandOff({
        app: slug,
        guide: reference,
        printed: reference,
      });
      return { beside: `\n${toConnect}\n`, text: reference };
    }
  }
  const app = await requireApp(slug);
  if (written) {
    // Every later chat reads the guide, so a key written into it would be
    // in front of every one of them; refused here rather than found later by
    // `test`.
    const secrets = [
      ...new Set(findSecrets(written).map(({ label }) => label)),
    ];
    if (secrets.length > 0) {
      throw new Error(
        `guide: not written, it has a secret in it (${secrets.join(", ")}). A guide never keeps a key, token or password: write how the service works without it. The app's key is kept apart from its guide and added to each request.`,
      );
    }
    // One guide for the app, whichever of its ways was named.
    const { app: base } = splitWay(app.slug);
    // A task adds what it learned and takes nothing out: the guide is every
    // chat's, and nobody watches a task rewrite it.
    const had = role === "chat" ? "" : ((await readAppGuide(app.slug)) ?? "");
    const adds = had.trim() !== "" && !written.includes(had.trim());
    await writeAppGuide(
      app.slug,
      adds ? `${had.trimEnd()}\n\n${written}` : written,
    );
    touchedApp(app);
    const stored = await readAppGuide(app.slug);
    if (stored !== null) {
      recordAppGuideHandOff({ app: base, guide: stored });
    }
    if (role !== "chat") {
      return {
        text: adds
          ? `Added to the end of ${app.slug}'s guide, below what it had.\n`
          : `Wrote ${app.slug}'s guide.\n`,
      };
    }
    const left = guideToWrite(app, written).prompts;
    return {
      text:
        left.length > 0
          ? `Wrote the guide, but these prompts are still in it: ${left.map((prompt) => `"${prompt}"`).join(" ")} Replace each with its answer and write it again.\n`
          : `Wrote the guide. Run \`${APP_COMMAND.name} test ${app.slug}\`, or ask with ${TOOL_NAMES.connectApp}.\n`,
    };
  }
  return guideAndBeside(apps, app, role);
}

/** The accounts the user has of an app's service, or nothing where this is the only one. */
async function accountsOfItsService(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  app: AppInfo,
): Promise<string> {
  const service = serviceOfApp(app);
  if (service === undefined) {
    return "";
  }
  const { app: base } = splitWay(app.slug);
  const others = await otherAppsOfService(base, service);
  if (others.length === 0) {
    return "";
  }
  const accounts = [await requireApp(base), ...others];
  const connections = await apps.connections.list();
  const looks = await accountLooks(apps, accounts);
  return `\n${serviceAccounts(
    findCatalogEntry(service, undefined)?.name ?? app.name,
    accounts.map((each) => ({
      called: looks.get(each.slug)?.name,
      label: accountLabel(each, connections[each.slug]),
      slug: each.slug,
    })),
  )}\n`;
}

/**
 * The app's guide as it is stored, so what prints goes back in unchanged, and
 * beside it what is not stored: what the API named takes and the service's
 * other addresses, or where the app's further ways say as much, and what
 * else reaches the service.
 */
async function guideAndBeside(
  apps: WorkspaceAppsConfig,
  app: AppInfo,
  role: Role,
) {
  const { app: base, way } = splitWay(app.slug);
  const guide = await readAppGuide(app.slug);
  const reference = wayReference(app);
  if (guide === null && reference === undefined) {
    throw new Error(
      `"${base}" has no guide. Write one with \`${APP_COMMAND.name} guide ${base} <<'EOF'\`.`,
    );
  }
  const [, ...ways] = way === undefined ? await withWays([app]) : [];
  const beside = `${await accountsOfItsService(apps, app)}${reference ?? ""}${await addressesOf(apps, app)}${ways
    .filter((each) => wayReference(each) !== undefined)
    .map((each) => `${guideOfWay(each.slug)}\n`)
    .join("")}${(await otherWays(apps, app, role)) ?? ""}`;
  if (guide !== null) {
    recordAppGuideHandOff({ app: base, guide, printed: guide });
  }
  if (reference !== undefined) {
    recordAppGuideHandOff({
      app: app.slug,
      guide: reference,
      printed: reference,
    });
  }
  return { ...(beside !== "" && { beside }), text: guide ?? "" };
}

async function runIcon(
  slug: string,
  source: string | undefined,
  readShellFile: CapabilityContext["readShellFile"],
) {
  const app = await requireApp(slug);
  if (!source) {
    throw new Error(
      `icon takes the app and a file: ${APP_COMMAND.name} icon ${app.slug} <path to a .svg or .png>.`,
    );
  }
  const service = catalogEntryForApp(app.slug, app.manifest);
  if (service !== undefined) {
    throw new CapabilityFailure(
      `${app.slug} is drawn with ${service.name}'s own icon. A picture to tell this account apart goes on the account, and is its company's logo or the person's photo, never ${service.name}'s logo: ${APP_COMMAND.name} account ${app.slug} --picture <path to a .svg or .png>.`,
      "refused",
    );
  }
  if (readShellFile === undefined) {
    throw new Error("an icon is set from the shell, which reads its file.");
  }
  let bytes: Uint8Array;
  try {
    bytes = await readShellFile(source);
  } catch {
    throw new Error(`cannot read ${source}.`);
  }
  const checked = checkAppIcon(bytes);
  if ("error" in checked) {
    throw new Error(`${source} cannot be ${app.slug}'s icon: ${checked.error}`);
  }
  await setAppIcon(app.slug, bytes, checked.fileName);
  touchedApp(app);
  appListChanged();
  return ok(
    `${app.slug} is drawn with ${source} now, everywhere it appears.\n`,
  );
}

async function runRename(slug: string, name: string) {
  const app = await requireApp(slug);
  const named = await renameApp(app.slug, name).catch((error: unknown) => {
    throw error instanceof AppRenameRefused
      ? new CapabilityFailure(error.message, "refused")
      : error;
  });
  touchedApp({ name: named, slug: app.slug });
  appListChanged();
  return ok(`${app.slug} is ${named} wherever it appears now.\n`);
}

async function runSite(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  state: "signed-in" | "signed-out",
) {
  const app = await requireApp(slug);
  await recordSiteSeen(apps, app.slug, {
    by: "chat",
    manifest: app.manifest,
    manifestHash: app.manifestHash,
    state,
  });
  const seen = state === "signed-in" ? "signed in" : "signed out";
  const next =
    app.manifest.type === "web" && state === "signed-out"
      ? ` ${TOOL_NAMES.connectApp} asks the user to sign in.`
      : "";
  return ok(
    `${app.name}'s site is recorded as ${seen} on this computer.${next}\n`,
  );
}

async function runAccount(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  input: z.output<typeof AccountInput>,
  { readShellFile, role }: Pick<CapabilityContext, "readShellFile" | "role">,
) {
  const { account, app: slug, clear } = input;
  const app = await requireApp(slug);
  const named = account.trim();
  const look = await lookChange(input, readShellFile);
  if ((clear || named !== "" || look !== undefined) && role !== "chat") {
    throw new CapabilityFailure(APP_SETUP_IS_THE_CHATS, "refused");
  }
  if (look !== undefined) {
    return changeLook(apps, app, look);
  }
  if (clear) {
    await nameAppAccount(apps, app.slug, undefined);
    touchedApp(app);
    appListChanged();
    return ok(`${app.slug} no longer names an account.\n`);
  }
  if (named === "") {
    const connection = await apps.connections.get(app.slug);
    const here = accountHere(app, connection);
    const last = accountLabel(app, connection);
    return ok(
      here !== undefined
        ? `${app.slug} is signed in as ${here}.\n`
        : `${last === undefined ? `${app.slug} names no account yet.` : `${app.slug} was last named ${last}, which ${connection?.status === "connected" ? "may not be who it is signed in as on this computer" : "is not signed in on this computer"}.`} Name it with \`${APP_COMMAND.name} account ${app.slug} '<account>'\` once you have seen which one it is.\n`,
    );
  }
  const manifest = await nameAppAccount(apps, app.slug, named).catch(
    (error: unknown) => {
      throw error instanceof AccountNameRefused
        ? new CapabilityFailure(error.message, "refused")
        : error;
    },
  );
  touchedApp(app);
  appListChanged();
  const service = catalogEntryForApp(app.slug, manifest)?.slug;
  const siblings =
    service === undefined ? [] : await otherAppsOfService(app.slug, service);
  const moved =
    manifest.type === "web" &&
    app.manifest.type === "web" &&
    manifest.url !== app.manifest.url
      ? ` It opens at ${manifest.url}, that account's own address.`
      : "";
  return ok(
    `${await shownNow(apps, app, named)}${moved}${await besideAnotherAccount(apps, app.slug)}${await nameUnnamedToo(apps, siblings, "before you reply")}\n`,
  );
}

/** How an app whose account was just named reads to the user, which its account tells apart from the service's others. */
async function shownNow(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  app: AppInfo,
  named: string,
): Promise<string> {
  const titled = (await appTitles(apps)).get(splitWay(app.slug).app);
  return titled?.shared
    ? `${app.slug} shows as ${titled.title} now.`
    : `${app.slug} is ${app.name} (${named}) wherever it appears now.`;
}

/** What the command asks of how the account looks to the user, or nothing where it asks nothing. */
async function lookChange(
  { emoji, icon, name, picture, plain }: z.output<typeof AccountInput>,
  readShellFile: CapabilityContext["readShellFile"],
): Promise<AccountLookChange | undefined> {
  const file = picture;
  let mark: AccountLookChange["mark"];
  if (file !== undefined) {
    if (readShellFile === undefined) {
      throw new Error("a picture is set from the shell, which reads its file.");
    }
    let bytes: Uint8Array;
    try {
      bytes = await readShellFile(file);
    } catch {
      throw new Error(`cannot read ${file}.`);
    }
    mark = { bytes, type: "picture" };
  } else if (emoji !== undefined) {
    mark = { emoji, type: "emoji" };
  } else if (icon !== undefined) {
    mark = { icon, type: "icon" };
  } else if (plain) {
    mark = { type: "none" };
  }
  return mark === undefined && name === undefined
    ? undefined
    : {
        ...(mark !== undefined && { mark }),
        ...(name !== undefined && { name }),
      };
}

async function changeLook(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  app: AppInfo,
  change: AccountLookChange,
) {
  const { slug } = app;
  await setAccountLook(apps, slug, change).catch((error: unknown) => {
    throw error instanceof AccountLookRefused
      ? new CapabilityFailure(error.message, "refused")
      : error;
  });
  touchedApp(app);
  appListChanged();
  const said = [
    change.name === undefined
      ? undefined
      : change.name === null || change.name.trim() === ""
        ? "goes by its own name again"
        : `is called ${change.name.trim()}`,
    change.mark === undefined
      ? undefined
      : change.mark?.type === "none"
        ? "shows the app's plain icon"
        : `wears that ${change.mark?.type ?? "picture"} on the app's icon`,
  ].filter((words) => words !== undefined);
  // Every app of Google's signed in to the account shows the same.
  const { apps: present } = await listApps();
  const looks = await accountLooks(apps, present);
  const own = looks.get(slug);
  const label = accountLabel(app, await apps.connections.get(slug));
  const connections = await apps.connections.list();
  const shared =
    catalogEntryForApp(slug, app.manifest)?.family === "google" &&
    label !== undefined
      ? present
          .filter(
            (each) =>
              each.slug !== slug &&
              looks.get(each.slug)?.name === own?.name &&
              catalogEntryForApp(each.slug, each.manifest)?.family ===
                "google" &&
              accountLabel(each, connections[each.slug])?.toLowerCase() ===
                label.toLowerCase(),
          )
          .map((each) => each.slug)
      : [];
  return ok(
    `${slug}'s account ${said.join(" and ")} wherever it appears now${shared.length === 0 ? "" : `, ${shared.join(", ")} included, which ${shared.length === 1 ? "is" : "are"} signed in to the same one`}.\n`,
  );
}

/** What naming an account shows of the app's other connections here: that one is signed in as somebody else. */
async function besideAnotherAccount(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: AppSlug,
): Promise<string> {
  const app = await requireApp(splitWay(slug).app);
  return accountsDiffer(await withWays([app]), await apps.connections.list())
    ? ` ${app.name}'s connections are signed in as ${DIFFERENT_ACCOUNTS}.`
    : "";
}

/** Records that the turn changed an app that was there already. */
function touchedApp({ name, slug }: Pick<AppInfo, "name" | "slug">): void {
  recordSetupTouch({ existedBefore: true, kind: "app", name, slug });
}

/**
 * Asks for the account of each app of the same service that has one and names none:
 * two apps of one service are told apart only by their accounts, and the
 * first of them was set up alone, with nothing to tell apart. One whose
 * service can be asked is named `before` the next step; any other once its
 * account is plain.
 */
async function nameUnnamedToo(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  siblings: AppInfo[],
  before: string,
): Promise<string> {
  const askable = await unnamedToAsk(apps, siblings);
  const connections = await apps.connections.list();
  const later = siblings
    .filter(
      (app) =>
        hasOwnAccount(app.manifest) &&
        accountLabel(app, connections[app.slug]) === undefined &&
        !askable.includes(app.slug),
    )
    .map((app) => app.slug);
  const named = ([only, ...more]: string[]) =>
    only !== undefined && more.length === 0
      ? `\`${APP_COMMAND.name} account ${only} '<account>'\``
      : `\`${APP_COMMAND.name} account <slug> '<account>'\` for each`;
  const noAccount = (slugs: string[]) =>
    `${slugs.join(", ")} ${slugs.length === 1 ? "names" : "name"} no account yet`;
  return [
    askable.length === 0
      ? ""
      : ` ${noAccount(askable)}: ${before}, ${askUnnamedService(askable.length)}: ${named(askable)}.`,
    later.length === 0
      ? ""
      : ` ${noAccount(later)}: name ${later.length === 1 ? "it" : "each"} too with ${named(later)} once you can tell which account it is.`,
  ].join("");
}

/**
 * How an app is signed in to where it connects: a key, a sign-in, nothing,
 * or the user's session on the site. A key placed another way (a header in
 * place of a bearer token) is the same key, so the stored one is tried again
 * rather than asked for.
 */
function signInKind(manifest: AppManifest): string {
  if (manifest.type === "web" || manifest.type === "cli") {
    return manifest.type;
  }
  return manifest.auth.kind === "oauth" || manifest.auth.kind === "none"
    ? manifest.auth.kind
    : "key";
}

/**
 * Where an app connects, as far as what the user gave it is concerned: for a
 * key, the origin it was saved for, so a new base path on the same server
 * keeps it; for a sign-in, the server's whole address or the package that
 * runs one here.
 */
function endpointOf(manifest: AppManifest): string {
  if (signInKind(manifest) === "key") {
    return credentialOrigin(manifest);
  }
  return manifest.type === "mcp-local"
    ? `${manifest.runtime}:${manifest.package}`
    : manifest.type === "cli"
      ? manifest.command
      : manifest.url;
}

/**
 * Clears an app's key, sign-in and connection when its new setup connects
 * somewhere else or signs in another way, since what the user gave was given
 * for the old one; answers the sentence that says so, or nothing where
 * nothing was held or the app still connects as it did.
 */
async function signOutWhereReachChanged(
  apps: WorkspaceAppsConfig,
  slug: AppSlug,
  before: AppManifest,
  after: AppManifest,
): Promise<string> {
  if (
    endpointOf(before) === endpointOf(after) &&
    signInKind(before) === signInKind(after)
  ) {
    return "";
  }

  const [keys, connection, tokens] = await Promise.all([
    apps.getCredentials(slug),
    apps.connections.get(slug),
    apps.oauth?.store.getTokens(slug),
  ]);
  if (keys.length === 0 && connection === undefined && tokens === undefined) {
    return "";
  }
  await disconnectApp(apps, slug);
  return ` It connects ${endpointOf(after) === endpointOf(before) ? "another way" : "somewhere else"} now, so the key or sign-in it had is cleared and the user signs in again: ask with ${TOOL_NAMES.connectApp}.`;
}

/**
 * Refuses putting an app's own setup on what a further way of it has
 * connected on: the app's name would mean both, and the way's key would go.
 */
async function refuseOverConnectedWay(app: AppInfo, manifest: AppManifest) {
  const own = ownWayId(manifest);
  if (own === undefined || splitWay(app.slug).way !== undefined) {
    return;
  }
  const name = waySlug(app.slug, own);
  const taken = (await withWays([app])).find(({ slug }) => slug === name);
  if (taken !== undefined && taken.neverConnected !== true) {
    throw new Error(
      reachedAlready(taken.slug, credentialOrigin(taken.manifest)),
    );
  }
}

async function runSetup(
  apps: WorkspaceAppsConfig,
  slug: string,
  text: string | undefined,
  role: Role,
) {
  const app = await requireApp(slug);
  const written = text?.trim();
  if (!written) {
    return ok(
      stringifyYaml((await readAppSetup(app.slug)) ?? {}, { lineWidth: 0 }),
    );
  }
  if (role !== "chat") {
    throw new CapabilityFailure(APP_SETUP_IS_THE_CHATS, "refused");
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(written);
  } catch (error) {
    throw new Error(
      `setup: not written, it is not YAML: ${String(error).split("\n")[0] ?? ""}`,
    );
  }
  if (!isRecord(parsed)) {
    throw new Error(
      `setup: not written, it is not a set of fields. \`${APP_COMMAND.name} setup ${app.slug}\` prints the one it has.`,
    );
  }
  const secrets = [...new Set(findSecrets(written).map(({ label }) => label))];
  if (secrets.length > 0) {
    throw new Error(
      `setup: not written, it has a secret in it (${secrets.join(", ")}). A key is never part of an app's setup: ${TOOL_NAMES.connectApp} asks the user for it, and it is added to each request.`,
    );
  }
  // Read as the store would, so nothing is cleared for a setup that is then
  // refused.
  const read = appFileOf({ ...parsed, id: app.slug }, { what: "The setup" });
  if (read.kind !== "app") {
    throw new Error(
      `setup: not written. ${read.kind === "invalid" ? read.message : "It names no app."}\nExpected shape:\n${APP_MANIFEST_EXAMPLE}`,
    );
  }
  await refuseOverConnectedWay(app, read.app.manifest);
  await writeAppSetup(app.slug, parsed);
  const signedOut = await signOutWhereReachChanged(
    apps,
    app.slug,
    app.manifest,
    read.app.manifest,
  );
  touchedApp(app);
  appListChanged();
  const retest =
    manifestHash(read.app.manifest) === app.manifestHash
      ? ""
      : ` ${signedOut ? "Once the user is signed in, it" : "It"} has to pass \`${APP_COMMAND.name} test ${app.slug}\` again before it connects.`;
  return ok(`Wrote ${app.slug}'s setup.${signedOut}${retest}\n`);
}

/**
 * The directory's entry an app being written is for: the one `--service`
 * names, else the one its slug names, with a second account's `-2` left off
 * when that entry has the endpoint, else the one entry with the endpoint, or
 * the site a web app is on. An endpoint several entries share (Microsoft
 * Graph is Outlook, OneDrive and Teams) never picks one of them, since each
 * signs in for its own scopes: the agent is asked to name the service.
 */
function newAppEntry({
  endpoint,
  service,
  slug,
  web,
}: {
  endpoint: string | undefined;
  service: string | undefined;
  slug: string;
  web: string | undefined;
}): AppCatalogEntry | undefined {
  const catalog = getAppCatalog();
  if (service !== undefined) {
    const named = catalog.find((candidate) => candidate.slug === service);
    if (named === undefined) {
      throw new Error(
        `--service takes a directory slug, and "${service}" is not one. \`${APP_COMMAND.name} catalog <words>\` finds it.`,
      );
    }
    return named;
  }
  const bySlug = catalog.find((candidate) => candidate.slug === slug);
  if (bySlug) {
    return bySlug;
  }
  const normalized = endpoint?.replace(/\/+$/, "");
  const reaches = (candidate: AppCatalogEntry) =>
    candidate.interfaces.some(
      (surface) => surface.endpoint?.replace(/\/+$/, "") === normalized,
    );
  const base = slug.replace(/-\d+$/, "");
  const byBase =
    base === slug || normalized === undefined
      ? undefined
      : catalog.find(
          (candidate) => candidate.slug === base && reaches(candidate),
        );
  if (byBase) {
    return byBase;
  }
  if (normalized !== undefined) {
    const sharing = catalog.filter(reaches);
    if (sharing.length > 1) {
      throw new Error(
        `${normalized} serves several of the directory's services (${sharing.map((candidate) => candidate.slug).join(", ")}), and the slug "${slug}" names none of them. Pass --service with the one this app is for.`,
      );
    }
    if (sharing[0]) {
      return sharing[0];
    }
  }
  return web === undefined ? undefined : catalogEntryAt(web);
}

async function runNew(
  apps: WorkspaceAppsConfig,
  personData: Pick<PersonData, "browserHasSiteData">,
  input: z.output<typeof NewInput>,
) {
  const { force } = input;
  const slugResult = AppSlugSchema.safeParse(input.app);
  if (!slugResult.success) {
    throw new Error(
      `new takes a slug first: lowercase letters, digits, and hyphens, like "notion".`,
    );
  }
  const slug = slugResult.data;
  const existing = await loadApp(slug);
  // `linear.api` is another way into the app `linear`, which gives it its
  // name and its service.
  const { app: base, way } = splitWay(slug);
  const loadedBase = way === undefined ? undefined : await loadApp(base);
  if (loadedBase?.isErr()) {
    throw new Error(
      noAppBeside(
        slug,
        getAppCatalog().some((candidate) => candidate.slug === base),
      ),
    );
  }
  const partOf = loadedBase?.isOk() ? loadedBase.value : undefined;
  // An app written over keeps its name unless another is given.
  const givenName =
    partOf?.name ??
    (input.name?.trim() ||
      (existing.isOk() && force ? existing.value.name : undefined));
  if (!givenName) {
    throw new Error("new needs --name '<Name>', the service's own name.");
  }
  const { api, local, mcp, web } = input;
  const command = input.command?.trim();
  // The service it reaches, by slug, endpoint, or the site a web app is on,
  // and the apps already here for it: a second account of a service is
  // another app of that service.
  const entry =
    partOf === undefined
      ? newAppEntry({
          endpoint: mcp ?? api,
          service: input.service?.trim(),
          slug,
          web,
        })
      : catalogEntryForApp(base, partOf.manifest);
  const siblings =
    entry === undefined || partOf !== undefined
      ? []
      : await otherAppsOfService(slug, entry.slug);
  if (
    [mcp, api, local, web, command].filter(Boolean).length === 0 &&
    input.mac_app !== undefined
  ) {
    throw new Error(
      `--mac-app goes with --local: \`${APP_COMMAND.name} catalog <name>\` has the set-up line for a Mac app ${APP_NAME} reaches itself.`,
    );
  }
  if ([mcp, api, local, web, command].filter(Boolean).length !== 1) {
    throw new Error(
      "new takes exactly one of --mcp <url>, --api <base-url>, --local <package>, --web <url>, or --command <program>.",
    );
  }
  if (command && input.auth.length > 0) {
    throw new Error(
      "a command takes no --auth: it signs in its own way, on this computer.",
    );
  }
  if (command && input.arg.length > 0) {
    throw new Error(
      `--arg goes with --local: a --command is run in bash, with its words typed there, and ${APP_NAME} starts no MCP server from one. \`${APP_COMMAND.name} catalog ${entry?.slug ?? "<name>"}\` has the set-up line for a service.`,
    );
  }
  // A web app the directory knows starts its sign-in where the directory
  // says, so the card opens the sign-in and not a signed-out home page.
  const fromDirectory =
    entry === undefined
      ? undefined
      : serviceManifestFields(entry, {
          anotherAccount: siblings.length > 0,
          web: web !== undefined,
        });
  const signIn = input.sign_in?.trim() ?? fromDirectory?.signIn;
  if (signIn && !web) {
    throw new Error(
      "--sign-in goes with --web: only a web app signs in on a page of its own.",
    );
  }
  if (web && input.auth.length > 0) {
    throw new Error(
      "a web app takes no --auth: the user signs in on the site itself.",
    );
  }
  // A server the directory does not list is asked how it signs in once, here,
  // and one that answers without any sign-in is set up with none when no
  // --auth was given, since a sign-in card for it can only fail.
  const signInSupport =
    mcp !== undefined && !mcpEndpointListed(mcp)
      ? await mcpSignInSupport(mcp)
      : undefined;
  const auth =
    web || command
      ? undefined
      : mcp !== undefined && input.auth.length === 0 && signInSupport === "open"
        ? { kind: "none" as const }
        : parseAuths(input.auth, local ? "mcp-local" : mcp ? "mcp" : "api");
  const givenHeaders = Object.fromEntries(
    input.header.map((header) => {
      const [key, ...valueParts] = header.split(":");
      const value = valueParts.join(":").trim();
      if (!key?.trim() || !value) {
        throw new Error(`--header takes '<Name>: <value>' (got "${header}").`);
      }
      return [key.trim(), value];
    }),
  );
  // The directory's own check for the service, and what every request of it
  // sends, where the app is at an address the directory has for it.
  const listedApi =
    api !== undefined && entry ? catalogApiAt(entry, api) : undefined;
  const surfaceTest =
    api !== undefined &&
    entry?.interfaces.some(
      (surface) =>
        surface.endpoint?.replace(/\/+$/, "") === api.replace(/\/+$/, ""),
    )
      ? entry.apiGuide?.test
      : undefined;
  const testPath = input.test ?? surfaceTest;
  const test =
    input.test === undefined && listedApi
      ? apiTest(listedApi)
      : testPath === undefined
        ? undefined
        : { path: testPath };
  const headers = { ...listedApi?.headers, ...givenHeaders };
  const serverArgs = input.arg;
  const runtime = input.runtime?.trim() ?? "node";
  if (
    local &&
    runtime !== "node" &&
    runtime !== "python" &&
    runtime !== "bundle" &&
    runtime !== "bundled" &&
    runtime !== "app"
  ) {
    throw new Error(
      `--runtime takes node (an npm package), python (a PyPI one), bundled (a Mac app's server ${APP_NAME} ships), app (a server an installed app ships inside itself) or bundle (an .mcpb download from an installed app's developer), and defaults to node (got "${runtime}").`,
    );
  }
  if (local && runtime === "app") {
    const inApp = input.mac_app?.trim();
    if (!inApp || appProgramLaunch(inApp, local) === undefined) {
      throw new Error(
        `--runtime app starts only a server the directory lists inside an installed app, by the set-up line \`${APP_COMMAND.name} catalog\` gives for it (got "${local}"${inApp ? ` in ${inApp}` : " with no --mac-app"}).`,
      );
    }
  }
  if (local && runtime === "bundle") {
    await checkBundle(local, input.mac_app?.trim(), serverArgs);
  }
  const bundled =
    local && runtime === "bundled" ? macAppNamed(local) : undefined;
  if (bundled && bundledMacAppHere(bundled.bundleId) === undefined) {
    throw new Error(
      `${APP_NAME} has no way into ${bundled.name} on this computer, and there is no other way in.`,
    );
  }
  const macApp = input.mac_app?.trim() ?? bundled?.bundleId;
  if (macApp && web) {
    throw new Error(
      "--mac-app goes with --local, --command, or an --api or --mcp address on localhost: only one on this machine is a Mac app's.",
    );
  }
  const service = fromDirectory ? { service: fromDirectory.service } : {};
  const commandApp = macApp ?? entry?.macBundleIds?.[0];
  const candidate: unknown = command
    ? {
        command,
        ...(commandApp ? { macApp: commandApp } : {}),
        ...service,
        type: "cli",
      }
    : web
      ? {
          ...service,
          ...(signIn ? { signIn } : {}),
          type: "web",
          url: web,
          ...(entry && catalogSignInKind(catalogWayIn(entry)) === "sign-in"
            ? { webChosen: true }
            : {}),
        }
      : local
        ? {
            ...(serverArgs.length > 0 ? { args: serverArgs } : {}),
            auth,
            ...(macApp ? { macApp } : {}),
            package: local,
            runtime,
            ...service,
            type: "mcp-local",
          }
        : mcp
          ? {
              auth,
              ...(macApp ? { macApp } : {}),
              ...service,
              type: "mcp",
              url: mcp,
            }
          : {
              auth,
              ...(Object.keys(headers).length > 0 ? { headers } : {}),
              ...(macApp ? { macApp } : {}),
              ...service,
              test,
              type: "api",
              url: api,
            };
  if (api && !test) {
    throw new Error(
      "an API app needs --test <path>: a cheap GET, relative to the base URL, that proves the key (a /me or /users/me is usual).",
    );
  }
  const parsed = AppManifestSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new Error(
      `the manifest would be invalid: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`,
    );
  }
  const manifest: AppManifest = parsed.data;
  if (partOf !== undefined && way !== undefined) {
    const own = ownWayId(manifest);
    if (own === undefined || isReservedWayId(way)) {
      throw new Error(
        `an app's site and its command are not set up under its name with a dot: ${base}.api is for its API (--api) and ${base}.tools for a server's tools (--mcp or --local). For its site, ${TOOL_NAMES.connectApp} with "${base}.site".`,
      );
    }
    if (!wayTakes(way, manifest)) {
      throw new Error(
        `"${slug}" names the app's ${way}, and this line sets up its ${own}: name it ${base}.${own}.`,
      );
    }
    if (ownWayId(partOf.manifest) === way) {
      throw new Error(
        `"${base}" is reached by its ${way} already. Change that with \`${APP_COMMAND.name} setup ${base}\`.`,
      );
    }
    const taken = sameAddress(await withWays([partOf]), slug, manifest);
    if (taken !== undefined) {
      throw new Error(
        reachedAlready(taken.slug, credentialOrigin(taken.manifest)),
      );
    }
  }
  if (existing.isOk() && !force) {
    throw new Error(
      `"${slug}" is already set up, as ${existing.value.name}. Change its setup with \`${APP_COMMAND.name} setup ${slug}\`, or pass --force to replace it.`,
    );
  }
  if (existing.isOk()) {
    await refuseOverConnectedWay(existing.value, manifest);
  }
  // Accounts of one service share its name and are told apart by whose they
  // are. An app with no account of its own, such as a server on this
  // computer, has only its name to tell it from them.
  const isAnotherAccount = siblings.length > 0 && hasOwnAccount(manifest);
  const name = isAnotherAccount && entry ? entry.name : givenName;
  await refuseWhatCannotConnect(AppSlugSchema.parse(base), name, manifest, {
    partOf,
    signInSupport,
  });
  // A way has its app's guide.
  const guide = way === undefined ? guideSkeleton(manifest, entry, slug) : "";
  // A guide written for another way in describes tools this one does not have.
  const reachChanged =
    existing.isOk() && existing.value.manifest.type !== manifest.type;
  const named = await writeApp({
    guide,
    manifest,
    name,
    replacesGuide: reachChanged,
    slug,
  });
  const signedOut = existing.isOk()
    ? await signOutWhereReachChanged(
        apps,
        slug,
        existing.value.manifest,
        manifest,
      )
    : "";
  recordSetupTouch({
    existedBefore: existing.isOk(),
    kind: "app",
    name: named,
    slug,
  });
  const prompts = guidePlaceholdersLeft(manifest, guide);
  // A key already in the store outlives the manifest that asked for it, so
  // rewriting one to try another auth placement costs the user nothing: the
  // test reuses what they already pasted. Asking again for a key we hold is
  // how one wrong placement turns into four trips to the card. The key is
  // bound to the origin it was saved for, so only a manifest that still sends
  // requests there reuses it; one pointed elsewhere asks the user again.
  const stored =
    appKeySlots(manifest).length === 0
      ? undefined
      : await lookupAppKeys(apps, slug, manifest);
  const onThisSite =
    manifest.type === "web" && !(entry && addsAccountOnWeb(entry))
      ? await webAppsBeside({ entry, siblings, slug, url: manifest.url })
      : [];
  const next =
    manifest.type === "web"
      ? (await webSignInStanding(personData, slug, manifest)) ===
        "nothing-in-browser"
        ? `${noSignInInBrowser(manifest.url)}. The card opens ${manifest.signIn ?? manifest.url} in ${APP_NAME}'s browser, and the app connects when they say they are signed in.`
        : onThisSite.length > 0
          ? `${onThisSite.join(", ")} ${onThisSite.length === 1 ? "is" : "are"} on this site too, and ${APP_NAME}'s browser is signed in to one account of a site at a time, so a page there shows whichever signed in last. Open ${manifest.url} in a tab first. If it shows the account ${slug} is for, call ${TOOL_NAMES.connectApp} with ${slug} under \`signedIn\`. If it shows another, the user signs out of it there and then signs in from ${TOOL_NAMES.connectApp}'s card, and has to do the same to switch back. If it loads signed out, ask with ${TOOL_NAMES.connectApp}.`
          : `Open ${manifest.url} in a tab first: the user may already be signed in there. If it loads signed in, call ${TOOL_NAMES.connectApp} with ${slug} under \`signedIn\`. If it loads signed out, ask the user to sign in with ${TOOL_NAMES.connectApp}: the card opens ${manifest.signIn ?? manifest.url} in ${APP_NAME}'s browser, and the app connects when they say they are signed in.`
      : manifest.type === "cli"
        ? `Ask with ${TOOL_NAMES.connectApp}: it connects the app when \`${manifest.command}\` already answers, and otherwise its card walks the user through what is left.`
        : (wayOfApp(slug, manifest, name)?.before ?? 0) > 0
          ? `Ask with ${TOOL_NAMES.connectApp}: its card walks the user through the steps not yet done on this computer, and the app connects when they are.`
          : manifest.auth.kind === "none"
            ? `Run \`${APP_COMMAND.name} test ${slug}\`.`
            : manifest.auth.kind === "oauth"
              ? `Ask the user to sign in with ${TOOL_NAMES.connectApp}; the app connects on its own when they do.`
              : stored?.kind === "ok"
                ? `${appKeySlots(manifest).length > 1 ? "Keys for this app are" : "A key for this app is"} already stored for ${credentialOrigin(manifest)}: run \`${APP_COMMAND.name} test ${slug}\` to try this setup with what is stored, without asking the user again. Ask for it again with ${TOOL_NAMES.connectApp} only once every placement has been refused.`
                : stored?.kind === "moved"
                  ? credentialMovedMessage({ noun: "key", ...stored })
                  : `Ask the user for the ${appKeySlots(manifest).length > 1 ? `${appKeySlots(manifest).length} keys, on one card,` : "key"} with ${TOOL_NAMES.connectApp}: what they save is tested then, and the note says whether it works.`;
  const iconLine = (await drawnWithInitial(slug, manifest))
    ? ` It has no site or Mac app to take an icon from, so it shows as its initial: ${
        manifest.type === "api" || manifest.type === "mcp"
          ? `when an app on this Mac serves it, add --mac-app <bundle id> to this line with --force; otherwise `
          : ""
      }give it one with \`${APP_COMMAND.name} icon ${slug} <file>\`, the service's own icon or a square SVG of its initial in its colors.`
    : "";
  const recorded = await apps.connections.list();
  const beside = siblings.map((app) => {
    const label = accountLabel(app, recorded[app.slug]);
    return label === undefined ? app.slug : `${app.slug} (${label})`;
  });
  const another = isAnotherAccount
    ? ` It is another ${name} account beside ${beside.join(", ")}, so it keeps the name ${name}${givenName === name ? "" : ` rather than "${givenName}"`}: its account is what tells them apart, named when the user has signed in.`
    : "";
  const unnamed =
    siblings.length > 0
      ? await nameUnnamedToo(apps, siblings, `before ${TOOL_NAMES.connectApp}`)
      : "";
  const barred =
    manifest.type === "api" && entry?.barsUserKeys
      ? ` ${onlyTheirOwnKey(entry.name)}`
      : "";
  if (way !== undefined) {
    return ok(
      `Wrote ${slug}, ${named}'s ${reachWord(manifest)}: its setup, beside the app's one guide.${signedOut}${
        manifest.type === "api" &&
        guideToWrite({ manifest, slug }, null).missing
          ? ` ${writeInGuide(base)}`
          : ""
      }${barred} ${next}\n`,
    );
  }
  return ok(
    `Wrote ${slug} (${named}): its setup, ${existing.isOk() && !reachChanged ? "keeping the guide it had" : "and its guide"}.${signedOut}${another}${unnamed}${!existing.isOk() && prompts.length > 0 ? ` The guide has ${prompts.length} prompts to answer before it connects: read it with \`${APP_COMMAND.name} guide ${slug}\`, then write the whole guide back with \`${APP_COMMAND.name} guide ${slug} <<'EOF'\`, a few lines each from what you know about the service.` : ""}${iconLine}${barred} ${next}\n`,
  );
}

/**
 * The slugs of the other web apps that open the same service's site: those of
 * its directory entry, or, for a site the directory does not list, those at
 * the same host.
 */
async function webAppsBeside({
  entry,
  siblings,
  slug,
  url,
}: {
  entry: AppCatalogEntry | undefined;
  siblings: AppInfo[];
  slug: AppSlug;
  url: string;
}): Promise<AppSlug[]> {
  const host = URL.parse(url)?.host;
  const others = entry === undefined ? (await listApps()).apps : siblings;
  return others.flatMap((app) =>
    app.slug !== slug &&
    app.manifest.type === "web" &&
    (entry !== undefined || URL.parse(app.manifest.url)?.host === host)
      ? [app.slug]
      : [],
  );
}

/**
 * Whether the app has nothing to draw it but its initial: no icon of its
 * own, no Mac app, no directory entry and no site.
 */
async function drawnWithInitial(slug: AppSlug, manifest: AppManifest) {
  return (
    (manifest.type === "web" || manifest.macApp === undefined) &&
    catalogEntryForApp(slug, manifest) === undefined &&
    appSiteFor(slug, manifest) === undefined &&
    (await findAppIcon(slug)) === undefined
  );
}

/**
 * Refuses a set-up that is known not to connect, before any card is shown:
 * a hosted MCP server whose sign-in takes only clients its vendor issued
 * ahead of time (the directory's word for one it lists, the server's own
 * metadata for one it does not), a local server whose package its registry
 * has never heard of, and an app's own server given as a command.
 */
async function refuseWhatCannotConnect(
  slug: AppSlug,
  name: string,
  manifest: AppManifest,
  {
    partOf,
    signInSupport,
  }: {
    /** The app it is a further way into, which has its own site. */
    partOf: AppInfo | undefined;
    signInSupport: Awaited<ReturnType<typeof mcpSignInSupport>> | undefined;
  },
) {
  // A service the directory lists has its hosted servers on record, so a
  // server for it at any other host is one the agent made up. One on this
  // computer is somebody's own, where the app is not the service's by name.
  const service = catalogEntryForApp(slug, manifest);
  if (service && manifest.type === "mcp") {
    const hosts = service.interfaces.flatMap((surface) =>
      (surface.format === "mcp" || isServedByApp(surface)) &&
      surface.endpoint &&
      URL.canParse(surface.endpoint)
        ? [new URL(surface.endpoint).host]
        : [],
    );
    const at = URL.parse(manifest.url);
    if (
      at !== null &&
      !hosts.includes(at.host) &&
      (slug === service.slug || !isLoopbackHost(at.hostname))
    ) {
      throw new Error(
        hosts.length === 0
          ? `the directory lists no hosted MCP server for ${service.name}, so ${manifest.url} is not one. Set it up the way \`${APP_COMMAND.name} catalog ${service.slug}\` says.`
          : `${manifest.url} is not ${service.name}'s MCP server; the directory has ${hosts.join(", ")}. Set it up the way \`${APP_COMMAND.name} catalog ${service.slug}\` says.`,
      );
    }
  }
  if (
    manifest.type === "cli" &&
    service &&
    isAppServerCommand(service, manifest.command)
  ) {
    throw new Error(appServerNotCommand(service, manifest.command));
  }
  if (
    manifest.type === "api" &&
    manifest.auth.kind === "oauth" &&
    catalogApiSignInClient(slug, manifest) === undefined
  ) {
    throw new Error(
      `${APP_NAME} signs in to an API only with a client the directory has for its service, and it has none for ${manifest.url}${manifest.service ? ` as ${manifest.service}` : ""}, so the sign-in card would fail. Set it up the way \`${APP_COMMAND.name} catalog\` says for the service.`,
    );
  }
  if (manifest.type === "mcp" && manifest.auth.kind === "oauth") {
    const entry = findCatalogEntry(slug, manifest.url);
    const site = entry ? (entry.home ?? `https://${entry.domain}`) : undefined;
    const besideApp = partOf && (await siteSetup(partOf));
    const instead = partOf
      ? besideApp
        ? `For this, ${siteInstead(partOf.slug, besideApp.url)}.`
        : ""
      : `Set it up on the web instead: \`${APP_COMMAND.name} new ${slug} --name '${name}' --web ${site ?? "<the service's site>"}\`${entry ? `, or the way \`${APP_COMMAND.name} catalog ${entry.slug}\` says` : ""}.`;
    if (
      catalogEndpointNeedsClient(manifest.url) ||
      (!mcpEndpointListed(manifest.url) &&
        (signInSupport ?? (await mcpSignInSupport(manifest.url))) ===
          "needs-client")
    ) {
      throw new Error(
        `${manifest.url} signs in only with a client registered with its vendor ahead of time, which ${APP_NAME} does not have yet, so the sign-in card would fail. ${instead}`,
      );
    }
  }
  if (
    manifest.type === "mcp-local" &&
    manifest.runtime !== "bundled" &&
    manifest.runtime !== "bundle" &&
    manifest.runtime !== "app" &&
    (await packageExists(manifest.package, manifest.runtime)) === "missing"
  ) {
    throw new Error(
      `${manifest.package} is not on ${manifest.runtime === "node" ? "npm" : "PyPI"}: there is no such package to install. Use the set-up line \`${APP_COMMAND.name} catalog\` gives for the service, and never a package name you have not seen in it or in the service's own docs.`,
    );
  }
}

function mcpEndpointListed(url: string) {
  const wanted = url.replace(/\/+$/, "");
  return getAppCatalog().some((candidate) =>
    candidate.interfaces.some(
      (surface) => surface.endpoint?.replace(/\/+$/, "") === wanted,
    ),
  );
}

async function runTest(
  apps: WorkspaceAppsConfig,
  personData: Pick<PersonData, "browserHasSiteData">,
  slug: string,
  signal: AbortSignal | undefined,
) {
  const app = await requireApp(slug);
  const report = await runAppTest({
    apps,
    personData,
    signal: withTimeout(signal, TEST_TIMEOUT_MS),
    slug: app.slug,
  });
  return { passed: report.passed, report: formatAppTestReport(report) };
}

/** What opens the line of a category's websites in a listing nobody narrowed. */
export const WEBSITES_LABEL = "websites:";

/** What opens the line of a category's services past the ones described. */
export const ALSO_LABEL = "also:";

/**
 * One entry on one line, for a listing too long to render in full. The way in
 * is on it because it is what decides whether a service is worth reaching for
 * at all.
 */
function summarizeCatalogEntry(entry: AppCatalogEntry): string {
  const way = catalogWayIn(entry);
  const label =
    way.kind === "mcp"
      ? way.auth === "none"
        ? "mcp:open"
        : way.auth
          ? "mcp:key"
          : "mcp"
      : way.kind === "local"
        ? "mcp:local"
        : way.kind === "app-program" || way.kind === "app-bundle"
          ? "mcp:app"
          : way.kind === "api"
            ? way.auth === "oauth"
              ? "api"
              : "api:key"
            : way.kind === "mac-app"
              ? "mac-app"
              : way.kind === "extension"
                ? "extension"
                : way.kind === "cli"
                  ? "cli"
                  : "web";
  return `  ${entry.slug} ${label} ${entry.tagline}`;
}

export const appsCatalog = defineCapability({
  input: z.object({
    query: z.string().default(""),
  }),
  name: "apps.catalog",
  output: Said,
  run: ({ query }, ctx) => runCatalog(query, ctx),
  summary:
    "The directory: services it knows, each with its endpoints (an MCP server to prefer, an API base) and how each is reached (a sign-in, a key).",
  surfaces: {
    cli: {
      help: "Words filter by name, domain, or category, the services they name first; a\ncategory's id or name lists that category whole. With no words, every category,\none line a service and its most used websites by id; add a word for the detail.",
      positional: ["query"],
      rest: true,
      words: ["app", "catalog"],
    },
  },
  text: (said) => said,
});

const NewInput = z.object({
  app: z.string({
    error: `new takes a slug first: lowercase letters, digits, and hyphens, like "notion".`,
  }),
  name: z.string().optional().meta({
    description: "The service's own name, which names the app's folder.",
  }),
  mcp: z
    .string()
    .optional()
    .meta({ description: "A hosted MCP server's URL." }),
  api: z.string().optional().meta({ description: "An API's base URL." }),
  local: z.string().optional().meta({
    description: "An MCP server's package, run on this machine.",
  }),
  web: z
    .string()
    .optional()
    .meta({
      description: `A site worked in ${APP_NAME}'s browser.`,
    }),
  command: z.string().optional().meta({
    description: "A program on this computer the app is worked through.",
  }),
  sign_in: z.string().optional().meta({
    description: "With --web, where its sign-in starts, when not at the url.",
  }),
  auth: z.array(z.string()).default([]).meta({
    description:
      "oauth, bearer, basic, basic:<user>, header:<Name>, query:<param>, env:<VAR> or none. Once per key for a service that takes several, each '<Label>=<placement>'.",
  }),
  header: z.array(z.string()).default([]).meta({
    description: "'<Name>: <value>', a header every request sends.",
  }),
  arg: z.array(z.string()).default([]).meta({
    description: "A word passed to a local server.",
  }),
  runtime: z.string().optional().meta({
    description:
      "node (an npm package, the default), python (a PyPI one) or bundled (a Mac app's server the app ships).",
  }),
  mac_app: z.string().optional().meta({
    description:
      "With --local or --command, the bundle identifier of the Mac app it drives; with an --api or --mcp address on localhost, of the Mac app serving it.",
  }),
  test: z.string().optional().meta({
    description: "An API app's cheap GET that proves the key.",
  }),
  service: z.string().optional().meta({
    description:
      "The directory's slug for the service, when the app's leaves it open.",
  }),
  force: z.boolean().default(false).meta({
    description: "Write over an app that is already there.",
  }),
});

export const appsNew = defineCapability({
  input: NewInput,
  name: "apps.new",
  output: Said,
  run: (input, { services }) =>
    runNew(services.apps, services.personData, input),
  summary:
    "Set an app up, from the directory's entry for the service when it has one: its setup, and a guide for what it is for.",
  surfaces: {
    cli: {
      help: `<app> is its id, which every ${APP_COMMAND.name} subcommand names the
app by and its sign-in is kept under; --name is what the user sees. It takes exactly one of --mcp, --api, --local, --web or --command. An
MCP app's guide is done as written; an API app's may leave prompts to
answer with \`${APP_COMMAND.name} guide\`. An MCP app defaults to oauth (a one-click sign-in, no key);
an API app to bearer, and needs --test, a cheap GET that proves the key
(the directory's own, for a service it has, when left out).
A key the service documents as HTTP Basic credentials takes basic (the key
alone) or basic:<user> (the key as the password behind a fixed username);
the base64 happens here, so the user pastes the key exactly as the service
gave it to them and is never asked to encode or prefix anything.
A service that wants several keys with every request takes --auth once for
each, labeled with the service's own name for that key, which is what the
user reads beside its field, and a --test that needs all of them:
--auth 'API key=header:DD-API-KEY'
--auth 'Application key=header:DD-APPLICATION-KEY'. One card asks for them all.
--local names an MCP server that runs on this machine, installed from npm
(--runtime node, the default) or PyPI (--runtime python), or one of the
Mac's own apps' servers ${APP_NAME} ships (--runtime bundled, the line
\`${APP_COMMAND.name} catalog\` gives for one), or an .mcpb file an installed Mac
app's developer publishes (--runtime bundle, its https address, with
--mac-app: ${APP_NAME} downloads it itself and runs it only when that app's
developer signed it, so never download or unpack one yourself): it defaults to
no key, takes env:<VAR> when the server reads one from its environment,
and the user has to allow it to run before it does. When it drives an
app on this Mac, --mac-app takes that app's bundle identifier
(\`plutil -extract CFBundleIdentifier raw /Applications/Drafts.app/Contents/Info.plist\`
prints it), and the app is drawn
with that app's icon, as is an --api or --mcp app on localhost given the
--mac-app of the app serving it. --service names the directory's entry the app is
for, when its slug and address leave that open (one API serving several
services). --web names a service worked on its own site in
${APP_NAME}'s browser, for one with no sign-in the card can open: the
user signs in there (at --sign-in, when the login page is not the
url), and a task works the site in a tab. An app already set up whose own
sign-in fails or is refused goes there by ${TOOL_NAMES.connectApp} with
"<app>.site", keeping its name.
--command names a program on this computer that an app the user has
installed is worked through, run in bash once the app is connected; the
directory's entry says what the user does first. Refuses to
overwrite an app that is already there without --force; \`${APP_COMMAND.name} setup\`
changes its setup.`,
      positional: ["app"],
      words: ["app", "new"],
    },
  },
  text: (said) => said,
  where: CHATS,
});

export const appsTest = defineCapability({
  input: z.object({ app: AppField }),
  name: "apps.test",
  output: z.object({ passed: z.boolean(), report: z.string() }),
  render: ({ passed, report }) =>
    passed
      ? { stdout: `${report}\n` }
      : { exitCode: 1, stderr: `${report}\n`, stdout: "" },
  run: ({ app }, { services, signal }) =>
    runTest(services.apps, services.personData, app, signal),
  summary:
    "The red/green loop: manifest, guide, key or sign-in, a scan of the setup and guide for secrets, then the service for real.",
  surfaces: {
    cli: {
      help: "A pass connects the app; a failure says what to fix. A setup changed after a pass has to pass again.",
      positional: ["app"],
      words: ["app", "test"],
    },
  },
  text: ({ report }) => report,
  where: CHATS,
});

export const appsGuide = defineCapability({
  input: z.object({
    app: AppField,
    text: z.string().optional(),
  }),
  name: "apps.guide",
  output: z.object({
    /** What is said beside the guide and is no part of it. */
    beside: z.string().optional(),
    text: z.string(),
  }),
  render: ({ beside, text }) => ({
    ...(beside !== undefined && { stderr: beside }),
    stdout: text,
  }),
  run: ({ app, text }, ctx) => runGuide(ctx.services.apps, app, text, ctx.role),
  summary:
    "The app's guide: what it is for, and what a request or a tool call has to get right.",
  surfaces: {
    cli: {
      help: "With the whole guide on stdin through a quoted heredoc (<<'EOF' ... EOF),\nwrite it instead, leaving the setup alone: how an API app's\nprompts get answered. From a task, stdin is only what to add to the end.",
      positional: ["app"],
      stdin: "text",
      words: ["app", "guide"],
    },
  },
  text: ({ text }) => text,
});

export const appsSetup = defineCapability({
  input: z.object({
    app: AppField,
    text: z.string().optional(),
  }),
  name: "apps.setup",
  output: Said,
  run: ({ app, text }, ctx) => runSetup(ctx.services.apps, app, text, ctx.role),
  summary:
    "The app's setup as YAML: how the service is reached and signed in to, and what it is called there.",
  surfaces: {
    cli: {
      help: "With the whole setup on stdin through a quoted heredoc (<<'EOF' ... EOF),\nwrite it instead, leaving the guide alone: how a broken local server's\npackage, args or runtime get fixed. A setup that connects somewhere else\nor signs in another way clears the key or sign-in the app had.",
      positional: ["app"],
      stdin: "text",
      words: ["app", "setup"],
    },
  },
  text: (said) => said,
});

export const appsIcon = defineCapability({
  input: z.object({
    app: AppField,
    file: z.string({ error: "icon takes the app and a file." }),
  }),
  name: "apps.icon",
  output: Said,
  run: ({ app, file }, ctx) => runIcon(app, file, ctx.readShellFile),
  summary:
    "Draw the app with this icon: a square SVG, or a square PNG of at least 128px, in place of its site's or its Mac app's.",
  surfaces: {
    cli: {
      help: "For a service whose site has no good one, a local app that drives no Mac app,\nor when the user asks. A task can draw one; set it from the chat's folder.\nA picture for one account of a service is not this: `instrument app account\n--help` says how to choose and set it.",
      positional: ["app", "file"],
      words: ["app", "icon"],
    },
  },
  text: (said) => said,
  where: CHATS,
});

export const appsRename = defineCapability({
  input: z.object({
    app: AppField,
    name: z.string({ error: "rename takes the app and its new name." }),
  }),
  name: "apps.rename",
  output: Said,
  run: ({ app, name }) => runRename(app, name),
  summary:
    "Give an app another name, shown wherever it appears. An app from the directory keeps the directory's name.",
  surfaces: {
    cli: {
      help: "",
      positional: ["app", "name"],
      rest: true,
      words: ["app", "rename"],
    },
  },
  text: (said) => said,
  where: CHATS,
});

const AccountInput = z
  .object({
    app: AppField,
    account: z.string().default(""),
    clear: z.boolean().default(false).meta({
      description: "Name no account.",
    }),
    name: z.string().optional().meta({
      description:
        "What the user calls the account ('Work', 'Harbor Desk'), shown in place of the one above; '' for none.",
    }),
    picture: z.string().optional().meta({
      description:
        "Mark it with this picture: a square PNG of at least 32px, or a square SVG, under 256 KB.",
    }),
    emoji: z.string().trim().min(1).max(8).optional().meta({
      description: "Mark it with an emoji.",
    }),
    icon: z.string().optional().meta({
      description:
        "Mark it with one of the app's icons, as `instrument projects icons <words>` finds them.",
    }),
    plain: z.boolean().default(false).meta({
      description: "Take its mark off.",
    }),
  })
  .refine(
    ({ emoji, icon, picture, plain }) =>
      [emoji, icon, picture, plain || undefined].filter(
        (mark) => mark !== undefined,
      ).length <= 1,
    {
      error:
        "one of --picture, --emoji, --icon and --plain: an account has one mark.",
    },
  )
  .refine(
    ({ account, clear, emoji, icon, name, picture, plain }) =>
      (account.trim() === "" && !clear) ||
      ((emoji ?? icon ?? name ?? picture) === undefined && !plain),
    {
      error:
        "name the account it is signed in as, or change how it looks, in a command each.",
    },
  );

export const appsAccount = defineCapability({
  input: AccountInput,
  name: "apps.account",
  output: Said,
  run: (input, ctx) => runAccount(ctx.services.apps, input, ctx),
  summary:
    'Name the account the app is signed in as, the way the user would know it ("name@example.com", "Acme workspace"), so two apps for one service can be told apart; it shows wherever the app does. Also sets the name and the picture, emoji or icon the user tells the account apart by in Instrument.',
  surfaces: {
    cli: {
      help: "Name it when it is plain (the service answered it, the page shows it, or the\nuser said it); don't hunt for it. A web app whose site serves several\naccounts (Gmail) moves to that account's address. The user can rename it.\nWith no name, prints it. --name and the mark are how the user tells the\naccount apart, on the app's icon and beside its name; set them when asked. A\ngood picture is the account's own: its workspace's or company's logo from the\nservice or the company's site, or the person's photo there, never the service's\nlogo, which it sits on. It shows a few pixels wide, so take a symbol over a\nwordmark. An address that ends in a size (=s32, _normal) usually has a larger\none, fetched from the signed-in page where it needs the sign-in. The letter a\nservice shows for an account with no photo is not a picture. Crop it square\nand look at it before you set it. With none to be had, offer an icon or an\nemoji. Marking one account of a service, see to its others too, or say which\nhave none.",
      positional: ["app", "account"],
      rest: true,
      words: ["app", "account"],
    },
  },
  text: (said) => said,
});

export const appsSite = defineCapability({
  input: z.object({
    app: AppField,
    state: z.enum(["signed-in", "signed-out"]),
  }),
  name: "apps.site",
  output: Said,
  run: ({ app: slug, state }, { services }) =>
    runSite(services.apps, slug, state),
  summary:
    "Record whether the app's site loaded signed in or signed out in the browser, which the app's page shows.",
  surfaces: {
    cli: {
      help: "Only for what you saw on the site's own page in a tab, after opening it.",
      positional: ["app", "state"],
      words: ["app", "site"],
    },
  },
  text: (said) => said,
});

export const appsDisconnect = defineCapability({
  input: z.object({ app: AppField }),
  name: "apps.disconnect",
  output: Said,
  run: ({ app }, { services }) => runDisconnect(services.apps, app),
  summary: "Take the app's key or sign-in away. The app stays set up.",
  surfaces: {
    cli: { help: "", positional: ["app"], words: ["app", "disconnect"] },
  },
  text: (said) => said,
  where: CHATS,
});
