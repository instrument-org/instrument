import { type ChatId, type DeviceId } from "@instrument-org/workspace/electron";
import { powerMonitor } from "electron";

import { createScopedLogger } from "./electron-logger";
import { saveNotice } from "./mac-native";

const log = createScopedLogger("phoneNotices");

/** How long without a key or the pointer before the person counts as away from this computer. */
const AWAY_AFTER_SECONDS = 2 * 60;

/**
 * How many notices a computer keeps in the person's CloudKit database. Each
 * is written over the oldest, so their words never pile up there and nothing
 * has to be deleted. A phone is told as one is saved, so writing over it
 * later takes nothing back.
 */
const KEPT_NOTICES = 50;

export type PhoneNotice = {
  body: string;
  chat: ChatId;
  /** Whether a turn ended or the chat waits on the person. */
  kind: "done" | "needs-you";
  title: string;
};

/**
 * Whether the phone is told of a chat's news: when the person sent the turn
 * from another device, and otherwise when they are not at this computer,
 * whose own notification reaches them here.
 */
export function shouldTellPhone({
  askedElsewhere,
  idleState,
}: {
  askedElsewhere: boolean;
  idleState: "active" | "idle" | "locked" | "unknown";
}): boolean {
  return askedElsewhere || idleState === "idle" || idleState === "locked";
}

/** The record a computer's nth notice is saved as. */
function noticeRecordName(device: DeviceId, count: number): string {
  return `${device}-${count % KEPT_NOTICES}`;
}

/**
 * Tells the person's phone of a chat's news through their own iCloud
 * (`cloudkit/notice.m`), once a phone uses the workspace. Works only on a Mac
 * and in a build signed for CloudKit; anywhere else the first save says so
 * and none is tried again.
 */
export function createPhoneNotices({
  deviceId,
  whenPhone,
}: {
  deviceId: DeviceId;
  /** Answers true once a phone has used the open workspace. */
  whenPhone: () => Promise<boolean>;
}) {
  let ready = false;
  // Begins anywhere, so an app opened often does not write over the same few.
  let count = Math.floor(Math.random() * KEPT_NOTICES);

  if (process.platform === "darwin") {
    void whenPhone().then((found) => {
      ready = found;
    });
  }

  return {
    async send({ body, chat, kind, title }: PhoneNotice): Promise<void> {
      count += 1;
      const sentAt = Date.now();
      try {
        const answer = await saveNotice(noticeRecordName(deviceId, count), {
          body,
          chat,
          device: deviceId,
          kind,
          title,
        });
        if ("unavailable" in answer) {
          ready = false;
          log.info("This build can't tell a phone of a chat");
        } else if ("error" in answer) {
          log.warn(`Could not tell the phone of a chat: ${answer.error}`);
        } else {
          log.info(`Told the phone (${kind}) in ${Date.now() - sentAt} ms`);
        }
      } catch (error) {
        log.warn("Could not tell the phone of a chat", error);
      }
    },
    wanted(askedElsewhere: boolean): boolean {
      return (
        ready &&
        shouldTellPhone({
          askedElsewhere,
          idleState: powerMonitor.getSystemIdleState(AWAY_AFTER_SECONDS),
        })
      );
    },
  };
}
