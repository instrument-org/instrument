import { KEYS_NOT_SAVABLE } from "@instrument-org/shared";
import { eventIterator, ORPCError } from "@orpc/server";
import { z } from "zod";

import { accountLabel } from "../../lib/apps/account";
import { signerNamedByApp } from "../../lib/apps/app-bundle";
import {
  ACCOUNT_NAME_MAX_LENGTH,
  AccountLookRefused,
  forgetSharedLook,
  setAccountLook,
} from "../../lib/apps/account-look";
import { isWebAppAddress } from "../../lib/apps/app-address";
import { appSteps, stepUndoneAfterFailedCall } from "../../lib/apps/app-steps";
import { recordAction } from "../../lib/actions/log";
import { catalogEntryForApp } from "../../lib/apps/catalog";
import { searchAppCatalogByMeaning } from "../../lib/apps/catalog-by-meaning";
import {
  bundledMacApp,
  macosRefusalError,
  macosUnsaidError,
} from "../../lib/apps/bundled-mac-app";
import { splitWay } from "../../lib/apps/app-ways";
import { type PersonData } from "../../lib/person-data";
import { type HostFiles } from "../../lib/host-files";
import { appChanged, appListChanged } from "../../lib/apps/changed";
import {
  disconnectApp,
  disconnectWholeApp,
  forgetAccount,
  nameAppAccount,
  recordConnection,
  recordHostsAnswered,
} from "../../lib/apps/connection";
import {
  allowKeyHosts as sendKeysTo,
  keyAddress,
  otherKeyHosts,
  pointsElsewhereMessage,
  saveGivenKeys,
  shownAppKeys,
} from "../../lib/apps/credential-origin";
import { inspectorTools, runInspectorRead } from "../../lib/apps/inspector";
import { appKeySlots, type GivenKey } from "../../lib/apps/keys";
import { credentialOrigin } from "../../lib/apps/origin-bound";
import { unsendableKey } from "../../lib/apps/request";
import {
  askMacosForBundledApp,
  folderToChooseFor,
} from "../../lib/apps/mac-app";
import {
  askFurtherPermissions,
  askPermission as askMacosPermission,
  MacPermissionsSchema,
  permissionStandings,
  showingPermissions,
} from "../../lib/apps/mac-permissions";
import {
  type AppManifest,
  type AppSlug,
  AppSlugSchema,
} from "../../lib/apps/manifest";
import {
  describeLocalLaunch,
  removeLocalServer,
} from "../../lib/apps/mcp/local-server";
import { startSignIn, stopSignIn } from "../../lib/apps/mcp/oauth-flow";
import {
  answersWithPage,
  packageFirstPublished,
} from "../../lib/apps/preflight";
import {
  addWay,
  setUpAgainIfUnreachable,
  setUpFromDirectory,
  setUpSite,
  siteInsteadOfKey as siteInsteadOfKeyOf,
  switchWayIn,
} from "../../lib/apps/set-up";
import { settleConnection } from "../../lib/apps/settle-connection";
import { ownApiSite } from "../../lib/apps/site";
import {
  AccountNameRefused,
  addAppToWorkspace,
  addServicesToSetUp,
  APP_NAME_MAX_LENGTH,
  type AppInfo,
  AppRenameRefused,
  dropServiceToSetUp,
  loadApp,
  removeApp,
  renameApp,
} from "../../lib/apps/store";
import {
  AppListSchema,
  appStandingsOn,
  AppStandingsSchema,
  readAppList,
} from "../../lib/apps/app-list";
import { appTitles } from "../../lib/apps/titles";
import { watchSignIn } from "../../lib/apps/sign-in-watch";
import { type AppTestReport, runAppTest } from "../../lib/apps/test-app";
import { waitInChat } from "../../lib/chat/asks";
import { appListChanges } from "../../lib/host-events";
import { ChatIdSchema } from "../../schemas/chat-id";
import { DeviceIdSchema } from "../../schemas/device-id";
import { type WorkspaceAppsConfig } from "../../types";
import { keyBase } from "../key-base";
import { liveRead } from "../live-read";
import { type ModelAccess } from "../../lib/model-access/model-access";

const appBase = keyBase.errors({ API_ERROR: {} });

/** An app answered on a card or a page: the chat, for a card, which hears the answer. */
const AnsweredOnCardSchema = z.object({
  /** The chat whose card this was answered on, which hears the answer. */
  chatId: ChatIdSchema.optional(),
  slug: AppSlugSchema,
});

/**
 * How long a look at an app may take. Any may be the one that first installs
 * an app that runs as a package, which waits on the network rather than on a
 * service that is already up, so it is longer than the install's own limit
 * (`local-server.ts`) and the server's start together.
 */
const APP_TEST_TIMEOUT_MS = 180_000;

/** `signal`, aborting too once a look at an app has had its time. */
function withTestDeadline(signal: AbortSignal | undefined) {
  const timeout = AbortSignal.timeout(APP_TEST_TIMEOUT_MS);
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
  .handler(async ({ context, errors, input, signal }) => {
    const app = await appNamed(input.slug, errors);
    const { manifest, name } = app;
    if (
      manifest.type === "mcp-local" &&
      manifest.runtime !== "bundled" &&
      input.allowedToRun !== describeLocalLaunch(manifest, name)
    ) {
      appListChanged();
      throw errors.API_ERROR({
        message: `${name} now runs ${describeLocalLaunch(manifest, name)}. Check that before you allow it.`,
      });
    }
    if (input.chatId !== undefined) {
      await waitInChat(context.services.apps, input.slug, input.chatId);
    }
    return allowApp(context.services, input.slug, app, {
      signal,
      window: context.webContentsId,
    });
  });

/**
 * Lets the app's server run and tests it. One of the Mac's own apps asks
 * macOS first, raising its prompt while the person is here pressing
 * Connect, and stays unconnected when macOS keeps the app out. One whose
 * tools read a folder macOS guards has the person choose it in the Mac's own
 * panel, and is left as it was, with nothing gone wrong, when they cancel or
 * choose another; `otherFolder` says they chose another, which the button
 * they pressed tells them. Once it is connected, macOS asks for whatever
 * else its tools need, one answer after another, and a no to any of those
 * leaves it connected for the rest.
 */
async function allowApp(
  {
    apps,
    files,
    personData,
  }: {
    apps: WorkspaceAppsConfig;
    files: Pick<HostFiles, "chooseFolder">;
    personData: Pick<PersonData, "browserHasSiteData">;
  },
  slug: string,
  { manifest, manifestHash }: { manifest: AppManifest; manifestHash: string },
  {
    signal,
    window,
  }: {
    signal: AbortSignal | undefined;
    /** The one Connect was pressed in, which the panel opens on. */
    window: number | undefined;
  },
): Promise<AppTestReport & { otherFolder?: true }> {
  const folder = await folderToChooseFor(manifest);
  if (folder !== undefined) {
    const chosen = await files.chooseFolder?.({
      buttonLabel: "Allow",
      message: `Press Allow to let Instrument read your ${folder.holds}.`,
      startingAt: folder.path,
      ...(window !== undefined && { window }),
    });
    // Told by the folder and not by what was chosen: one holding it opens it
    // too, and any other leaves it closed.
    if ((await folderToChooseFor(manifest)) !== undefined) {
      appListChanged();
      return {
        checks: [],
        ...(typeof chosen === "string" &&
          chosen !== folder.path && { otherFolder: true }),
        passed: false,
        slug,
      };
    }
  }
  const macApp = bundledMacApp(manifest);
  const answer = await askMacosForBundledApp(manifest);
  if (macApp !== undefined && (answer === "denied" || answer === "unsaid")) {
    const detail =
      answer === "denied"
        ? macosRefusalError(macApp)
        : macosUnsaidError(macApp);
    await settleConnection(apps, slug, { error: detail, status: "failed" });
    return {
      checks: [{ detail, name: "macos", status: "fail" }],
      passed: false,
      slug,
    };
  }
  await settleConnection(apps, slug, {
    approvedManifestHash: manifestHash,
    status: "needs-approval",
  });
  const report = await runAppTest({
    apps,
    personData,
    signal: withTestDeadline(signal),
    slug,
  });
  const failure = report.checks.find((check) => check.status === "fail");
  // Allowed, and the server reads a key the user has yet to give: the same
  // card asks for it, so there is nothing to tell the chat yet.
  if (failure?.name === "credential") {
    return report;
  }
  // Not waited on, so the app is connected and in use while they answer.
  if (report.passed && macApp !== undefined) {
    askFurtherPermissions(macApp, { files, window });
  }
  await appChanged(apps, slug, {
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
 * Asks macOS for one of the things it asks about for a Mac app, from its row
 * on the app's page: the prompt nobody answered yet, or the panel at a
 * folder it keeps closed. `otherFolder` says they chose another in the panel.
 */
const askPermission = appBase
  .input(z.object({ id: z.string(), slug: AppSlugSchema }))
  .output(z.object({ otherFolder: z.literal(true).optional() }))
  .handler(async ({ context, errors, input }) => {
    const { manifest } = await appNamed(input.slug, errors);
    const macApp = bundledMacApp(manifest);
    const permission = macApp?.permissions?.find(({ id }) => id === input.id);
    if (macApp === undefined || permission === undefined) {
      throw errors.NOT_FOUND({
        message: `${input.slug} has no permission "${input.id}".`,
      });
    }
    return askMacosPermission(macApp, permission, {
      files: context.services.files,
      window: context.webContentsId,
    });
  });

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
        /** Whether they chose a folder in the Mac's panel that leaves the app's own closed. */
        otherFolder: z.literal(true).optional(),
        signsIn: z.boolean(),
        slug: z.string(),
      }),
    ]),
  )
  .handler(async ({ context, input, signal }) => {
    const { apps } = context.services;

    const result = await setUpFromDirectory({
      apps,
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
      appListChanged();
    }
    let otherFolder: true | undefined;
    const loaded = await loadApp(result.slug);
    const standing = (await apps.connections.get(result.slug))?.status;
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
          await settleConnection(apps, result.slug, {
            approvedManifestHash: manifestHash,
            status: "needs-steps",
          });
        }
      } else if (isAllowedToRun || bundledMacApp(manifest) !== undefined) {
        // One of the Mac's own apps has nothing to give but the go-ahead,
        // and pressing Connect is that: macOS is asked and the app connected
        // now. One that waits on steps (a Mac app to install first) is asked
        // for on its card once they are done.
        ({ otherFolder } = await allowApp(
          context.services,
          result.slug,
          loaded.value,
          {
            signal,
            window: context.webContentsId,
          },
        ));
      }
    }
    const status = (await apps.connections.get(result.slug))?.status;
    return {
      ...result,
      ...(otherFolder && { otherFolder }),
      signsIn: status === "needs-sign-in",
    };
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
  .handler(async ({ context, input: { hosts, plan, slug } }) => {
    const { apps } = context.services;

    if (plan !== undefined) {
      await appChanged(apps, slug, { event: "declined", plan });
    } else if (hosts !== undefined) {
      await recordHostsAnswered(apps, slug, hosts, "declined");
      await appChanged(apps, slug, { event: "declined", hosts });
    } else {
      await settleConnection(apps, slug, { status: "declined" });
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
  if (credentialOrigin(app.manifest) !== origin) {
    appListChanged();
    throw errors.API_ERROR({
      message: pointsElsewhereMessage(app.manifest, origin),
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
  { keyFiles }: Pick<ModelAccess, "keyFiles">,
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
  apps,
  errors,
  manifest,
  shown,
  slug,
}: {
  apps: Pick<WorkspaceAppsConfig, "getCredentials">;
  errors: { API_ERROR: (options: { message: string }) => Error };
  manifest: AppManifest;
  shown: string[];
  slug: AppSlug;
}): Promise<string[]> {
  const asked = await otherKeyHosts(apps, slug, manifest);
  if (asked.some((address) => !shown.includes(address))) {
    appListChanged();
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
 * Keeps keys that passed the app's test in place of its saved ones, and then
 * connects the app with them, as the account the service said they are for.
 */
async function keepTestedKeys(
  apps: Pick<WorkspaceAppsConfig, "connections" | "saveCredentials">,
  slug: AppSlug,
  given: Parameters<typeof saveGivenKeys>[2],
  manifestHash: string,
  { account, toolCount }: AppTestReport,
): Promise<void> {
  await saveGivenKeys(apps, slug, given);
  const isStill = watchSignIn(slug);
  await recordConnection(apps, slug, () =>
    isStill()
      ? {
          account,
          connectedAt: Date.now(),
          error: undefined,
          manifestHash,
          status: "connected",
          toolCount,
        }
      : undefined,
  );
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
    const { apps } = context.services;

    const { keys, origin, slug } = input;
    // A key is approved for the origin the card showed, and goes nowhere
    // else: a manifest pointed elsewhere later asks again.
    const { manifest, manifestHash } = await requireShownOrigin({
      errors,
      origin,
      slug,
    });
    await requireKeepable(context.services.models, manifest, keys);
    const hosts = await requireShownHosts({
      apps,
      errors,
      manifest,
      shown: input.hosts,
      slug,
    });
    // One saved for another address goes nowhere from here, so there is none to keep.
    const shown = await shownAppKeys(apps, slug, manifest);
    const replaces = shown.keys.some(
      (saved) =>
        saved.isSaved && keys.some(({ label }) => label === saved.label),
    );
    const tried = replaces
      ? await runAppTest({
          apps,
          personData: {},
          signal: withTestDeadline(signal),
          slug,
          trying: { keys, origin },
        })
      : undefined;
    if (tried !== undefined) {
      const wasRefused =
        (await apps.connections.get(slug))?.keyRefused === true;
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
      await waitInChat(apps, slug, input.chatId);
    }
    let report = tried;
    if (report?.passed) {
      await keepTestedKeys(
        apps,
        slug,
        { hosts, keys, origin },
        manifestHash,
        report,
      );
    } else {
      await saveGivenKeys(apps, slug, { hosts, keys, origin });
      await forgetAccount(apps, slug);
      report = await runAppTest({
        apps,
        personData: {},
        signal: withTestDeadline(signal),
        slug,
      });
    }
    if (report.passed) {
      await appChanged(apps, slug, {
        detail: "the key was tested and works",
        event: "connected",
      });
      return { outcome: "saved" } as const;
    }
    const failure = report.checks.find((check) => check.status === "fail");
    await appChanged(apps, slug, {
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
  .handler(async ({ context, errors, input }) => {
    const { apps } = context.services;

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
      await waitInChat(apps, slug, chatId, { hosts });
    }
    if (
      !(await sendKeysTo(context.services.apps, slug, manifest, {
        hosts,
        origin,
      }))
    ) {
      appListChanged();
      throw errors.API_ERROR({
        message: `${name} has no saved key to send there.`,
      });
    }
    await recordHostsAnswered(apps, slug, hosts, "allowed");
    await appChanged(apps, slug, { event: "connected", hosts });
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
    const { apps } = context.services;

    const { key, origin, slug } = input;
    const { manifest, manifestHash } = await requireShownOrigin({
      errors,
      origin,
      slug,
    });
    await requireKeepable(context.services.models, manifest, [key]);
    const hosts = await requireShownHosts({
      apps,
      errors,
      manifest,
      shown: input.hosts,
      slug,
    });
    const report = await runAppTest({
      apps,
      personData: {},
      signal: withTestDeadline(signal),
      slug,
      trying: { keys: [key], origin },
    });
    if (!report.passed) {
      return { outcome: report.keyRefused ? "refused" : "failed" } as const;
    }
    // The test took a moment, and the manifest is the agent's to rewrite.
    if (!(await isSetUpAs(slug, manifestHash))) {
      return { outcome: "failed" } as const;
    }
    await keepTestedKeys(
      apps,
      slug,
      { hosts, keys: [key], origin },
      manifestHash,
      report,
    );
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
  .handler(async ({ context, input: { slug } }) => {
    const { apps } = context.services;

    const loaded = await loadApp(slug);
    const app = loaded.isOk() ? loaded.value : undefined;
    if (splitWay(slug).way === undefined) {
      await disconnectWholeApp(apps, slug);
    } else {
      await disconnectApp(apps, app?.slug ?? slug);
    }
    recordAction({
      did: "disconnected",
      kind: "app",
      ...actionNamed(slug, app),
    });
  });

/** An app as the action log names it, and one of its connections as the `app` command does too, which its name says. */
function actionNamed(
  slug: AppSlug,
  app: AppInfo | undefined,
): { name: string; slug?: string } {
  const name = app?.name ?? slug;
  return splitWay(slug).way === undefined
    ? { name, slug }
    : { name: `one connection to ${name} (${slug})` };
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
  .handler(async ({ context, input: { slug } }) => {
    const { apps } = context.services;

    const loaded = await loadApp(slug);
    const app = loaded.isOk() ? loaded.value : undefined;
    const service =
      app !== undefined && splitWay(slug).way === undefined
        ? catalogEntryForApp(slug, app.manifest)?.slug
        : undefined;
    const was = (await appTitles(apps)).get(slug);
    await disconnectWholeApp(apps, slug, { event: "removed" });
    await forgetSharedLook(apps, slug);
    await removeApp(
      slug,
      was?.account === undefined
        ? undefined
        : { account: was.account, name: was.name },
    );
    await removeLocalServer(slug);
    appListChanged();
    recordAction({
      did: "removed",
      kind: "app",
      ...actionNamed(slug, app),
    });
    return { ...(service !== undefined && { service }) };
  });

/** Takes a service off the To set up list, as closing its row under Ready to set up does. */
const dropToSetUp = appBase
  .input(z.object({ service: z.string().min(1) }))
  .handler(({ input }) => dropServiceToSetUp(input.service));

/**
 * Start a sign-in. Hands the authorization page's address back rather than
 * opening it: the window opens it in its own browser, where the callback
 * lands too.
 */
const startOAuth = appBase
  .input(
    z.object({
      /** The chat whose card this was answered on, which hears the answer. */
      chatId: ChatIdSchema.optional(),
      /** Where the page opens, so the callback can land the right way. */
      opensIn: z.enum(["app", "external"]).default("app"),
      /** The server origin the card showed the user. */
      origin: z.string().min(1),
      slug: AppSlugSchema,
    }),
  )
  .output(
    z.discriminatedUnion("status", [
      /** Stopped, or its app disconnected, before its page was ready. */
      z.object({ status: z.literal("canceled") }),
      z.object({ status: z.literal("connected") }),
      z.object({ status: z.literal("refused") }),
      /** Set up again from the directory, on its site: the sign-in to start is the site's. */
      z.object({ status: z.literal("set-up-again") }),
      z.object({ status: z.literal("started"), url: z.string() }),
    ]),
  )
  .handler(async ({ context, errors, input, signal }) => {
    const { apps } = context.services;

    // An app already set up on its site, by a press on another control drawn
    // before the window saw the change, signs in there too, whatever origin
    // the control still showed.
    const { manifest } = await appNamed(input.slug, errors);
    if (manifest.type === "web") {
      return { status: "set-up-again" as const };
    }
    await requireShownOrigin({
      errors,
      origin: input.origin,
      slug: input.slug,
    });
    if (input.chatId !== undefined) {
      await waitInChat(apps, input.slug, input.chatId);
    }
    if (await setUpAgainIfUnreachable(apps, input.slug, signal)) {
      return { status: "set-up-again" as const };
    }
    const result = await startSignIn({
      apps,
      opensIn: input.opensIn,
      origin: input.origin,
      slug: input.slug,
    });
    if (result.isErr()) {
      const { cause, message, reason } = result.error;
      // The card says it, from the record just written.
      if (reason === "client-refused") {
        return { status: "refused" as const };
      }
      // Carried as the cause so a sign-in that could not start because the
      // network is down is not captured as a fault.
      throw errors.API_ERROR({ cause, message });
    }
    const started = result.value;
    switch (started.kind) {
      case "connected": {
        return { status: "connected" as const };
      }
      case "ended": {
        return { status: "canceled" as const };
      }
      case "started": {
        return { status: "started" as const, url: started.authorizationUrl };
      }
    }
  });

/**
 * The user stopped a sign-in that was started: the flow is torn down, so its
 * callback is refused. A sign-in that was still waiting is recorded as
 * stopped, which wakes the chat that asked with the way on (the web, or
 * another try) and puts both on the card. A decline is "Not now", not this.
 */
const cancelOAuth = appBase
  .input(z.object({ slug: AppSlugSchema }))
  .handler(async ({ context, input }) => {
    await stopSignIn(context.services.apps, input.slug);
  });

/**
 * "Use a key instead" and "Sign in instead" on the set-up card of an app that
 * never connected: the app moved between the sign-in the directory reaches
 * its service by and the key it lists beside it.
 */
const switchWay = appBase
  .input(z.object({ slug: AppSlugSchema, to: z.enum(["sign-in", "token"]) }))
  .output(z.boolean())
  .handler(({ context, input }) =>
    switchWayIn(context.services.apps, input.slug, input.to),
  );

/**
 * Add and Add key on an app's page: one more connection of the app
 * (`appOffers`), written beside the one it has and waiting on its sign-in or
 * key, which is given under the slug this answers. The app works on as it
 * did, whatever comes of it. `signsIn` when it waits on a sign-in, which the
 * press that added it starts.
 */
const addConnection = appBase
  .input(z.object({ id: z.string(), slug: AppSlugSchema }))
  .output(z.object({ signsIn: z.boolean(), slug: z.string() }))
  .handler(async ({ context, errors, input, signal }) => {
    const { apps } = context.services;

    const added = await addWay(context.services.apps, input.slug, input.id, {
      signal,
    });
    if (added.kind !== "ready") {
      throw errors.API_ERROR({
        message:
          added.kind === "refused"
            ? added.message
            : `${(await appNamed(input.slug, errors)).name} has no other way to connect.`,
      });
    }
    appListChanged();
    const status = (await apps.connections.get(added.slug))?.status;
    return { signsIn: status === "needs-sign-in", slug: added.slug };
  });

/**
 * Add on the card of a site the directory doesn't list: a web app at the
 * site's origin under the name the card shows, put in the workspace's apps
 * at once, as the directory's Add does, waiting on nothing.
 */
const addSite = appBase
  .input(
    z.object({
      name: z.string().trim().min(1).max(120),
      url: z.string().refine(isWebAppAddress),
    }),
  )
  .output(z.object({ slug: z.string() }))
  .handler(async ({ context, input }) => {
    const { apps } = context.services;

    const { slug } = await setUpSite({ apps, ...input });
    await addAppToWorkspace(slug);
    appListChanged();
    return { slug };
  });

/** Puts services aside to set up on this computer later, as setup's app step does. */
const addToSetUp = appBase
  .input(z.object({ services: z.array(z.string()) }))
  .handler(({ input }) => addServicesToSetUp(input.services));

/**
 * The directory's services a search means without naming them, by slug, most
 * likely first. Empty when no provider reaches the decision model.
 */
const catalogByMeaning = appBase
  .input(z.object({ query: z.string() }))
  .output(z.array(z.string()))
  .handler(async ({ context, input, signal }) => {
    const meant = await searchAppCatalogByMeaning(input.query, {
      activity: { purpose: "app-search", surface: "apps" },
      configs: context.services.models.getAIProviderConfigs(),
      hosted: context.services.hosted,
      signal,
    });
    return meant.map(({ slug }) => slug);
  });

/** Answers a name or a look an app refused as a bad request, whose words the window shows. */
function badRequestIfRefused(error: unknown): never {
  throw error instanceof AccountLookRefused ||
    error instanceof AccountNameRefused ||
    error instanceof AppRenameRefused
    ? new ORPCError("BAD_REQUEST", { message: error.message })
    : error;
}

/**
 * The person changing how an account looks: the name they call it by and the
 * mark on the app's icon. An email given to an account nobody has named says
 * which account it is, and is kept as that.
 */
const setLook = appBase
  .input(
    z.object({
      mark: z
        .discriminatedUnion("type", [
          z.object({ type: z.literal("none") }),
          z.object({ emoji: z.string().min(1), type: z.literal("emoji") }),
          z.object({ icon: z.string(), type: z.literal("icon") }),
          z.object({
            /** A square PNG, base64. */
            data: z.string().min(1),
            type: z.literal("picture"),
          }),
        ])
        .optional(),
      name: z.string().trim().max(ACCOUNT_NAME_MAX_LENGTH).optional(),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ context, input: { mark, name, slug } }) => {
    const { apps } = context.services;

    const loaded = await loadApp(slug);
    const isWhose =
      name !== undefined &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name) &&
      loaded.isOk() &&
      accountLabel(loaded.value, await apps.connections.get(slug)) ===
        undefined;
    if (isWhose) {
      await nameAppAccount(apps, slug, name).catch(badRequestIfRefused);
    }
    if (mark !== undefined || (name !== undefined && !isWhose)) {
      await setAccountLook(apps, slug, {
        ...(mark && {
          mark:
            mark.type === "picture"
              ? {
                  bytes: Buffer.from(mark.data, "base64"),
                  type: "picture" as const,
                }
              : mark,
        }),
        ...(name !== undefined && !isWhose && { name }),
      }).catch(badRequestIfRefused);
    }
    appListChanged();
  });

/** The person giving an app they added another name: refused for one the directory names. */
const rename = appBase
  .input(
    z.object({
      name: z.string().trim().min(1).max(APP_NAME_MAX_LENGTH),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ input }) => {
    await renameApp(input.slug, input.name).catch(badRequestIfRefused);
    appListChanged();
  });

/** The red/green loop, from the app's page. */
const test = appBase
  .input(z.object({ slug: AppSlugSchema }))
  .handler(async ({ context, input, signal }) => {
    const report = await runAppTest({
      apps: context.services.apps,
      personData: context.services.personData,
      signal: withTestDeadline(signal),
      slug: input.slug,
    });
    appListChanged();
    return report;
  });

/** When the package an app's server is installed from was first published, or null where its registry does not say. */
const packagePublished = appBase
  .input(z.object({ slug: AppSlugSchema }))
  .output(z.number().nullable())
  .handler(async ({ input }) => {
    const loaded = await loadApp(input.slug);
    if (loaded.isErr()) {
      return null;
    }
    const { manifest } = loaded.value;
    if (
      manifest.type !== "mcp-local" ||
      manifest.runtime === "app" ||
      manifest.runtime === "bundle" ||
      manifest.runtime === "bundled"
    ) {
      return null;
    }
    return (
      (await packageFirstPublished(manifest.package, manifest.runtime)) ?? null
    );
  });

/**
 * The page a person can sign in on in place of giving the key an app waits on
 * (`siteInsteadOfKey`), or null where there is none. An address worked out
 * from the API's own is one only where it answers with a page. The directory
 * names a listed service's, so nothing asks that one, and a site that refuses
 * a plain request is offered all the same.
 */
const siteInsteadOfKey = appBase
  .input(z.object({ slug: AppSlugSchema }))
  .output(z.string().nullable())
  .handler(async ({ context, input }) => {
    const loaded = await loadApp(input.slug);
    if (loaded.isErr()) {
      return null;
    }
    const { manifest, slug } = loaded.value;
    const site = await siteInsteadOfKeyOf(context.services.apps, loaded.value);
    return site !== undefined &&
      (ownApiSite(slug, manifest) === undefined ||
        (await answersWithPage(site.url)))
      ? (site.signIn ?? site.url)
      : null;
  });

/**
 * Whose signature an app's downloaded server is held to: the installed Mac
 * app's own name and its developer's, both read from the app. Null for any
 * other server, and where the app is not here or not signed.
 */
const serverSigner = appBase
  .input(z.object({ slug: AppSlugSchema }))
  .output(
    z.object({ app: z.string(), developer: z.string().optional() }).nullable(),
  )
  .handler(async ({ input }) => {
    const loaded = await loadApp(input.slug);
    if (loaded.isErr()) {
      return null;
    }
    const { manifest } = loaded.value;
    if (
      manifest.type !== "mcp-local" ||
      manifest.runtime !== "bundle" ||
      manifest.macApp === undefined
    ) {
      return null;
    }
    const signer = await signerNamedByApp(manifest.macApp);
    return "error" in signer
      ? null
      : { app: signer.name, developer: signer.developer };
  });

/** A step of an app's way as its card draws it: its words, where it stands, and what its button does. */
const AppStepSchema = z.object({
  /** What the step's button does; none for a step with nothing to press. */
  action: z
    .discriminatedUnion("kind", [
      /** Opens a page, shown by its host beside the button. */
      z.object({ host: z.string(), kind: z.literal("open") }),
      z.object({ kind: z.literal("open-app") }),
      z.object({ kind: z.literal("confirm") }),
    ])
    .optional(),
  /** The step's place among its way's steps, which `takeStep` names it by. */
  index: z.number(),
  /** The button's words, where the directory gives them. */
  label: z.string().optional(),
  state: z.enum(["done", "later", "next"]),
  text: z.string(),
});

/**
 * The steps of the way an app was set up on, each as it stands on this
 * computer now, or none for an app with no steps. Reading them is what
 * connects an app whose steps are all done (`appSteps`), so the card asks
 * again when the window comes back to the front and on Check again.
 */
const steps = appBase
  .input(
    z.object({
      slug: AppSlugSchema,
      /** The steps with nothing to check whose button was pressed in this window. */
      taken: z.array(z.number()).optional(),
    }),
  )
  .output(z.array(AppStepSchema).nullable())
  .handler(async ({ context, input, signal }) => {
    const states = await appSteps(
      context.services.apps,
      input.slug,
      withTestDeadline(signal),
      new Set(input.taken),
    );
    // A query may not answer with undefined.
    if (states === undefined) {
      return null;
    }
    return states.map(({ index, state, step }) => {
      const { action } = step;
      const shown =
        action === undefined
          ? undefined
          : "open" in action
            ? { host: new URL(action.open).host, kind: "open" as const }
            : "openApp" in action
              ? { kind: "open-app" as const }
              : "confirm" in action
                ? { kind: "confirm" as const }
                : undefined;
      return {
        ...(shown && { action: shown }),
        index,
        ...(step.label !== undefined && { label: step.label }),
        state,
        text: step.text,
      };
    });
  });

/** For the inspector: an app whose key or sign-in is gone is asked for it on its page. */
const inspectorBase = appBase.errors({ UNAUTHORIZED: {} });

const InspectorToolSchema = z.object({
  description: z.string(),
  isRead: z.boolean(),
  name: z.string(),
  /** Every parameter, required first. */
  params: z.array(
    z.object({
      description: z.string().optional(),
      enum: z.array(z.string()).optional(),
      name: z.string(),
      required: z.boolean(),
      type: z.string().optional(),
    }),
  ),
  title: z.string().optional(),
});

/** An MCP app's tools as the inspector reads them: which ones only read, and what each takes. */
const inspect = inspectorBase
  .input(z.object({ slug: AppSlugSchema }))
  .output(z.array(InspectorToolSchema))
  .handler(async ({ context, errors, input, signal }) => {
    const { apps } = context.services;

    const listed = await inspectorAnswer({
      apps,
      answer: await inspectorTools(apps, input.slug, signal),
      errors,
      signal,
    });
    return listed.map((tool) => {
      const schema = (tool.inputSchema ?? {}) as {
        properties?: Record<
          string,
          { description?: string; enum?: unknown[]; type?: unknown }
        >;
        required?: string[];
      };
      const required = new Set(schema.required ?? []);
      const params = Object.entries(schema.properties ?? {})
        .map(([name, property]) => ({
          description: property.description,
          enum: Array.isArray(property.enum)
            ? property.enum.filter(
                (value): value is string => typeof value === "string",
              )
            : undefined,
          name,
          required: required.has(name),
          type: typeof property.type === "string" ? property.type : undefined,
        }))
        .toSorted((a, b) => Number(b.required) - Number(a.required));
      return {
        description: tool.description,
        isRead: tool.isRead,
        name: tool.name,
        params,
        title: tool.annotations?.title,
      };
    });
  });

/**
 * Run one tool for the inspector. Refused unless the server marks it as a
 * read, checked here against a fresh listing rather than trusted from the
 * page.
 */
const read = inspectorBase
  .input(
    z.object({
      args: z.record(z.string(), z.unknown()).default({}),
      slug: AppSlugSchema,
      tool: z.string(),
    }),
  )
  .output(
    z.object({
      /** Pictures the tool returned, as data: URLs. */
      images: z.array(z.string()),
      isError: z.boolean(),
      ms: z.number(),
      text: z.string(),
    }),
  )
  .handler(async ({ context, errors, input, signal }) => {
    const { apps } = context.services;

    const answer = await inspectorAnswer({
      apps,
      answer: await runInspectorRead({ apps, ...input, signal }),
      errors,
      signal,
    });
    if (answer.isError) {
      // A tool that refuses may be an app no longer serving: a step undone
      // again puts the app back on its steps, and its page asks for them.
      await stepUndoneAfterFailedCall(apps, input.slug, signal);
    }
    return answer;
  });

type InspectorAnswer = Awaited<
  ReturnType<typeof inspectorTools | typeof runInspectorRead>
>;

/**
 * What an MCP app answered the inspector, or the error the window hears for
 * why it could not.
 */
async function inspectorAnswer<A extends InspectorAnswer>({
  apps,
  answer,
  errors,
  signal,
}: {
  apps: WorkspaceAppsConfig;
  answer: A;
  errors: {
    API_ERROR: (options: { cause?: unknown; message: string }) => Error;
    NOT_FOUND: (options: { message: string }) => Error;
    UNAUTHORIZED: (options: { message: string }) => Error;
  };
  signal?: AbortSignal;
}): Promise<Extract<A, { kind: "answered" }>["value"]> {
  switch (answer.kind) {
    case "answered": {
      return answer.value;
    }
    case "not-found": {
      throw errors.NOT_FOUND({ message: answer.message });
    }
    case "needs-key": {
      // The page asks for one, and nothing is captured as a fault.
      throw errors.UNAUTHORIZED({ message: answer.message });
    }
    case "failed": {
      const { error, slug } = answer;
      // It is recorded that the app needs its sign-in or key, and its page
      // asks for it.
      if (error.reason === "unauthorized") {
        throw errors.UNAUTHORIZED({ message: error.message });
      }
      // A server that knows who is asking and refuses anyway (HTTP 403) is
      // missing a permission on its side: the sign-in or key stands, so the app
      // stays as it is and the page shows what the server said.
      if (error.reason === "forbidden") {
        throw new ORPCError("FORBIDDEN", {
          cause: error.cause,
          message: error.message,
        });
      }
      // A server that is not there may be an app whose step is undone again
      // (the app quit, its setting turned off): the app goes back on its
      // steps, and its page asks for them.
      await stepUndoneAfterFailedCall(apps, slug, signal, error.reason);
      // Carried as the cause so a server that is not there (a desktop app's
      // local server while the app is closed, a service that is down) is
      // known as a network failure: the page offers a retry, and nothing is
      // captured as a fault.
      throw errors.API_ERROR({
        cause: error.cause,
        message: error.message,
      });
    }
  }
}

/** Streams the apps the workspace lists, read again on each change to any. */
const live = {
  list: appBase.output(eventIterator(AppListSchema)).handler(async function* ({
    context,
    signal,
  }) {
    yield* liveRead({
      changes: [appListChanges(signal)],
      read: () => readAppList(context.services.apps),
    });
  }),
  /**
   * What macOS asks about for a Mac app's tools and where each stands, looked
   * at without asking or opening the app; none for an app macOS asks about
   * once or not at all.
   */
  permissions: appBase
    .input(z.object({ slug: AppSlugSchema }))
    .output(eventIterator(MacPermissionsSchema))
    .handler(async function* ({ errors, input, signal }) {
      const { manifest } = await appNamed(input.slug, errors);
      const macApp = bundledMacApp(manifest);
      if (macApp?.permissions === undefined) {
        yield [];
        return;
      }
      const stop = showingPermissions(macApp);
      try {
        yield* liveRead({
          changes: [appListChanges(signal)],
          read: () => permissionStandings(macApp),
        });
      } finally {
        stop();
      }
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
  addConnection,
  addSite,
  addToSetUp,
  allow,
  allowKeyHosts,
  askPermission,
  cancelOAuth,
  catalogByMeaning,
  disconnect,
  dismiss,
  dropToSetUp,
  inspect,
  live,
  packagePublished,
  serverSigner,
  read,
  remove,
  rename,
  replaceCredential,
  setCredential,
  setLook,
  siteInsteadOfKey,
  setUp,
  startOAuth,
  steps,
  switchWay,
  test,
};
