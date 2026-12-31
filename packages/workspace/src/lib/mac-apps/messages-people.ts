import { foldText } from "@instrument-org/shared/name-match";
import { z } from "zod";

import { ContactSchema } from "./helper-apps";
import { type ToolContext, ToolRefusal } from "./tool";

/**
 * Who a handle in Messages is, from Contacts. Messages knows people only by
 * phone number and email, so names come from the person's contacts, read
 * through the helper only where Instrument is already allowed into them:
 * reading Messages never raises Contacts' own prompt.
 */

/** A tag Messages puts after some numbers, as `+15551234567(smsft)`. */
export const HANDLE_TAG = /\([a-z_]+\)$/;

/** Spelled as a phone number: digits, with `+`, spaces, dashes, dots or parentheses. */
const isPhoneSpelling = (text: string) =>
  /^[+\d\s().-]+$/.test(text) && /\d/.test(text);

/**
 * A handle as it compares: an email by its lowercase spelling, a phone
 * number or short code by its digits with any leading trunk 0 dropped, and
 * anything else as it is.
 */
export function handleKey(handle: string): string {
  const trimmed = handle.trim().toLowerCase().replace(HANDLE_TAG, "");
  if (trimmed.includes("@") || !isPhoneSpelling(trimmed)) {
    return trimmed;
  }
  const digits = trimmed.replace(/\D/g, "");
  return digits.replace(/^0+/, "") || digits;
}

/**
 * Whether two handle keys are one person: the same key, or phone numbers
 * where one, of seven digits or more, ends the other, so `06 12 34 56 78`
 * is `+33 6 12 34 56 78` and `(615) 555-0100` is `+1 615 555 0100`. A short
 * code matches only itself.
 */
export function sameHandle(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }
  if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) {
    return false;
  }
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length >= 7 && longer.endsWith(shorter);
}

/** Whether what the agent wrote is a phone number, short code or email rather than a name. */
export function isHandleSpelling(text: string): boolean {
  return text.includes("@") || isPhoneSpelling(text.trim());
}

export type People =
  | {
      available: true;
      contacts: { handles: string[]; name: string; nickname: null | string }[];
    }
  | { available: false; why: string };

const AccessSchema = z.object({ status: z.string() });

/** The person's contacts by their handles, or why there are none to read. */
export async function readPeople(context: ToolContext): Promise<People> {
  const { helper } = context.backend;
  const unavailable = (status: string): People => ({
    available: false,
    why: `Contacts is ${status} for Instrument, so people show as phone numbers and emails. Connecting Contacts (apple-contacts) lets macOS ask the person.`,
  });
  if (helper === undefined) {
    return unavailable("out of reach in this build");
  }
  const access = await helper(["access", "contacts"], context.signal);
  const status =
    access.exitCode === 0
      ? AccessSchema.safeParse(JSON.parse(access.stdout)).data?.status
      : undefined;
  if (status !== "allowed") {
    return unavailable(
      status === "not-asked" ? "not set up" : (status ?? "unreadable"),
    );
  }
  const listed = await helper(["contacts"], context.signal);
  if (listed.exitCode !== 0) {
    return unavailable("unreadable");
  }
  const contacts = z
    .array(
      ContactSchema.pick({
        emails: true,
        name: true,
        nickname: true,
        phones: true,
      }),
    )
    .parse(JSON.parse(listed.stdout));
  return {
    available: true,
    contacts: contacts.map((contact) => ({
      handles: [...contact.phones, ...contact.emails].map(({ value }) =>
        handleKey(value),
      ),
      name: contact.name,
      nickname: contact.nickname,
    })),
  };
}

/** A handle's name in the person's contacts, or null. */
export function nameOf(people: People, handle: string): null | string {
  if (!people.available) {
    return null;
  }
  const key = handleKey(handle);
  return (
    people.contacts.find((contact) =>
      contact.handles.some((each) => sameHandle(each, key)),
    )?.name ?? null
  );
}

/**
 * The handle keys `with` stands for: itself where it is a phone number, a
 * short code or an email, else every handle of each contact whose name or nickname has all
 * its words. A name with Contacts out of reach, or one no contact has, is a
 * refusal saying so.
 */
export function handleKeysFor(people: People, named: string): string[] {
  if (isHandleSpelling(named)) {
    return [handleKey(named)];
  }
  if (!people.available) {
    throw new ToolRefusal(
      `"${named}" is a name, and ${people.why.charAt(0).toLowerCase()}${people.why.slice(1)} Pass their phone number or email instead, or ask the person to connect Contacts.`,
    );
  }
  const words = foldText(named).split(/\s+/).filter(Boolean);
  const keys = people.contacts
    .filter((contact) => {
      const text = foldText(`${contact.name} ${contact.nickname ?? ""}`);
      return words.every((word) => text.includes(word));
    })
    .flatMap((contact) => contact.handles);
  if (keys.length === 0) {
    throw new ToolRefusal(
      `no contact is named "${named}". search_contacts in apple-contacts finds people by part of a name; or pass a phone number or email.`,
    );
  }
  return [...new Set(keys)];
}
