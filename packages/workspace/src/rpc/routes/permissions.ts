import os from "node:os";
import { eventIterator, ORPCError } from "@orpc/server";
import { z } from "zod";

import { recordAction } from "../../lib/actions/log";
import { keepAnswersOf } from "../../lib/actions/read";
import { getCurrentDate } from "../../lib/get-current-date";
import { composedPath } from "../../lib/host-path";
import { PERMISSION_LEVEL_WORDS } from "../../lib/screen-words";
import { homeDataLayout } from "../../lib/workspace-layout";
import { nativeSandboxOff, type SandboxOff } from "../../lib/native-sandbox";
import {
  type Level,
  LevelSchema,
  PLACE_DEFAULTS,
  PlaceIdSchema,
  placePaths,
  windowsProgramFolders,
} from "../../lib/permissions/places";
import {
  type PermissionSettings,
  defaultPermissionSettings,
  readablePermissionSettings,
  resetPermissionSettings,
  updatePermissionSettings,
} from "../../lib/permissions/rules";
import { appBundleId } from "../../lib/permissions/apps";
import { cloudFolders as readCloudFolders } from "../../lib/permissions/cloud-folders";
import {
  type LocationPermissions,
  readLocationPermissions,
  setLocationLevel,
} from "../../lib/permissions/location";
import {
  answerableElsewhere,
  chatAskStates,
  dismissAsk,
  thisDevice,
} from "../../lib/chat/asks";
import {
  answerAsk,
  ownWaitingAsk,
  retryAsk,
  withFolderLevel,
} from "../../lib/chat/drive-asks";
import { macAppStatus, macosRefusedFolders } from "../../lib/permissions/macos";
import { missingFolders as findMissingFolders } from "../../lib/permissions/missing-folders";
import { allowThroughProtection } from "../../lib/permissions/windows-protection";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { base } from "../base";
import { publisher } from "../publisher";
import { PermissionDecisionSchema } from "../../schemas/ask";
import { appExecPath } from "../../lib/app-exec-path";
import { workspacePlaces } from "../../lib/workspace-places";

const PermissionsViewSchema = z.object({
  /**
   * What every chat reaches whatever the list says, because the app needs
   * it (`layoutRules`), and the caches the app-files place opens unless it
   * is Not allowed.
   */
  alwaysOpen: z.object({
    caches: z.array(z.string()),
    /** Every chat's records, read-only. */
    chats: z.string(),
    /** Program folders every chat reads, on Windows. */
    programs: z.array(z.string()),
    /** Every chat's work folder, in every workspace. */
    workFolders: z.string(),
  }),
  apps: z.array(
    z.object({ addedAt: z.date(), level: LevelSchema, name: z.string() }),
  ),
  /**
   * Why the programs the agent runs are not held to the list by the system,
   * which Settings says plainly; absent where they are.
   */
  sandboxOff: z
    .enum([
      "did-not-start",
      "no-bubblewrap",
      "no-seatbelt",
      "user-namespaces-closed",
      "windows",
    ] satisfies SandboxOff[])
    .optional(),
  folders: z.array(
    z.object({ addedAt: z.date(), level: LevelSchema, path: z.string() }),
  ),
  home: z.string(),
  places: z.array(
    z.object({
      id: PlaceIdSchema,
      level: LevelSchema,
      paths: z.array(z.string()),
    }),
  ),
  dangerouslyAllowEveryFolder: z.boolean(),
  /** Whether every chat may have the person's location, asks first, or never does. */
  location: LevelSchema,
  /**
   * Set while the settings can't be read, when chats use nothing they could
   * close and only a reset helps; the rest of the view is then a new
   * install's.
   */
  unread: z.literal(true).optional(),
  /**
   * Whether every rule is still a new install's, in Settings and in every
   * chat and project, so there is nothing for a reset to undo.
   */
  untouched: z.boolean(),
});

async function view(
  read: PermissionSettings | undefined,
  { hasStarted }: { hasStarted: boolean },
): Promise<z.output<typeof PermissionsViewSchema>> {
  const settings = read ?? defaultPermissionSettings();
  const home = os.homedir();
  const location: LocationPermissions = read
    ? await readLocationPermissions()
    : { chats: {}, level: "ask" };
  const places = placePaths(home);
  return {
    alwaysOpen: {
      caches:
        places.find((place) => place.id === "appFiles")?.openUnlessClosed ?? [],
      chats: workspacePlaces().chatsDir,
      programs: process.platform === "win32" ? windowsProgramFolders(home) : [],
      workFolders: homeDataLayout(home).workDir,
    },
    apps: settings.apps,
    sandboxOff: nativeSandboxOff({ hasStarted }),
    folders: settings.folders,
    home,
    places: places.map((place) => ({
      id: place.id,
      level:
        place.id === "output"
          ? PLACE_DEFAULTS.output
          : (settings.places[place.id] ?? PLACE_DEFAULTS[place.id]),
      paths: place.paths,
    })),
    dangerouslyAllowEveryFolder: settings.dangerouslyAllowEveryFolder,
    location: location.level,
    ...(read === undefined && { unread: true }),
    untouched:
      read !== undefined &&
      location.level === "ask" &&
      Object.keys(location.chats).length === 0 &&
      settings.apps.length === 0 &&
      settings.folders.length === 0 &&
      Object.keys(settings.chats).length === 0 &&
      Object.keys(settings.projects).length === 0 &&
      !settings.dangerouslyAllowEveryFolder &&
      Object.entries(settings.places).every(
        ([id, level]) => level === PLACE_DEFAULTS[PlaceIdSchema.parse(id)],
      ),
  };
}

/** What a rule's level says it does, as the action log keeps a rule set for every chat. */
const DID_OF_LEVEL = {
  allow: "allowed",
  ask: "ask first",
  never: "refused",
} as const satisfies Record<Level, string>;

/** Settings › Permissions as the page draws it. */
const get = base
  .output(PermissionsViewSchema)
  .handler(async ({ context }) =>
    view(await readablePermissionSettings(), context),
  );

/**
 * Fires on each change to what the person allows, made in Settings, on a
 * chat's card or by a chat's deletion. Revision 0 comes as the subscription
 * opens, as for `skill.events.changed`, so a page that connects again reads
 * again.
 */
const changed = base
  .output(eventIterator(z.object({ revision: z.number() })))
  .handler(async function* ({ signal }) {
    const changes = publisher.subscribe("permissions.changed", { signal });
    let revision = 0;
    yield { revision };
    for await (const _ of changes) {
      revision += 1;
      yield { revision };
    }
  });

/**
 * What macOS keeps the app out of among what the person allowed, for
 * Settings to say beside their answer: each app it refuses, by name, as
 * macOS says now or last said, and each folder it guards that it last
 * refused, by that folder. Asking about a folder nobody answered would
 * raise macOS's prompt, so folders are what the app's own looks found.
 */
const macos = base
  .output(z.object({ apps: z.array(z.string()), folders: z.array(z.string()) }))
  .handler(async () => {
    if (process.platform !== "darwin") {
      return { apps: [], folders: [] };
    }
    const settings = await readablePermissionSettings();
    const allowed = (settings?.apps ?? []).filter(
      (app) => app.level === "allow",
    );
    const refused = await Promise.all(
      allowed.map(async (app) => {
        const bundleId = app.bundleId ?? (await appBundleId(app.name));
        return bundleId !== undefined &&
          (await macAppStatus({ bundleId, name: app.name })) === "denied"
          ? app.name
          : undefined;
      }),
    );
    return {
      apps: refused.filter((name) => name !== undefined),
      folders: macosRefusedFolders(),
    };
  });

/**
 * The folders with a rule that are no longer at the path the rule names,
 * for Settings to say beside them. On its own, so a slow disk holds up only
 * this answer.
 */
const missingFolders = base
  .output(z.array(z.string()))
  .handler(async () =>
    findMissingFolders(
      ((await readablePermissionSettings())?.folders ?? []).map(
        (folder) => folder.path,
      ),
    ),
  );

/** The cloud services' folders on this computer, for each service's app page to offer. */
const cloudFolders = base
  .output(
    z.array(
      z.object({
        level: LevelSchema,
        name: z.string(),
        path: AbsolutePathSchema,
        service: z.string(),
      }),
    ),
  )
  .handler(async () =>
    (await readCloudFolders()).map((folder) => ({
      ...folder,
      path: AbsolutePathSchema.parse(folder.path),
    })),
  );

/** Sets a built-in place's rule. The output folder is always allowed. */
const setPlace = base
  .input(
    z.object({
      id: PlaceIdSchema.exclude(["output"]),
      level: LevelSchema,
    }),
  )
  .output(PermissionsViewSchema)
  .handler(async ({ context, input }) => {
    const updated = await updatePermissionSettings((settings) => ({
      ...settings,
      places: { ...settings.places, [input.id]: input.level },
    }));
    for (const path of placePaths(os.homedir()).find(
      (place) => place.id === input.id,
    )?.paths ?? []) {
      recordAction({
        did: DID_OF_LEVEL[input.level],
        kind: "permission",
        path,
      });
    }
    return view(updated, context);
  });

/** Adds or changes a folder's own rule. */
const setFolder = base
  .input(z.object({ level: LevelSchema, path: AbsolutePathSchema }))
  .output(PermissionsViewSchema)
  .handler(async ({ context, input }) => {
    const updated = await updatePermissionSettings((settings) =>
      withFolderLevel(settings, input.path, input.level),
    );
    recordAction({
      did: DID_OF_LEVEL[input.level],
      kind: "permission",
      path: input.path,
    });
    return view(updated, context);
  });

/** Removes a folder's rule, so it falls back to the rule around it. */
const removeFolder = base
  .input(z.object({ path: AbsolutePathSchema }))
  .output(PermissionsViewSchema)
  .handler(async ({ context, input }) => {
    const updated = await updatePermissionSettings((settings) => ({
      ...settings,
      folders: settings.folders.filter(
        (f) => composedPath(f.path) !== composedPath(input.path),
      ),
    }));
    recordAction({ did: "removed", kind: "permission", path: input.path });
    return view(updated, context);
  });

/** Puts every rule back as a new install has it, in Settings and in every chat. */
const reset = base
  .output(PermissionsViewSchema)
  .handler(async ({ context }) => {
    // What the chats answered goes with their rules; History keeps it.
    const settings = await readablePermissionSettings();
    await keepAnswersOf(Object.keys(settings?.chats ?? {}));
    const updated = await resetPermissionSettings();
    recordAction({ did: "reset", kind: "permission" });
    return view(updated, context);
  });

/** "Use folders without asking": every Ask first becomes a yes. */
const setDangerouslyAllowEveryFolder = base
  .input(z.object({ dangerouslyAllowEveryFolder: z.boolean() }))
  .output(PermissionsViewSchema)
  .handler(async ({ context, input }) => {
    const updated = await updatePermissionSettings((settings) => ({
      ...settings,
      dangerouslyAllowEveryFolder: input.dangerouslyAllowEveryFolder,
    }));
    recordAction({
      kind: "setting",
      name: "Use folders without asking",
      value: input.dangerouslyAllowEveryFolder ? "On" : "Off",
    });
    return view(updated, context);
  });

/** Adds or changes an app's own rule. */
const setApp = base
  .input(z.object({ level: LevelSchema, name: z.string().trim().min(1) }))
  .output(PermissionsViewSchema)
  .handler(async ({ context, input }) => {
    const updated = await updatePermissionSettings((settings) => {
      const others = settings.apps.filter(
        (app) => app.name.toLowerCase() !== input.name.toLowerCase(),
      );
      const known = settings.apps.find(
        (app) => app.name.toLowerCase() === input.name.toLowerCase(),
      );
      return {
        ...settings,
        apps: [
          ...others,
          {
            addedAt: known?.addedAt ?? getCurrentDate(),
            bundleId: known?.bundleId,
            level: input.level,
            name: known?.name ?? input.name,
          },
        ],
      };
    });
    recordAction({
      app: input.name,
      did: DID_OF_LEVEL[input.level],
      kind: "permission",
    });
    return view(updated, context);
  });

/**
 * Sets whether every chat may have the person's location, exact included,
 * as the row in Settings says.
 * Ask first or Not allowed takes back every yes a chat's card gave.
 */
const setLocation = base
  .input(z.object({ level: LevelSchema }))
  .output(PermissionsViewSchema)
  .handler(async ({ context, input }) => {
    await setLocationLevel(input.level, { exact: true });
    recordAction({
      kind: "setting",
      name: "Your location",
      value: PERMISSION_LEVEL_WORDS[input.level],
    });
    return view(await readablePermissionSettings(), context);
  });

/** Removes an app's rule, so the agent asks about it again. */
const removeApp = base
  .input(z.object({ name: z.string() }))
  .output(PermissionsViewSchema)
  .handler(async ({ context, input }) => {
    const updated = await updatePermissionSettings((settings) => ({
      ...settings,
      apps: settings.apps.filter(
        (app) => app.name.toLowerCase() !== input.name.toLowerCase(),
      ),
    }));
    recordAction({ app: input.name, did: "removed", kind: "permission" });
    return view(updated, context);
  });

/**
 * The person's answer to a card, from any device the chat is open on:
 * allowed in this chat, allowed always, or not now, which the chat keeps
 * whoever asked. On the computer the card belongs to it is taken at once,
 * after any answer another device gave first, which wins; every session that
 * asked is woken with it, or hears it at its next step if its turn is still
 * going. On macOS a folder or app allowed is asked of macOS first, which is
 * when the system's own prompt for it comes up, and the call settles once
 * that is answered; one the system refuses keeps its card, `macos-refused`,
 * until `retry` gets in or the person declines. On any other device the
 * answer is recorded for that computer to take (`drive-asks.ts`).
 */
const answer = base
  .input(
    z.object({
      askId: z.string(),
      decision: PermissionDecisionSchema,
      /** A yes to the whole home folder, on a card asking for one file in it. */
      home: z.boolean().optional(),
      id: ChatIdSchema,
      /** A no for every chat on this computer, from the card's remember box. */
      never: z.boolean().optional(),
    }),
  )
  .output(z.void())
  .handler(async ({ context, input }) => {
    await answerAsk(
      input.id,
      input.askId,
      input.decision,
      context.services,
      input.home,
      input.never,
    );
  });

/**
 * Asks macOS again about a folder or app it refused, after the person
 * picked the folder in the system's panel or allowed it in System Settings,
 * or waits out the prompt a card that is `macos-asking` stands for, and
 * wakes the askers with the yes they gave once the app gets in. Only the
 * computer the card belongs to can.
 */
const retry = base
  .input(z.object({ askId: z.string(), id: ChatIdSchema }))
  .output(z.void())
  .handler(async ({ context, input }) => {
    await retryAsk(input.id, input.askId, context.services);
  });

/**
 * Lets the programs Windows' ransomware protection blocked, and the app
 * itself, through it, behind Windows' own prompt for an administrator's
 * yes, then wakes the askers to try again. A prompt the person declines
 * leaves the card as it was.
 */
const allowThroughProtectionRoute = base
  .input(z.object({ askId: z.string(), id: ChatIdSchema }))
  .output(z.object({ outcome: z.enum(["allowed", "canceled", "failed"]) }))
  .handler(async ({ context, input }) => {
    const ask = await ownWaitingAsk(input.id, input.askId);
    if (
      ask.stage.is !== "waiting" ||
      ask.stage.on !== "windows-blocked" ||
      process.platform !== "win32"
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "That request isn't waiting on ransomware protection.",
      });
    }
    const outcome = await allowThroughProtection([
      ...new Set([...(ask.programs ?? []), appExecPath()]),
    ]);
    if (outcome === "allowed") {
      await retryAsk(input.id, input.askId, context.services);
    }
    return { outcome };
  });

/**
 * Says not now to every permission card the chat has open that this
 * device can answer: every one of this computer's, and another computer's
 * that need not be answered on its own screen. The cards asking the person
 * to choose files, stacked with them, are skipped as each one's Skip
 * would (`dismissAsk`).
 */
const declineAll = base
  .input(z.object({ id: ChatIdSchema }))
  .output(z.void())
  .handler(async ({ context, input }) => {
    const device = thisDevice();
    const states = (await chatAskStates(input.id)).filter(
      (state) => state.live,
    );
    const asks = states.filter(
      (state) =>
        state.ask.kind === "permission" &&
        (state.ask.device === device || answerableElsewhere(state)),
    );
    const picks = states.filter((state) => state.ask.kind === "pick");
    await Promise.all([
      ...asks.map(({ ask }) =>
        answerAsk(input.id, ask.id, "declined", context.services),
      ),
      ...picks.map(({ ask }) => dismissAsk(input.id, ask.id)),
    ]);
  });

/**
 * Lets go of a permission card this device cannot answer, another
 * computer's waiting there (`dismissAsk`), so no card is left up with
 * nothing to press; and a card asking the person to choose files, whose
 * Skip it is.
 */
const dismiss = base
  .input(z.object({ askId: z.string(), id: ChatIdSchema }))
  .output(z.void())
  .handler(async ({ input }) => {
    await dismissAsk(input.id, input.askId);
  });

export const permissions = {
  allowThroughProtection: allowThroughProtectionRoute,
  answer,
  cloudFolders,
  declineAll,
  dismiss,
  events: { changed },
  macos,
  missingFolders,
  retry,
  get,
  removeApp,
  reset,
  setApp,
  removeFolder,
  setFolder,
  setPlace,
  setDangerouslyAllowEveryFolder,
  setLocation,
};
