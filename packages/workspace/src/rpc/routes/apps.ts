import { z } from "zod";

import {
  bundledMacApp,
  macosRefusalError,
} from "../../lib/apps/bundled-mac-app";
import { appChanged } from "../../lib/apps/changed";
import { readConnection, recordHostsAnswered } from "../../lib/apps/connection";
import { askMacosForBundledApp } from "../../lib/apps/mac-app";
import { type AppManifest, AppSlugSchema } from "../../lib/apps/manifest";
import { describeLocalLaunch } from "../../lib/apps/mcp/local-server";
import { setUpFromDirectory } from "../../lib/apps/set-up";
import { settleConnection } from "../../lib/apps/settle-connection";
import {
  addAppToWorkspace,
  type AppInfo,
  dropServiceToSetUp,
  loadApp,
} from "../../lib/apps/store";
import { type AppTestReport, runAppTest } from "../../lib/apps/test-app";
import { waitInChat } from "../../lib/chat/asks";
import { ChatIdSchema } from "../../schemas/chat-id";
import { keyBase } from "../key-base";

const appBase = keyBase.errors({ API_ERROR: {} });

/** An app answered on a card or a page: the chat, for a card, which hears the answer. */
const AnsweredOnCardSchema = z.object({
  /** The chat whose card this was answered on, which hears the answer. */
  chatId: ChatIdSchema.optional(),
  slug: AppSlugSchema,
});

/** `signal`, aborting too once `ms` passes. */
function withDeadline(signal: AbortSignal | undefined, ms: number) {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** The app a call names, or the error a window hears for one that isn't here or can't be read. */
async function appNamed(
  slug: string,
  errors: { NOT_FOUND: (options: { message: string }) => Error },
): Promise<AppInfo> {
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    throw errors.NOT_FOUND({ message: loaded.error.message });
  }
  return loaded.value;
}

/**
 * The user lets a local app's server run on this machine, from the card or
 * its page. The approval is pinned to the manifest they saw, so one that has
 * come to run something else since the words were shown is refused, and the
 * card shows what it runs now. The test that follows installs the package and
 * starts the server for the first time.
 */
const allow = appBase
  .input(
    AnsweredOnCardSchema.extend({
      /** What the card said would run (the list's `runs`), for a server it named. */
      allowedToRun: z.string().optional(),
    }),
  )
  .handler(async ({ errors, input, signal }) => {
    const app = await appNamed(input.slug, errors);
    const { manifest, name } = app;
    if (
      manifest.type === "mcp-local" &&
      manifest.runtime !== "bundled" &&
      input.allowedToRun !== describeLocalLaunch(manifest, name)
    ) {
      await appChanged(input.slug);
      throw errors.API_ERROR({
        message: `${name} now runs ${describeLocalLaunch(manifest, name)}. Check that before you allow it.`,
      });
    }
    if (input.chatId !== undefined) {
      await waitInChat(input.slug, input.chatId);
    }
    return allowApp(input.slug, app, signal);
  });

/**
 * Lets the app's server run and tests it. One of the Mac's own apps asks
 * macOS first, raising its prompt while the person is here pressing
 * Connect, and stays unconnected when macOS keeps the app out.
 */
async function allowApp(
  slug: string,
  { manifest, manifestHash }: { manifest: AppManifest; manifestHash: string },
  signal: AbortSignal | undefined,
): Promise<AppTestReport> {
  const macApp = bundledMacApp(manifest);
  if (
    macApp !== undefined &&
    (await askMacosForBundledApp(manifest)) === "denied"
  ) {
    const detail = macosRefusalError(macApp);
    await settleConnection(slug, { error: detail, status: "failed" });
    return {
      checks: [{ detail, name: "macos", status: "fail" }],
      passed: false,
      slug,
    };
  }
  await settleConnection(slug, {
    approvedManifestHash: manifestHash,
    status: "needs-approval",
  });
  const report = await runAppTest({
    // An install from a registry runs the first time, so this waits on the
    // network rather than on a request to a service that is already up.
    signal: withDeadline(signal, 180_000),
    slug,
  });
  const failure = report.checks.find((check) => check.status === "fail");
  // Allowed, and the server reads a key the user has yet to give: the same
  // card asks for it, so there is nothing to tell the chat yet.
  if (failure?.name === "credential") {
    return report;
  }
  await appChanged(slug, {
    detail: report.passed
      ? manifest.type === "cli"
        ? undefined
        : "its server was installed and started"
      : failure?.detail.split("\n")[0],
    event: report.passed ? "connected" : "failed",
  });
  return report;
}

/**
 * Connect on a service the directory lists, with no conversation: the
 * directory's own way in, written as an app that waits on the user's
 * sign-in, key, or go-ahead, or connected outright when it wants none.
 * `signsIn` when it waits on a sign-in, which the press that set it up
 * starts. Answers `agent` when the directory cannot finish it alone, for the
 * caller to ask the agent instead. `way` names the one of the service's
 * ways to set it up on, where it is not the first: `site`, from a press on
 * the service's own page, sets a service that signs in directly up on its
 * site, and `token`, from "Use a key instead" on the service's page, sets
 * it up on the key the directory lists beside its sign-in. `add`,
 * from Add on that page, puts the app in the workspace's apps at once,
 * waiting on nothing: a chat that uses it looks at the site and asks for a
 * sign-in only if it loads signed out. `allowedToRun`, from Connect on a
 * card that said what the service's server would run on this computer, is
 * the go-ahead to run it: the app connects once whatever else it waits on
 * is done, with no card asking to allow it.
 */
const setUp = appBase
  .input(
    z.object({
      add: z.boolean().optional(),
      /** The page Add was pressed on (`setUpFromDirectory`). */
      address: z.string().optional(),
      /**
       * The person's go-ahead to run the service's server on this computer:
       * what the card they pressed Connect on said would run (the entry's
       * `localServer.runs`).
       */
      allowedToRun: z.string().optional(),
      slug: z.string(),
      way: z.string().optional(),
    }),
  )
  .output(
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("agent") }),
      z.object({
        kind: z.literal("set-up"),
        signsIn: z.boolean(),
        slug: z.string(),
      }),
    ]),
  )
  .handler(async ({ input, signal }) => {
    const result = await setUpFromDirectory({
      address: input.address,
      signal,
      slug: input.slug,
      way: input.way,
    });
    if (result.kind === "agent") {
      return result;
    }
    if (input.add === true) {
      await addAppToWorkspace(result.slug);
      await dropServiceToSetUp(input.slug);
      await appChanged(result.slug);
    }
    const loaded = await loadApp(result.slug);
    const standing = (await readConnection(result.slug))?.status;
    if (loaded.isOk() && standing !== "connected") {
      const { manifest, manifestHash, name } = loaded.value;
      // A server that runs here is allowed by a Connect pressed on a card
      // that said what runs, and only for the setup those words describe:
      // any other press leaves the go-ahead to the app's own card.
      const isAllowedToRun =
        manifest.type === "mcp-local" &&
        manifest.runtime !== "bundled" &&
        input.allowedToRun === describeLocalLaunch(manifest, name);
      if (standing === "needs-steps") {
        // Nothing runs until the steps are done, when the test that follows
        // the last one finds the go-ahead on record.
        if (isAllowedToRun) {
          await settleConnection(result.slug, {
            approvedManifestHash: manifestHash,
            status: "needs-steps",
          });
        }
      } else if (isAllowedToRun || bundledMacApp(manifest) !== undefined) {
        // One of the Mac's own apps has nothing to give but the go-ahead,
        // and pressing Connect is that: macOS is asked and the app connected
        // now. One that waits on steps (a Mac app to install first) is asked
        // for on its card once they are done.
        await allowApp(result.slug, loaded.value, signal);
      }
    }
    const status = (await readConnection(result.slug))?.status;
    return { ...result, signsIn: status === "needs-sign-in" };
  });

/**
 * "Not now" on the card. A row asking for X's Grok plan turns the plan down
 * on the cards waiting on it, and leaves the app's own connection, which
 * is its site's. So does one asking for its saved key to go to further
 * addresses, which stays going where it went.
 */
const dismiss = appBase
  .input(
    z.object({
      /** For a row asking for the app's saved key to go to further addresses. */
      hosts: z.array(z.string()).min(1).optional(),
      /** For a row asking for the Grok plan the app's search runs on. */
      plan: z.literal("grok").optional(),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ input: { hosts, plan, slug } }) => {
    if (plan !== undefined) {
      await appChanged(slug, { event: "declined", plan });
    } else if (hosts !== undefined) {
      await recordHostsAnswered(slug, hosts, "declined");
      await appChanged(slug, { event: "declined", hosts });
    } else {
      await settleConnection(slug, { status: "declined" });
    }
  });

export const apps = {
  allow,
  dismiss,
  setUp,
};
