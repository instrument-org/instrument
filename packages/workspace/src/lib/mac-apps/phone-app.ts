import { z } from "zod";

import { defineTool, type MacAppDefinition } from "./tool";

const DEFAULT_LIMIT = 50;

/** How the notes a read has are said beside what the limit cut. */
const noted = (notes: string[]) =>
  notes.length === 0 ? {} : { missed: notes.join(" ") };

/** The whole list's reach, which every answer carries. */
const ListSchema = z.object({
  calls: z.number(),
  newest: z.string().nullable(),
  oldest: z.string().nullable(),
});

const TotalsSchema = z.object({
  calls: z.number(),
  incoming: z.number(),
  missed: z.number(),
  outgoing: z.number(),
  seconds: z.number(),
});

const Limit = z
  .int()
  .positive()
  .optional()
  .meta({ description: `At most this many, ${DEFAULT_LIMIT} by default.` });

const Seconds = z.int().nonnegative().optional();

/** What both tools narrow the list by. */
const SEARCH = {
  direction: z.enum(["incoming", "outgoing"]).optional(),
  from: z.string().min(1).optional().meta({
    description: "Only from this date on, as 2026-10-06 or 2026-10-06T14:30.",
  }),
  max_seconds: Seconds.meta({
    description: "Only calls this long or shorter.",
  }),
  min_seconds: Seconds.meta({ description: "Only calls this long or longer." }),
  missed: z.boolean().optional().meta({
    description:
      "Only missed calls, incoming ones nobody answered, or with false all the others.",
  }),
  service: z.string().min(1).optional().meta({
    description:
      "Only calls made on this: Phone, FaceTime, or part of another app's id.",
  }),
  to: z
    .string()
    .min(1)
    .optional()
    .meta({ description: "The last day, included." }),
  with: z.string().min(1).optional().meta({
    description:
      "Only calls with this person, by their name in the list or by a phone number or email.",
  }),
};

/** What the agent has to know of the list whichever tool it reads it with. */
const LIST_LINE =
  "list is how many calls the whole list has and the dates of its oldest and newest: it isn't every call the person ever made, so say how far back it goes when they ask for a total or for something older.";

export const PHONE_APP: MacAppDefinition = {
  about:
    "The call list on this Mac, as Phone shows it (FaceTime on macOS 15 and earlier): who called, who was called, when and for how long, with an iPhone's calls where they sync to this Mac. It only reads that list and can't place, answer or delete a call. A call whose name is null has only a number: where the Contacts app (apple-contacts) is connected, its search_contacts finds whose it is.",
  bundleId: "com.apple.mobilephone",
  name: "Phone",
  server: "apple-phone",
  through: "script",
  tools: [
    defineTool({
      description: `Calls, newest first: each its date, direction, whether it was missed, the person's name and number, its length in seconds, and the service it was made on. ${LIST_LINE}`,
      input: { ...SEARCH, limit: Limit },
      limited: { default: DEFAULT_LIMIT, list: "calls" },
      name: "find_calls",
      output: {
        calls: z.array(
          z.object({
            date: z.string(),
            direction: z.enum(["incoming", "outgoing"]).nullable(),
            missed: z.boolean().nullable(),
            name: z.string().nullable(),
            number: z.string().nullable(),
            seconds: z.number().nullable(),
            service: z.string().nullable(),
          }),
        ),
        list: ListSchema,
      },
      reachesApp: false,
      readOnly: true,
      run: ({ limit: _, ...search }, { backend }) => {
        const { calls, coverage, notes } = backend.callList.findCalls(
          backend.callHistoryDatabase,
          search,
        );
        return Promise.resolve({
          ...noted(notes),
          structured: { calls, list: coverage },
          total: calls.length,
        });
      },
    }),
    defineTool({
      description: `How many calls match and how long they lasted together, in seconds, with incoming, outgoing and missed counted apart: all of them in total, and in groups by person, day, month, weekday, hour or service. Use it for any count or total rather than adding up find_calls. ${LIST_LINE}`,
      input: {
        ...SEARCH,
        by: z
          .enum(["person", "day", "month", "weekday", "hour", "service"])
          .optional(),
        limit: Limit.meta({
          description: `At most this many groups, ${DEFAULT_LIMIT} by default. The total has every call either way.`,
        }),
      },
      limited: { default: DEFAULT_LIMIT, list: "groups" },
      name: "total_calls",
      output: {
        groups: z.array(
          TotalsSchema.extend({
            group: z.string(),
            number: z.string().nullable().optional(),
          }),
        ),
        list: ListSchema,
        total: TotalsSchema,
      },
      reachesApp: false,
      readOnly: true,
      run: ({ limit: _, ...search }, { backend }) => {
        const { coverage, groups, notes, total } = backend.callList.totalCalls(
          backend.callHistoryDatabase,
          search,
        );
        return Promise.resolve({
          ...noted(notes),
          structured: { groups, list: coverage, total },
          total: groups.length,
        });
      },
    }),
  ],
};
