import { decodeTime, monotonicFactory } from "ulid";
import { z } from "zod";

const ulid = monotonicFactory();

/**
 * The time of the newest message id read from another device that a new
 * message has to sort after (`StoreId.noteMessageRead`), in milliseconds.
 */
let messageFloor = 0;

/**
 * How far ahead of this clock a read id may be and still set the floor:
 * the ten minutes another computer waits for an answer to a turn it asked
 * (`GIVE_UP_MS`). One further ahead is a clock set wrong, which would pin
 * every id minted here to its time.
 */
const MAX_AHEAD_MS = 10 * 60 * 1000;

const PREFIXES = {
  message: "msg_",
  part: "prt_",
  session: "ses_",
  tab: "tab_",
} as const;

// via https://github.com/colinhacks/zod/blob/2c333e268c316deef829c736b8c46ec95ee03e39/packages/zod/src/v4/core/regexes.ts#L3
const ULID_PATTERN = "[0-9A-HJKMNP-TV-Z]{26}";
const ULID_REGEX = new RegExp(`^${ULID_PATTERN}$`, "i");

/** A session id as it is minted and written: the prefix, then an uppercase ULID. */
export const SESSION_ID_PATTERN = `${PREFIXES.session}${ULID_PATTERN}`;

function createIdSchema<T extends string>(prefix: string, brandName: T) {
  return z
    .string()
    .startsWith(prefix)
    .check((ctx) => {
      const withoutPrefix = ctx.value.slice(prefix.length);
      if (!ULID_REGEX.test(withoutPrefix)) {
        ctx.issues.push({
          code: "custom",
          input: ctx.value,
          message: "Must be a valid ULID after prefix",
        });
      }
    })
    .brand(brandName);
}

export namespace StoreId {
  export const SessionSchema = createIdSchema(PREFIXES.session, "SessionId");
  export type Session = z.output<typeof SessionSchema>;

  export const MessageSchema = createIdSchema(
    PREFIXES.message,
    "SessionMessageId",
  );
  export type Message = z.output<typeof MessageSchema>;

  export const PartSchema = createIdSchema(
    PREFIXES.part,
    "SessionMessagePartId",
  );
  export type Part = z.output<typeof PartSchema>;

  /** A tab of the window: a page, a folder, a file, any screen it shows. */
  export const TabSchema = createIdSchema(PREFIXES.tab, "WindowTabId");
  export type Tab = z.output<typeof TabSchema>;

  export const ToolCallSchema = z.string().brand("ToolCallId");
  export type ToolCall = z.output<typeof ToolCallSchema>;

  /**
   * A message id minted here sorts after every one `noteMessageRead` was
   * given, whatever this clock says: messages are ordered by id, and a
   * computer whose clock is behind would otherwise put its reply above the
   * message another computer wrote for it to answer.
   */
  export function newMessageId() {
    return StoreId.MessageSchema.parse(
      `${PREFIXES.message}${ulid(Math.max(Date.now(), messageFloor + 1))}`,
    );
  }

  /**
   * Has every message id minted from now on sort after `id`, unless its
   * time is more than `MAX_AHEAD_MS` ahead of this clock, which is logged
   * and passed over.
   */
  export function noteMessageRead(id: Message) {
    const time = decodeTime(id.slice(PREFIXES.message.length));
    if (time - Date.now() > MAX_AHEAD_MS) {
      console.warn(
        `Message ${id} is dated ${new Date(time).toISOString()}, too far ahead of this clock to sort after`,
      );
      return;
    }
    messageFloor = Math.max(messageFloor, time);
  }

  export function newPartId() {
    return StoreId.PartSchema.parse(`${PREFIXES.part}${ulid()}`);
  }

  export function newSessionId() {
    return StoreId.SessionSchema.parse(`${PREFIXES.session}${ulid()}`);
  }

  export function newTabId() {
    return StoreId.TabSchema.parse(`${PREFIXES.tab}${ulid()}`);
  }
}
