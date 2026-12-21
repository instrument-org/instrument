import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import path from "node:path";
import { z } from "zod";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { WINDOW_ID } from "../../schemas/window-id";
import { getCurrentDate } from "../get-current-date";
import { readJsonRecord, updateJsonRecord } from "../json-record-file";
import { recordChanged } from "../record-changes";
import { wasPrivateChat } from "../record-folders";
import { workspaceMachineDir } from "../workspace-machine-dir";
import { type Level, LevelSchema } from "./places";

/**
 * Whether the agent may have the person's approximate location: the level
 * Settings › Permissions sets for every chat, and each chat's own answer on
 * the card. Kept in `permissions.json` under a top-level `location` key of
 * its own, which a build that predates it parses the file without and
 * carries forward on every write (`json-record-file.ts`), so nothing it
 * writes takes the answers away.
 */

/** One chat's answer on the card: allowed there, or not now. */
const ChatAnswerSchema = z.object({
  answer: z.enum(["allowed", "declined"]),
  at: z.coerce.date(),
});

/**
 * The `location` key as read: a level that will not parse reads as Ask
 * first, and a chat's answer that will not parse costs that chat alone.
 */
const LocationPermissionsSchema = z
  .object({
    chats: z
      .record(z.string(), z.unknown())
      .catch({})
      .default({})
      .transform((chats) =>
        Object.fromEntries(
          Object.entries(chats).flatMap(([chatId, raw]) => {
            const read = ChatAnswerSchema.safeParse(raw);
            return read.success ? [[chatId, read.data] as const] : [];
          }),
        ),
      ),
    level: LevelSchema.catch("ask").default("ask"),
  })
  .catch({ chats: {}, level: "ask" });

export type LocationPermissions = z.output<typeof LocationPermissionsSchema>;

/** `permissions.json` in this computer's folder for the workspace, which `rules.ts` keeps the rest of. */
function permissionsFile(): string {
  return path.join(
    workspaceMachineDir(),
    WORKSPACE_MACHINE_ENTRIES.permissions,
  );
}

/** The `location` key of a `permissions.json` record, read leniently. */
function locationPermissionsOf(record: unknown): LocationPermissions {
  const location =
    typeof record === "object" && record !== null && "location" in record
      ? record.location
      : undefined;
  return LocationPermissionsSchema.parse(location ?? {});
}

export async function readLocationPermissions(): Promise<LocationPermissions> {
  const read = await readJsonRecord(permissionsFile());
  return locationPermissionsOf(read.kind === "read" ? read.record : {});
}

/**
 * Changes the `location` key alone, leaving every other key of the file as
 * it was, and says a change to each chat whose answer moved, so its card and
 * its notes are read again.
 */
async function updateLocationPermissions(
  change: (held: LocationPermissions) => LocationPermissions,
): Promise<LocationPermissions> {
  let before: LocationPermissions = { chats: {}, level: "ask" };
  let after = before;
  await updateJsonRecord(permissionsFile(), (record) => {
    before = locationPermissionsOf(record);
    after = change(before);
    return {
      location: {
        chats: Object.fromEntries(
          Object.entries(after.chats).map(([chatId, held]) => [
            chatId,
            { answer: held.answer, at: held.at.toISOString() },
          ]),
        ),
        level: after.level,
      },
    };
  });
  const moved = new Set([
    ...Object.keys(before.chats),
    ...Object.keys(after.chats),
  ]);
  for (const chatId of moved) {
    if (before.chats[chatId]?.answer === after.chats[chatId]?.answer) {
      continue;
    }
    const chat = ChatIdSchema.safeParse(chatId);
    if (chat.success) {
      recordChanged(chat.data, "settings");
    }
  }
  return after;
}

/**
 * How far the agent may have the location in this chat: Not allowed in
 * Settings refuses in every chat, Allowed there gives it in every chat,
 * and otherwise the chat's own answer decides, asking first where it has
 * none. An Allowed in Settings outranks a chat's earlier not now, as an
 * app's Always allow does.
 */
function locationLevelOf(
  held: LocationPermissions,
  chatId: ChatId,
): { declinedHere: boolean; level: Level } {
  const answer = chatId === WINDOW_ID ? undefined : held.chats[chatId]?.answer;
  if (held.level === "never") {
    return { declinedHere: false, level: "never" };
  }
  if (held.level === "allow") {
    return { declinedHere: false, level: "allow" };
  }
  if (answer === "allowed") {
    return { declinedHere: false, level: "allow" };
  }
  if (answer === "declined") {
    return { declinedHere: true, level: "never" };
  }
  return { declinedHere: false, level: "ask" };
}

export async function locationLevel(
  chatId: ChatId,
): Promise<{ declinedHere: boolean; level: Level }> {
  const held = await readLocationPermissions();
  const privateAnswer = privateLocationAnswers.get(chatId);
  return locationLevelOf(
    privateAnswer === undefined
      ? held
      : { ...held, chats: { ...held.chats, [chatId]: privateAnswer } },
    chatId,
  );
}

/**
 * Each private chat's answer on its card, kept in memory alone, as its
 * folder grants are.
 */
const privateLocationAnswers = new Map<
  string,
  LocationPermissions["chats"][string]
>();

/** Keeps a chat's answer on the card. */
export async function answerLocationInChat(
  chatId: ChatId,
  answer: "allowed" | "declined",
): Promise<void> {
  if (wasPrivateChat(chatId)) {
    privateLocationAnswers.set(chatId, { answer, at: getCurrentDate() });
    recordChanged(chatId, "settings");
    return;
  }
  await updateLocationPermissions((held) => ({
    ...held,
    chats: { ...held.chats, [chatId]: { answer, at: getCurrentDate() } },
  }));
}

/**
 * Sets the level every chat meets. Ask first or Not allowed takes back every
 * yes a chat's card gave, so the next lookup asks or refuses; a chat's not
 * now stays, so it is not asked again there.
 */
export async function setLocationLevel(level: Level): Promise<void> {
  await updateLocationPermissions((held) => ({
    chats:
      level === "allow"
        ? held.chats
        : Object.fromEntries(
            Object.entries(held.chats).filter(
              ([, each]) => each.answer !== "allowed",
            ),
          ),
    level,
  }));
}

/** Forgets one chat's answer, for a chat that has been deleted. */
export async function forgetChatLocation(chatId: string): Promise<void> {
  if (privateLocationAnswers.delete(chatId)) {
    return;
  }
  const held = await readLocationPermissions();
  if (held.chats[chatId] === undefined) {
    return;
  }
  await updateLocationPermissions((now) => {
    const { [chatId]: _taken, ...rest } = now.chats;
    return { ...now, chats: rest };
  });
}

/** Every answer as a new install has it: Ask first, and no chat answered. */
export async function resetLocationPermissions(): Promise<void> {
  await updateLocationPermissions(() => ({ chats: {}, level: "ask" }));
}
