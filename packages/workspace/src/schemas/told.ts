import { z } from "zod";

import { DeviceIdSchema } from "./device-id";

/**
 * What a session's model was brought up to about things that change under a
 * chat: carried by the note that told it, or by the baseline for the picture
 * the session began with, so "what it was last told" is read from its own
 * history (`lib/last-told.ts`).
 */

/**
 * One of an app's further connections (`lib/apps/app-ways.ts`) as a chat's
 * agent was told of it, read on its app's `device`.
 */
const ToldWaySchema = z.object({
  /** Whom it is signed in as on `device`, when that is named. */
  account: z.string().optional(),
  /** On the service's API, where one without it is on a server's tools. */
  api: z.literal(true).optional(),
  connected: z.boolean(),
});

export type ToldWay = z.output<typeof ToldWaySchema>;

/**
 * The workspace's apps as a chat's agent was told of them, by id. An app's
 * folder is the workspace's, the same on every computer, but its connection
 * is one computer's (its key or sign-in and its connection record stay
 * there), so `connected` names the computer it was read on.
 */
export const ToldAppsSchema = z.record(
  z.string(),
  z.object({
    /**
     * Whom it is signed in as on `device`, when that is named. An entry with
     * none is one not named or written before this was recorded, so nothing is
     * concluded from it.
     */
    account: z.string().optional(),
    connected: z.boolean(),
    /**
     * The device `connected` was read on. Another device's, or none (an entry
     * written before this was recorded), says nothing about this computer's
     * connections, which are then told whole rather than as changes.
     */
    device: DeviceIdSchema.optional(),
    /** What its folder held (`folder-fingerprint.ts`). */
    fingerprint: z.string(),
    name: z.string(),
    /** Where the app's own sign-in went through, as the app event tells it. */
    signedInFrom: z.enum(["app", "external"]).optional(),
    /**
     * Its further connections, by id (`api` for `asana.api`): a field of the
     * app's, since a build that knows none reads an entry of its own as an
     * app that was removed. None where the agent was told of none.
     */
    ways: z.record(z.string(), ToldWaySchema).optional(),
    web: z.string().optional(),
  }),
);

export type ToldApps = z.output<typeof ToldAppsSchema>;

/**
 * The folders granted in the chat the session was told it reaches, by path.
 * A grant is one computer's (`permissions.json`), so `device` names the
 * computer whose grant was told: only that computer can take it back. None
 * on an entry written before this was recorded, which no computer claims.
 */
export const ToldFoldersSchema = z.array(
  z.object({ device: DeviceIdSchema.optional(), path: z.string() }),
);

export type ToldFolders = z.output<typeof ToldFoldersSchema>;

/**
 * A fingerprint per item: a memory by its name (`memoryDigests`), a skill by
 * `skill:<name>` (`setup-news.ts`).
 */
export const ToldDigestsSchema = z.record(z.string(), z.string());

export type ToldDigests = z.output<typeof ToldDigestsSchema>;
