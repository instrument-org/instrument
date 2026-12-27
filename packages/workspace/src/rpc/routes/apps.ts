import { KEYS_NOT_SAVABLE } from "@instrument-org/shared";
import { eventIterator, ORPCError } from "@orpc/server";
import { z } from "zod";

import { forgetSharedLook } from "../../lib/apps/account-look";
import { recordAction } from "../../lib/actions/log";
import { catalogEntryForApp } from "../../lib/apps/catalog";
import {
  bundledMacApp,
  macosRefusalError,
} from "../../lib/apps/bundled-mac-app";
import { splitWay } from "../../lib/apps/app-ways";
import { appChanged } from "../../lib/apps/changed";
import {
  disconnectApp,
  disconnectWholeApp,
  forgetAccount,
  readConnection,
  recordHostsAnswered,
} from "../../lib/apps/connection";
import {
  allowKeyHosts as sendKeysTo,
  keyAddress,
  otherKeyHosts,
  saveGivenKeys,
  shownAppKeys,
} from "../../lib/apps/credential-origin";
import { appKeySlots, type GivenKey } from "../../lib/apps/keys";
import { credentialOrigin } from "../../lib/apps/origin-bound";
import { unsendableKey } from "../../lib/apps/request";
import { askMacosForBundledApp } from "../../lib/apps/mac-app";
import {
  type AppManifest,
  type AppSlug,
  AppSlugSchema,
} from "../../lib/apps/manifest";
import {
  describeLocalLaunch,
  removeLocalServer,
} from "../../lib/apps/mcp/local-server";
import { setUpFromDirectory } from "../../lib/apps/set-up";
import { settleConnection } from "../../lib/apps/settle-connection";
import {
  addAppToWorkspace,
  type AppInfo,
  dropServiceToSetUp,
  loadApp,
  removeApp,
} from "../../lib/apps/store";
import {
  AppListSchema,
  appStandingsOn,
  AppStandingsSchema,
  readAppList,
} from "../../lib/apps/app-list";
import { type AppTestReport, runAppTest } from "../../lib/apps/test-app";
import { waitInChat } from "../../lib/chat/asks";
import { appListChanges } from "../../lib/host-events";
import { ChatIdSchema } from "../../schemas/chat-id";
import { DeviceIdSchema } from "../../schemas/device-id";
import { type WorkspaceConfig } from "../../types";
import { keyBase } from "../key-base";
import { liveRead } from "../live-read";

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

/**
 * The app a key or a sign-in was given for, refused when the app's manifest no longer sends it where
 * the card said it would. The manifest is the agent's to rewrite, and the
 * place is half of what the user approved. Every list re-reads, so the card
 * shows the new place for the user to confirm.
 */
async function requireShownOrigin({
  errors,
  origin,
  slug,
}: {
  errors: {
    API_ERROR: (options: { message: string }) => Error;
    NOT_FOUND: (options: { message: string }) => Error;
  };
  origin: string;
  slug: string;
}): Promise<AppInfo> {
  const app = await appNamed(slug, errors);
  const current = credentialOrigin(app.manifest);
  if (current !== origin) {
    await appChanged(slug);
    throw errors.API_ERROR({
      message: `The app now points at ${current} instead of ${origin}. Check the new address before going on.`,
    });
  }
  return app;
}

/** A key as the user gives it, under its label where the app takes several. */
const GivenKeySchema = z.object({
  label: z.string().optional(),
  value: z.string().min(1),
});

/** Refuses keys the app does not take, that cannot be sent, or that cannot be kept. */
async function requireKeepable(
  { keyFiles }: WorkspaceConfig,
  manifest: AppManifest,
  given: GivenKey[],
) {
  const slots = appKeySlots(manifest);
  for (const { label, value } of given) {
    const slot = slots.find((entry) => entry.label === label);
    if (slot === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "The app asks for different keys than it did. Check which ones before going on.",
      });
    }
    const unsendable = unsendableKey(slot.placement, value);
    if (unsendable !== undefined) {
      throw new ORPCError("BAD_REQUEST", { message: unsendable });
    }
  }
  if ((await keyFiles?.canSave()) !== true) {
    throw new ORPCError("BAD_REQUEST", { message: KEYS_NOT_SAVABLE });
  }
}

/**
 * Refuses keys whose card or page did not name every address they would go
 * to beside the app's own, and answers those it did, to be kept with them.
 */
async function requireShownHosts({
  errors,
  manifest,
  shown,
  slug,
}: {
  errors: { API_ERROR: (options: { message: string }) => Error };
  manifest: AppManifest;
  shown: string[];
  slug: AppSlug;
}): Promise<string[]> {
  const asked = await otherKeyHosts(slug, manifest);
  if (asked.some((address) => !shown.includes(address))) {
    await appChanged(slug);
    throw errors.API_ERROR({
      message: `The app now sends its key to ${asked.join(" and ")} too. Check the new address before going on.`,
    });
  }
  return asked;
}

/** Whether an app's setup is still the one with this hash. */
async function isSetUpAs(slug: AppSlug, manifestHash: string) {
  const loaded = await loadApp(slug);
  return loaded.isOk() && loaded.value.manifestHash === manifestHash;
}

/**
 * An app's keys, straight into the encrypted store, then the test: the agent
 * wrote the manifest and asked, and a green test is what turns the keys into
 * a connection. The agent hears the outcome, never a key. A key left out
 * stays the one already saved.
 *
 * One given over a key already saved is tested first, and a key the service
 * refuses replaces nothing, so a bad paste leaves the app as it was and only
 * the card or page it was pasted on says so.
 */
const setCredential = appBase
  .input(
    z.object({
      /** The chat whose card this was answered on, which hears the answer. */
      chatId: ChatIdSchema.optional(),
      keys: z.array(GivenKeySchema).min(1),
      /** The service's other addresses the card told the user they would go to. */
      hosts: z.array(z.string()).default([]),
      /** Where the card told the user the keys would go. */
      origin: z.string().min(1),
      slug: AppSlugSchema,
    }),
  )
  .output(
    z.object({
      /**
       * `refused` and `failed` kept the saved key in place of the one given,
       * and `refused-again` is the first of them where the service had
       * refused the saved one too. `saved` keeps the one given, whether or
       * not its test connected the app, which the app's connection says.
       */
      outcome: z.enum(["failed", "refused", "refused-again", "saved"]),
    }),
  )
  .handler(async ({ context, errors, input, signal }) => {
    const { keys, origin, slug } = input;
    // A key is approved for the origin the card showed, and goes nowhere
    // else: a manifest pointed elsewhere later asks again.
    const { manifest, manifestHash } = await requireShownOrigin({
      errors,
      origin,
      slug,
    });
    await requireKeepable(context.workspaceConfig, manifest, keys);
    const hosts = await requireShownHosts({
      errors,
      manifest,
      shown: input.hosts,
      slug,
    });
    // One saved for another address goes nowhere from here, so there is none to keep.
    const shown = await shownAppKeys(slug, manifest);
    const replaces = shown.keys.some(
      (saved) =>
        saved.isSaved && keys.some(({ label }) => label === saved.label),
    );
    const tried = replaces
      ? await runAppTest({
          signal: withDeadline(signal, 60_000),
          slug,
          trying: keys,
        })
      : undefined;
    if (tried !== undefined) {
      const wasRefused = (await readConnection(slug))?.keyRefused === true;
      if (tried.keyRefused) {
        return { outcome: wasRefused ? "refused-again" : "refused" } as const;
      }
      // One that could not be tested replaces only a key known not to work.
      // The test took a moment, and the manifest is the agent's to rewrite.
      if (
        (!tried.passed && !wasRefused) ||
        !(await isSetUpAs(slug, manifestHash))
      ) {
        return { outcome: "failed" } as const;
      }
    }
    if (input.chatId !== undefined) {
      await waitInChat(slug, input.chatId);
    }
    await saveGivenKeys(slug, { hosts, keys, origin });
    await forgetAccount(slug, tried?.account);
    const report = tried?.passed
      ? tried
      : await runAppTest({ signal: withDeadline(signal, 60_000), slug });
    if (report.passed) {
      await appChanged(slug, {
        detail: "the key was tested and works",
        event: "connected",
      });
      return { outcome: "saved" } as const;
    }
    const failure = report.checks.find((check) => check.status === "fail");
    await appChanged(slug, {
      detail: failure?.detail.split("\n")[0],
      event: "failed",
    });
    return { outcome: "saved" } as const;
  });

/**
 * The user lets an app's saved key go to further addresses of its service,
 * from the card that named them. Each is kept beside every key the app sends,
 * for the origin the card showed, so a new key asks again and a setup pointed
 * elsewhere sends to none of them. The key itself is untouched, and nothing
 * is asked of the service.
 */
const allowKeyHosts = appBase
  .input(
    z.object({
      /** The chat whose card this was answered on, which hears the answer. */
      chatId: ChatIdSchema.optional(),
      /** The further addresses the card named. */
      hosts: z.array(z.string()).min(1),
      /** Where the card found the key going already. */
      origin: z.string().min(1),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ errors, input }) => {
    const { chatId, hosts, origin, slug } = input;
    if (hosts.some((host) => keyAddress(host) !== host)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "A key goes only to an https address on another computer.",
      });
    }
    const { manifest, name } = await requireShownOrigin({
      errors,
      origin,
      slug,
    });
    if (chatId !== undefined) {
      await waitInChat(slug, chatId, { hosts });
    }
    if (!(await sendKeysTo(slug, manifest, { hosts, origin }))) {
      await appChanged(slug);
      throw errors.API_ERROR({
        message: `${name} has no saved key to send there.`,
      });
    }
    await recordHostsAnswered(slug, hosts, "allowed");
    await appChanged(slug, { event: "connected", hosts });
  });

/**
 * A new key for a connected app, kept only once it passes the app's test:
 * until then the app goes on using the old one, so a bad paste disconnects
 * nothing. No chat hears of it, since nothing it uses has changed.
 */
const replaceCredential = appBase
  .input(
    z.object({
      key: GivenKeySchema,
      /** The service's other addresses the page told the user it would go to. */
      hosts: z.array(z.string()).default([]),
      /** Where the page told the user the key would go. */
      origin: z.string().min(1),
      slug: AppSlugSchema,
    }),
  )
  .output(
    z.object({
      outcome: z.enum(["failed", "refused", "replaced"]),
    }),
  )
  .handler(async ({ context, errors, input, signal }) => {
    const { key, origin, slug } = input;
    const { manifest, manifestHash } = await requireShownOrigin({
      errors,
      origin,
      slug,
    });
    await requireKeepable(context.workspaceConfig, manifest, [key]);
    const hosts = await requireShownHosts({
      errors,
      manifest,
      shown: input.hosts,
      slug,
    });
    const report = await runAppTest({
      signal: withDeadline(signal, 60_000),
      slug,
      trying: [key],
    });
    if (!report.passed) {
      return { outcome: report.keyRefused ? "refused" : "failed" } as const;
    }
    // The test took a moment, and the manifest is the agent's to rewrite.
    if (!(await isSetUpAs(slug, manifestHash))) {
      return { outcome: "failed" } as const;
    }
    await saveGivenKeys(slug, { hosts, keys: [key], origin });
    await forgetAccount(slug, report.account);
    await appChanged(slug);
    return { outcome: "replaced" } as const;
  });

/**
 * Take the key or sign-in away; the app stays, for connecting again. An
 * app's slug ends every connection it has, and one connection's name
 * (`asana.api`, or `asana.tools` for the app's own) ends that one. The
 * person asked from the app's page, so the action log keeps it, by the
 * app's name.
 */
const disconnect = appBase
  .input(z.object({ slug: AppSlugSchema }))
  .handler(async ({ input: { slug } }) => {
    const loaded = await loadApp(slug);
    const app = loaded.isOk() ? loaded.value : undefined;
    if (splitWay(slug).way === undefined) {
      await disconnectWholeApp(slug);
    } else {
      await disconnectApp(app?.slug ?? slug);
    }
    recordAction({
      did: "disconnected",
      kind: "app",
      name: actionName(slug, app),
    });
  });

/** An app as the action log names it, and one of its connections as the `app` command does too. */
function actionName(slug: AppSlug, app: AppInfo | undefined): string {
  const name = app?.name ?? slug;
  return splitWay(slug).way === undefined
    ? name
    : `one connection to ${name} (${slug})`;
}

/**
 * The app out of the apps store, with everything the other stores hold about
 * it. One of its further connections goes alone, and leaves the rest of the
 * app as it is. Answers the directory's service a whole app reached, where
 * there is one, which the window tells the connect banner (`removeApp` in
 * the window's `lib`).
 */
const remove = appBase
  .input(z.object({ slug: AppSlugSchema }))
  .output(z.object({ service: z.string().optional() }))
  .handler(async ({ input: { slug } }) => {
    const loaded = await loadApp(slug);
    const app = loaded.isOk() ? loaded.value : undefined;
    const service =
      app !== undefined && splitWay(slug).way === undefined
        ? catalogEntryForApp(slug, app.manifest)?.slug
        : undefined;
    await disconnectWholeApp(slug, { event: "removed" });
    await forgetSharedLook(slug);
    await removeApp(slug);
    await removeLocalServer(slug);
    await appChanged(slug);
    recordAction({
      did: "removed",
      kind: "app",
      name: actionName(slug, app),
    });
    return { ...(service !== undefined && { service }) };
  });

/** Takes a service off the To set up list, as closing its row under Ready to set up does. */
const dropToSetUp = appBase
  .input(z.object({ service: z.string().min(1) }))
  .handler(({ input }) => dropServiceToSetUp(input.service));

/** Streams the apps the workspace lists, read again on each change to any. */
const live = {
  list: appBase.output(eventIterator(AppListSchema)).handler(async function* ({
    signal,
  }) {
    yield* liveRead({
      changes: [appListChanges(signal)],
      read: () => readAppList(),
    });
  }),
  /** Where each app stands on another of the workspace's computers (`appStandingsOn`). */
  signInsOn: appBase
    .input(z.object({ device: DeviceIdSchema }))
    .output(eventIterator(AppStandingsSchema))
    .handler(async function* ({ input, signal }) {
      yield* liveRead({
        changes: [appListChanges(signal)],
        read: () => appStandingsOn(input.device),
      });
    }),
};

export const apps = {
  allow,
  allowKeyHosts,
  disconnect,
  dismiss,
  dropToSetUp,
  live,
  remove,
  replaceCredential,
  setCredential,
  setUp,
};
