import { type WorkspaceAppsConfig } from "../../types";
import { TOOL_NAMES } from "../../tools/name";
import { APP_NAME } from "@instrument-org/shared";
import { get } from "radashi";

import {
  APP_COMMAND,
  noSignInInBrowser,
} from "../../model-text/commands/app-command";
import { webSignInStanding } from "./browser-site-data";
import { type AppStep, catalogApiAt, catalogEntryForApp } from "./catalog";
import { macosKeepsAppClosed } from "./mac-app";
import { bundledMacApp } from "./bundled-mac-app";
import {
  type AppConnection,
  type ConnectionPatch,
  recordConnection,
} from "./connection";
import {
  credentialMovedMessage,
  hasNoKeyStored,
  lookupAppKeys,
  redactorFor,
  type TriedKeys,
} from "./credential-origin";
import {
  type ApiAppManifest,
  APP_MANIFEST_EXAMPLE,
  isMcpManifest,
  type WebAppManifest,
} from "./manifest";
import { clientRefused, listMcpTools } from "./mcp/client";
import { withAppMcpClient } from "./mcp/run";
import { mcpAuthProviderForCommand } from "./mcp/tool-auth";
import { bearerKey, type PlacedKey } from "./keys";
import { credentialOrigin } from "./origin-bound";
import { performSignedInRequest } from "./api-oauth";
import { SignInNeededError } from "./sign-in-needed-error";
import { webInsteadUrl } from "./site";
import { guideToWrite } from "./way-reference";
import {
  clientRefusedNext,
  narrowerKey,
  signInAgain,
} from "../../model-text/commands/app-ways-model-text";
import { performAppRequest, redactKeys } from "./request";
import { scanAppRecord } from "./secret-scan";
import { commandCannotConnect } from "../../model-text/commands/command-sign-in-model-text";
import { wayOfApp } from "./app-way";
import { type PersonData } from "../person-data";
import {
  canGiveSignIn,
  type CommandSignIn,
  commandSignInFor,
  commandStanding,
} from "./command-sign-ins";
import { watchSignIn } from "./sign-in-watch";
import { isTakenOnTrust, stepStates, stepsTakenAmong } from "./step-checks";
import { stepProbesHere } from "./step-probes";
import { type AppInfo, loadApp, readAppGuide, readAppSetup } from "./store";

export interface AppTestReport {
  /** Whom the service said the keys are, where the directory says how its answer names them (`accountNamed`). */
  account?: string;
  checks: AppTestCheck[];
  /** Whether it failed because the service refused the keys. */
  keyRefused?: boolean;
  passed: boolean;
  slug: string;
  /** How many tools an MCP app's server listed. */
  toolCount?: number;
}

interface AppTestCheck {
  detail: string;
  name: AppTestCheckName;
  status: "fail" | "pass" | "skip";
}

type AppTestCheckName =
  | "canary"
  | "command"
  | "credential"
  | "guide"
  | "macos"
  | "manifest"
  | "secret-scan";

/** The report as lines the agent reads: one per check, the verdict first. */
export function formatAppTestReport(report: AppTestReport): string {
  const lines = report.checks.map(
    (check) =>
      `${check.status === "pass" ? "PASS" : check.status === "fail" ? "FAIL" : "SKIP"} ${check.name}: ${check.detail}`,
  );
  const summary = report.passed
    ? `App "${report.slug}" passed every check and is connected.`
    : `App "${report.slug}" failed. Fix what failed and run \`instrument app test ${report.slug}\` again.`;
  return [summary, "", ...lines].join("\n");
}

/**
 * The red/green loop for an app: validate the manifest, require a guide,
 * confirm a credential is present when the auth mode needs one, scan the
 * setup and guide for leaked secrets, and reach the service for real (an MCP app
 * connects and lists its tools; an API app hits its canary path). A pass
 * records the connection, pinned to this manifest; a failure records why, so
 * the card and the page can say. A result about a key or sign-in the app no
 * longer has is not recorded, and the report says so.
 *
 * The only way an app becomes connected apart from finishing a sign-in (for
 * a web app, the user saying on the card that they are signed in), and it
 * runs outside every mount, so the agent iterates on the app and this
 * decides.
 */
export async function runAppTest({
  apps,
  personData,
  signal,
  slug,
  trying,
}: {
  apps: WorkspaceAppsConfig;
  /**
   * What says whether the browser keeps anything for a web app's site, which
   * decides the report's words alone: a caller whose report nobody reads
   * gives none of it.
   */
  personData: Pick<PersonData, "browserHasSiteData">;
  signal: AbortSignal;
  slug: string;
  /**
   * Keys to test in place of the stored ones. How they do leaves the
   * connection as it stands, since the stored keys are the ones the app still
   * has: a caller that keeps one that passed records it.
   */
  trying?: TriedKeys;
}): Promise<AppTestReport> {
  const checks: AppTestCheck[] = [];
  const report = () => ({
    checks,
    passed: checks.every((check) => check.status !== "fail"),
    slug,
  });
  const skipRemaining = (names: AppTestCheckName[], detail: string) => {
    for (const name of names) {
      checks.push({ detail, name, status: "skip" });
    }
    return report();
  };

  const isStill = watchSignIn(slug);
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    checks.push({
      name: "manifest",
      ...failure(
        `${loaded.error.message}\nExpected manifest shape:\n${APP_MANIFEST_EXAMPLE}`,
      ),
    });
    return skipRemaining(
      ["guide", "credential", "secret-scan", "canary"],
      "Skipped because the manifest is not valid.",
    );
  }
  const app = loaded.value;
  checks.push({
    detail: `The setup parses: a ${app.manifest.type} app named "${app.name}".`,
    name: "manifest",
    status: "pass",
  });

  if (app.manifest.type === "web") {
    return finishWeb(
      await testWebApp({
        apps,
        app: { ...app, manifest: app.manifest },
        checks,
        personData,
      }),
    );
  }
  const signIn = commandSignInFor(app.manifest);
  if (signIn !== undefined) {
    return finishSignIn(signIn);
  }
  const waiting = await stepWaitedOn(app);
  if (waiting !== undefined || app.manifest.type === "cli") {
    checks.push(
      waiting === undefined
        ? {
            detail: "Every step is done.",
            name: "canary",
            status: "pass",
          }
        : {
            name: "canary",
            ...failure(
              `Not done yet: ${waiting.text}\nOnly the user can do this; ask with ${TOOL_NAMES.connectApp}, which shows them the steps.`,
            ),
          },
    );
    return finishSteps(report());
  }

  const guide = await readAppGuide(app.slug);
  // A guide still carrying the skeleton's prompts is worse than none: it
  // passes as "present", and then the first request in a task is answered with
  // the blank form instead of the endpoint it asked about. The prompts left in
  // it are the questions about this service nobody wrote down. Only an API
  // app's guide is handed to a request; an MCP app's tools describe
  // themselves.
  const { missing: noGuide, prompts: unanswered } = guideToWrite(app, guide);
  const write = `Write it with \`${APP_COMMAND.name} guide ${slug} <<'EOF'\`, the whole guide on stdin.`;
  checks.push(
    app.manifest.type === "api"
      ? noGuide
        ? {
            name: "guide",
            ...failure(
              `The guide is missing. An API app needs one before connecting: what the service is for, the endpoints a request needs, and its conventions. ${write}`,
            ),
          }
        : unanswered.length > 0
          ? {
              name: "guide",
              ...failure(
                `The guide still has prompts \`${APP_COMMAND.name} new\` left: ${unanswered.length} unanswered. Answer them from what you know about the service before connecting, since the guide is what the first request in a task is handed instead of its answer. ${write} Still there: ${unanswered.map((prompt) => `"${prompt}"`).join(" ")}`,
              ),
            }
          : {
              detail: "The guide is written.",
              name: "guide",
              status: "pass",
            }
      : {
          detail:
            guide === null
              ? "No guide; an MCP app's tools describe themselves."
              : "The guide is written.",
          name: "guide",
          status: "pass",
        },
  );

  // A key goes only to the origin it was saved for; a manifest pointed
  // elsewhere since gets none, and the user is asked again.
  const lookup = await lookupAppKeys(apps, slug, app.manifest, { trying });
  const keys = lookup.kind === "ok" ? lookup.keys : [];
  let missing: "approval" | "key" | "sign-in" | undefined;
  let keyRefused = false;
  let account: string | undefined;

  // One of the Mac's own apps answers only while macOS lets the app in,
  // which the person can take back in System Settings at any time.
  const macApp = bundledMacApp(app.manifest);
  if (
    macApp !== undefined &&
    (await macosKeepsAppClosed(macApp, { look: true }))
  ) {
    checks.push({
      name: "macos",
      ...failure(
        `macOS is keeping ${APP_NAME} out of ${macApp.macosName ?? macApp.name}.`,
      ),
    });
    return finish(report());
  }
  if (app.manifest.auth.kind === "none") {
    checks.push({
      detail: "No credential required (auth kind is none).",
      name: "credential",
      status: "skip",
    });
  } else if (lookup.kind === "moved" && app.manifest.auth.kind !== "oauth") {
    missing = "key";
    checks.push({
      name: "credential",
      ...failure(credentialMovedMessage({ noun: "key", ...lookup })),
    });
  } else if (app.manifest.type === "mcp-local" && lookup.kind === "missing") {
    missing = "key";
    const { auth } = app.manifest;
    const reads = auth.kind === "env" ? [auth] : auth.keys;
    checks.push({
      name: "credential",
      ...failure(
        `This app ${hasNoKeyStored(lookup.labels)}; its server reads ${reads.map(({ envVar }) => envVar).join(" and ")}. Ask the user for one with ${TOOL_NAMES.connectApp}, then test again.`,
      ),
    });
  } else if (app.manifest.auth.kind === "oauth") {
    // OAuth tokens live in the OAuth store, not the credential store. The
    // connect check cannot stand in for this: a server that answers a
    // stranger's tools/list passes it with no sign-in behind it.
    const tokens = await apps.oauth?.store.getTokens(slug);
    const origin = credentialOrigin(app.manifest);
    if (apps.oauth === undefined) {
      checks.push({
        detail: "OAuth app: no sign-in is possible in this context.",
        name: "credential",
        status: "skip",
      });
    } else if (tokens === undefined) {
      missing = "sign-in";
      checks.push({
        name: "credential",
        ...failure(
          `No sign-in is stored for this app. Ask the user to sign in with ${TOOL_NAMES.connectApp}; the app connects on its own when they do.`,
        ),
      });
    } else if (tokens.origin !== origin) {
      missing = "sign-in";
      checks.push({
        name: "credential",
        ...failure(
          credentialMovedMessage({
            noun: "sign-in",
            savedFor: tokens.origin,
            sendsTo: origin,
          }),
        ),
      });
    } else {
      checks.push({
        detail: "A sign-in is stored for this app.",
        name: "credential",
        status: "pass",
      });
    }
  } else if (lookup.kind === "missing") {
    missing = "key";
    checks.push({
      name: "credential",
      ...failure(
        `This app ${hasNoKeyStored(lookup.labels)}. Ask the user for one with ${TOOL_NAMES.connectApp}, then test again.`,
      ),
    });
  } else {
    checks.push({
      detail:
        keys.length > 1
          ? `${keys.length} keys are stored for this app.`
          : "A key is stored for this app.",
      name: "credential",
      status: "pass",
    });
  }

  // A failure's text reaches the agent, and a local server's stderr or a
  // service's answer can repeat the key it was handed.
  const redact = await redactorFor(apps, slug, app.manifest, keys);

  const findings = scanAppRecord({
    guide: guide ?? "",
    keys: keys.map(({ value }) => value),
    setup: (await readAppSetup(app.slug)) ?? {},
  });
  checks.push(
    findings.length > 0
      ? {
          name: "secret-scan",
          ...failure(
            findings
              .map((finding) => `${finding.file}: ${finding.detail}`)
              .join(" "),
          ),
        }
      : {
          detail: "No secret-shaped strings in the app's setup or guide.",
          name: "secret-scan",
          status: "pass",
        },
  );

  if (checks.some((check) => check.status === "fail")) {
    return finish(
      skipRemaining(["canary"], "Skipped because earlier checks failed."),
    );
  }

  if (isMcpManifest(app.manifest)) {
    const manifest = app.manifest;
    if (
      manifest.type === "mcp" &&
      manifest.auth.kind === "oauth" &&
      mcpAuthProviderForCommand(apps, slug, manifest) === undefined
    ) {
      checks.push({
        name: "canary",
        ...failure("Sign-in is not available in this context."),
      });
      return finish(report());
    }
    const mcpResult = await withAppMcpClient({
      apps,
      keys,
      manifest,
      manifestHash: app.manifestHash,
      run: (client) => listMcpTools(client),
      signal,
      slug,
    });
    if (mcpResult.isErr()) {
      if (mcpResult.error.reason === "unapproved") {
        missing = "approval";
      } else if (
        manifest.type === "mcp" &&
        manifest.auth.kind === "oauth" &&
        mcpResult.error.reason === "unauthorized"
      ) {
        missing = "sign-in";
      } else if (keys.length > 0 && mcpResult.error.reason === "unauthorized") {
        keyRefused = true;
      }
      // A server that refuses the sign-in client itself refuses every new
      // sign-in the same way, so the web is the way on.
      const refusedClient =
        manifest.type === "mcp" &&
        manifest.auth.kind === "oauth" &&
        clientRefused(mcpResult.error.cause);
      // A server that does not start is what a setting still off in its app
      // looks like, so a step only the person's word says is done is asked
      // for again.
      const doubted =
        mcpResult.error.reason === "connect" && !trying
          ? stepsTakenOnTrust(app)
          : [];
      if (doubted.length > 0) {
        checks.push({
          name: "canary",
          ...failure(
            `${redact(mcpResult.error.message)}\nThis may not be done yet: ${doubted.map((step) => step.text).join(" ")}\nOnly the user can do this; ask with ${TOOL_NAMES.connectApp}, which shows them the steps.`,
          ),
        });
        const texts = new Set(doubted.map((step) => step.text));
        return finishSteps(report(), texts);
      }
      checks.push({
        name: "canary",
        ...failure(
          `${redact(mcpResult.error.message)}${
            refusedClient
              ? ` ${clientRefusedNext(slug, webInsteadUrl(slug, manifest))}`
              : ""
          }`,
        ),
      });
      return finish(report());
    }
    checks.push({
      detail:
        manifest.type === "mcp-local"
          ? `Started the server and listed its tools; ${mcpResult.value.length} available.`
          : `Connected to the MCP server; ${mcpResult.value.length} tools available.`,
      name: "canary",
      status: "pass",
    });
    return finish(report(), mcpResult.value.length);
  }

  const manifest = app.manifest;
  const canaryMethod = manifest.test.method ?? "GET";
  const canaryRequest = {
    body: manifest.test.body,
    manifest,
    method: canaryMethod,
    params: {},
    path: manifest.test.path,
    signal,
  };
  const signedIn = manifest.auth.kind === "oauth";
  // A signed-in API's request carries its access token, refreshed when the
  // API refuses it; whatever it sent is kept out of the report.
  let sent: PlacedKey[] = keys;
  let canary: Awaited<ReturnType<typeof performAppRequest>>;
  if (signedIn) {
    try {
      const signed = await performSignedInRequest({
        apps,
        ...canaryRequest,
        slug,
      });
      canary = signed.result;
      sent = [bearerKey(signed.token)];
    } catch (error) {
      if (error instanceof SignInNeededError) {
        missing = "sign-in";
      }
      checks.push({
        name: "canary",
        ...failure(error instanceof Error ? error.message : String(error)),
      });
      return finish(report());
    }
  } else {
    canary = await performAppRequest({ ...canaryRequest, keys });
  }
  if (canary.isErr()) {
    checks.push({ name: "canary", ...failure(redact(canary.error.message)) });
  } else if (canary.value.status >= 200 && canary.value.status < 300) {
    account = accountNamed(slug, manifest, canary.value.bodyText);
    checks.push({
      detail: `${canaryMethod} ${manifest.test.path} returned ${canary.value.status}.`,
      name: "canary",
      status: "pass",
    });
  } else {
    const rejected = canary.value.status === 401 || canary.value.status === 403;
    if (signedIn && canary.value.status === 401) {
      missing = "sign-in";
    }
    keyRefused = keys.length > 0 && rejected;
    checks.push({
      name: "canary",
      ...failure(
        `${canaryMethod} ${manifest.test.path} returned ${canary.value.status}. Response body: ${redactKeys(redact(canary.value.bodyText), sent).slice(0, 400)}\n${
          signedIn && canary.value.status === 401
            ? `The sign-in was refused even after a refresh. ${signInAgain(slug, webInsteadUrl(slug, manifest))}`
            : signedIn && rejected
              ? `The API knows the signed-in account and refuses it this request: the account, or what the sign-in asked for, lacks a permission it needs.`
              : rejected
                ? // A key the service would accept is refused exactly like a wrong
                  // one when it rides in the wrong place, and the placement is the
                  // thing the agent chose and can change. Naming only the key sends
                  // it back to the card for a key that was right all along.
                  keys.length > 1
                  ? `The keys were refused, and the service does not say which. Check each one's placement against the service's documentation first, and change one with \`${APP_COMMAND.name} setup ${slug}\`, keeping its label: \`${APP_COMMAND.name} test ${slug}\` then reuses the stored keys and does not ask the user. Only once the placements are right are the keys in question: ask for them again with ${TOOL_NAMES.connectApp}, whose reason can say what was wrong.`
                  : `The key was refused. That is as often the wrong placement as the wrong key: a service that documents Basic credentials, an \`X-Api-Key\`, or an \`api_key\` query parameter refuses a bearer token just like this. Try the placements the manifest can take (bearer, basic, basic:<user>, header:<Name>, query:<param>) with \`${APP_COMMAND.name} new ${slug} ... --force\`, then \`${APP_COMMAND.name} test ${slug}\`, which reuses the stored key and does not ask the user. Only once every one is refused is the key itself in question: ask for it again with ${TOOL_NAMES.connectApp}, whose reason can say what was wrong.`
                : `Expected a 2xx response; fix the test path or the manifest. Some APIs require static headers on every request (an API-version header, say): set them in the manifest's "headers".`
        }${keyRefused ? ` ${narrowerKey(slug)}` : ""}`,
      ),
    });
  }
  return finish(report());

  // A web app's record is a sign-in seen or said on this computer, which only
  // connect_app and the card write: a pass leaves it as it stands, and a
  // failure says what is missing.
  /**
   * The first step the person has yet to take before the app can connect,
   * on the way it was set up on; undefined once none is left, or for an app
   * with no such steps.
   */
  async function stepWaitedOn(tested: AppInfo): Promise<AppStep | undefined> {
    const way = wayOfApp(tested.slug, tested.manifest, tested.name);
    if (way === undefined || way.before === 0) {
      return undefined;
    }
    const states = await stepStates(way, {
      ...(await stepProbesHere(way)),
      taken: stepsTakenAmong(
        way,
        (await apps.connections.get(tested.slug))?.stepsTaken,
      ),
    });
    return states.find(
      (each) => each.index < way.before && each.state !== "done",
    )?.step;
  }

  /** The steps before the app connects that nothing here can check. */
  function stepsTakenOnTrust(tested: AppInfo): AppStep[] {
    const way = wayOfApp(tested.slug, tested.manifest, tested.name);
    return way?.steps.slice(0, way.before).filter(isTakenOnTrust) ?? [];
  }

  /** Records what the test found, and answers `result`, or that it was dropped. */
  async function recorded(
    result: AppTestReport,
    patch: (current?: AppConnection) => ConnectionPatch,
  ): Promise<AppTestReport> {
    const connection = await recordConnection(apps, slug, (current) =>
      isStill() ? patch(current) : undefined,
    );
    return connection === undefined ? dropped(result) : result;
  }

  /** `result` as a failure, since it is about a key or sign-in the app no longer has. */
  function dropped(result: AppTestReport): AppTestReport {
    return {
      checks: [
        ...result.checks,
        {
          name: "credential",
          ...failure(
            "This app’s key or sign-in changed during the test. Test it again.",
          ),
        },
      ],
      passed: false,
      slug,
    };
  }

  /** A command is connected by its steps alone; any app waits on the ones not done, `doubted` among them. */
  async function finishSteps(
    result: AppTestReport,
    doubted: ReadonlySet<string> = new Set(),
  ) {
    return recorded(result, (current) =>
      result.passed
        ? {
            connectedAt: Date.now(),
            error: undefined,
            manifestHash: app.manifestHash,
            status: "connected",
          }
        : {
            stepsTaken: current?.stepsTaken?.filter(
              (text) => !doubted.has(text),
            ),
            status: "needs-steps",
          },
    );
  }

  /**
   * A command whose sign-in the sandbox hides connects only on the person's
   * word, however ready it is: using that sign-in is what they are asked.
   */
  async function finishSignIn(entry: CommandSignIn): Promise<AppTestReport> {
    const standing = canGiveSignIn(entry)
      ? await commandStanding(entry)
      : { kind: "unsupported" as const };
    const cannot = commandCannotConnect(entry, standing);
    const isApproved =
      (await apps.connections.get(slug))?.approvedManifestHash ===
      app.manifestHash;
    checks.push(
      cannot !== undefined
        ? { name: "command", ...failure(cannot) }
        : isApproved
          ? {
              detail: `\`${entry.command}\` is signed in.`,
              name: "credential",
              status: "pass",
            }
          : {
              name: "credential",
              ...failure(
                `The user has not allowed this yet. Ask with ${TOOL_NAMES.connectApp} for "${slug}".`,
              ),
            },
    );
    const result = report();
    return recorded(result, () => ({
      ...(standing.kind === "signed-in" && { account: standing.account }),
      ...(result.passed
        ? { connectedAt: Date.now(), manifestHash: app.manifestHash }
        : { error: cannot }),
      status: result.passed
        ? "connected"
        : cannot === undefined
          ? "needs-approval"
          : "failed",
    }));
  }

  async function finishWeb(result: AppTestReport) {
    if (result.passed) {
      return result;
    }
    const firstFailure = result.checks.find((check) => check.status === "fail");
    return recorded(result, () => ({
      error: firstFailure?.detail.split("\n")[0]?.slice(0, 300),
      status: firstFailure?.name === "credential" ? "needs-sign-in" : "failed",
    }));
  }

  async function finish(tested: AppTestReport, toolCount?: number) {
    const result = {
      ...tested,
      ...(account !== undefined && { account }),
      ...(keyRefused && { keyRefused }),
      ...(toolCount !== undefined && { toolCount }),
    };
    if (trying) {
      return result.passed && !isStill() ? dropped(result) : result;
    }
    if (result.passed) {
      return recorded(result, (current) => ({
        // A name the person or a chat gave stays.
        ...(current?.account === undefined &&
          account !== undefined && { account }),
        connectedAt: Date.now(),
        error: undefined,
        manifestHash: app.manifestHash,
        status: "connected",
        ...(toolCount === undefined ? {} : { toolCount }),
      }));
    }
    const firstFailure = result.checks.find((check) => check.status === "fail");
    return recorded(result, () => ({
      error: firstFailure?.detail.split("\n")[0]?.slice(0, 300),
      ...(keyRefused && { keyRefused }),
      status:
        missing === "key"
          ? "needs-key"
          : missing === "sign-in"
            ? "needs-sign-in"
            : missing === "approval"
              ? "needs-approval"
              : "failed",
    }));
  }
}

/** The longest account a service's answer is taken to name. */
const ACCOUNT_MAX_LENGTH = 120;

/**
 * Whom an API's answer to its test says the key is for, where the directory
 * has the API and says where that is in the answer (`test.account`). Only for
 * the directory's own test: any other path answers something else.
 */
function accountNamed(
  slug: string,
  manifest: ApiAppManifest,
  body: string,
): string | undefined {
  const entry = catalogEntryForApp(slug, manifest);
  const test = entry && catalogApiAt(entry, manifest.url)?.test;
  if (test?.account === undefined || test.path !== manifest.test.path) {
    return undefined;
  }
  let answer: unknown;
  try {
    answer = JSON.parse(body);
  } catch {
    return undefined;
  }
  const said = get(answer, test.account);
  const name =
    typeof said === "string" ? said.replaceAll(/\s+/g, " ").trim() : "";
  return name !== "" && name.length <= ACCOUNT_MAX_LENGTH ? name : undefined;
}

/**
 * A web app's checks: there is no credential to find and no service to call,
 * so what passes is a sign-in recorded on this computer, by the card or by
 * the agent that saw the site load signed in, on the manifest as it stands.
 * Whether that session still holds shows only when a page loads.
 */
async function testWebApp({
  apps,
  app,
  checks,
  personData,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  app: AppInfo & { manifest: WebAppManifest };
  checks: AppTestCheck[];
  personData: Pick<PersonData, "browserHasSiteData">;
}): Promise<AppTestReport> {
  const { manifest, slug } = app;
  const guide = await readAppGuide(app.slug);
  checks.push({
    detail:
      guide === null
        ? "No guide; a web app is worked on its own pages."
        : "The guide is written.",
    name: "guide",
    status: "pass",
  });
  const connection = await apps.connections.get(slug);
  checks.push(await webCredentialCheck({ app, connection, personData }));
  const findings = scanAppRecord({
    keys: [],
    guide: guide ?? "",
    setup: (await readAppSetup(app.slug)) ?? {},
  });
  checks.push(
    findings.length > 0
      ? {
          name: "secret-scan",
          ...failure(
            findings
              .map((finding) => `${finding.file}: ${finding.detail}`)
              .join(" "),
          ),
        }
      : {
          detail: "No secret-shaped strings in the app's setup or guide.",
          name: "secret-scan",
          status: "pass",
        },
  );
  checks.push({
    detail: `This test cannot check the session itself: whether the user is still signed in shows only when a page of the site loads. Work it in the browser: open ${manifest.url} in a tab, where the sign-in holds, or use a tab already open there. \`${APP_COMMAND.name} call\` and \`${APP_COMMAND.name} request\` do not reach a web app.`,
    name: "canary",
    status: "skip",
  });
  return {
    checks,
    passed: checks.every((check) => check.status !== "fail"),
    slug,
  };
}

/**
 * Where a web app's sign-in stands on this computer. Nothing sees a session
 * in the browser, so one never recorded here is a step for the agent, which
 * looks at the site, rather than a failure: only a sign-in recorded on an
 * earlier setup fails, since it may be for another site.
 */
async function webCredentialCheck({
  app: { manifest, name, slug },
  connection,
  personData,
}: {
  app: AppInfo & { manifest: WebAppManifest };
  connection: AppConnection | undefined;
  personData: Pick<PersonData, "browserHasSiteData">;
}): Promise<AppTestCheck> {
  const standing = await webSignInStanding(
    personData,
    slug,
    manifest,
    connection,
  );
  if (standing === "connected") {
    return {
      detail: connection?.seenSignedIn
        ? `${name} loaded signed in on this computer.`
        : `The user said they are signed in to ${name} in ${APP_NAME}'s browser.`,
      name: "credential",
      status: "pass",
    };
  }
  if (connection?.status === "connected") {
    return {
      name: "credential",
      ...failure(
        `The manifest changed since the sign-in was recorded, so it may be for another site. Open ${manifest.url} in a tab: if it loads signed in, call ${TOOL_NAMES.connectApp} with "${slug}" in \`signedIn\`; otherwise ask with ${TOOL_NAMES.connectApp}.`,
      ),
    };
  }
  if (standing === "nothing-in-browser") {
    return {
      detail: `${noSignInInBrowser(manifest.url)}; the card opens ${manifest.signIn ?? manifest.url} in ${APP_NAME}'s browser.`,
      name: "credential",
      status: "skip",
    };
  }
  return {
    detail: `Not checked on this computer yet. Open ${manifest.url} in a tab and look: if it loads signed in, call ${TOOL_NAMES.connectApp} with "${slug}" in \`signedIn\`, which records that and shows no card; if it loads signed out, ask with ${TOOL_NAMES.connectApp}, whose card opens ${manifest.signIn ?? manifest.url} in ${APP_NAME}'s browser.`,
    name: "credential",
    status: "skip",
  };
}

function failure(detail: string) {
  return { detail, status: "fail" as const };
}
