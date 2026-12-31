import { z } from "zod";

import { isoWithOffset } from "./apple-dates";
import {
  defineTool,
  helperFlags,
  type MacAppDefinition,
  type ToolContext,
  ToolRefusal,
  runHelper,
} from "./tool";

const DATE_WORDS =
  "today, tomorrow, yesterday, 2026-10-06, or 2026-10-06T14:30 in local time (a Z or an offset also works)";

const Limit = z
  .int()
  .positive()
  .optional()
  .meta({ description: "At most this many, the first ones." });

const Account = z.string().min(1).optional().meta({
  description:
    "The account the calendar or list is in, when two accounts share its name.",
});

const CalendarSchema = z.object({
  account: z.string(),
  id: z.string(),
  name: z.string(),
  writable: z.boolean(),
});

const REPEAT_WORDS =
  "FREQ=WEEKLY;BYDAY=MO,WE or FREQ=MONTHLY;BYDAY=-1FR, with INTERVAL, UNTIL or COUNT";

const EventSchema = z.object({
  allDay: z.boolean(),
  attendees: z.array(
    z.object({ email: z.string().nullable(), name: z.string().nullable() }),
  ),
  calendar: z.string(),
  end: z.string().nullable(),
  id: z.string(),
  link: z.string().nullable(),
  location: z.string().nullable(),
  notes: z.string().nullable(),
  repeat: z.string().optional(),
  repeats: z.boolean(),
  start: z.string().nullable(),
  title: z.string(),
  url: z.string().nullable(),
});

const ReminderListSchema = CalendarSchema.extend({
  sections: z.array(z.string()).optional(),
});

/** A reminder; the optional fields are left out of one that has none. */
const ReminderSchema = z.object({
  completed: z.boolean(),
  completedAt: z.string().optional(),
  due: z.string().nullable(),
  early: z.string().optional(),
  flagged: z.boolean().optional(),
  id: z.string(),
  images: z.int().optional().meta({ description: "How many it has." }),
  link: z.string().nullable(),
  list: z.string(),
  location: z
    .object({ address: z.string(), radius: z.number(), when: z.string() })
    .optional(),
  notes: z.string().nullable(),
  parent: z
    .string()
    .optional()
    .meta({ description: "The id of the reminder it is a subtask of." }),
  partial: z.boolean().optional().meta({
    description:
      "True when its urgent, flagged, tags, urls, images, early, parent and section couldn't be read.",
  }),
  priority: z.enum(["high", "medium", "low"]).nullable(),
  repeat: z.string().optional(),
  section: z.string().optional(),
  tags: z.array(z.string()).optional(),
  title: z.string(),
  urgent: z.boolean().optional(),
  urls: z.array(z.string()).optional(),
});

const LabeledSchema = z.object({ label: z.string(), value: z.string() });

export const ContactSchema = z.object({
  addresses: z.array(LabeledSchema),
  birthday: z.string().nullable(),
  emails: z.array(LabeledSchema),
  id: z.string(),
  jobTitle: z.string().nullable(),
  link: z.string().nullable(),
  name: z.string(),
  nickname: z.string().nullable(),
  organization: z.string().nullable(),
  phones: z.array(LabeledSchema),
});

const GroupSchema = z.object({
  count: z.int(),
  id: z.string(),
  link: z.string().nullable(),
  name: z.string(),
});

/** The day on this Mac a date with a time falls on; undefined for a day named or written alone, or what isn't a date. */
function dayOfTime(text = ""): string | undefined {
  const date = new Date(text);
  return text.includes(":") && !Number.isNaN(date.getTime())
    ? isoWithOffset(date).slice(0, "2026-10-06".length)
    : undefined;
}

/** What a delete answers: the item's title or name, and the id it went by. */
const DeletedSchema = z.object({ deleted: z.string(), id: z.string() });

const Id = (what: string) =>
  z
    .string()
    .min(1)
    .meta({ description: `The ${what}'s id, as listed.` });

/** A field a change sets, or clears when empty. */
const Clearable = z
  .string()
  .optional()
  .meta({ description: "Empty clears it." });

const Span = z.enum(["this", "future"]).optional().meta({
  description:
    "For a repeating event: this one only (the default), or this one and every one after it.",
});

const LabeledInput = z
  .array(
    z.object({
      label: z.string().optional().meta({
        description: "home, work, mobile, iPhone, main, other, or any word.",
      }),
      value: z.string().min(1),
    }),
  )
  .optional()
  .meta({ description: "Replaces every one the card has." });

const ContactFields = {
  birthday: z.string().optional().meta({
    description: "1990-04-12, or 04-12 without a year. Empty clears it.",
  }),
  emails: LabeledInput,
  family_name: z.string().optional(),
  given_name: z.string().optional(),
  job_title: z.string().optional(),
  nickname: z.string().optional(),
  organization: z.string().optional(),
  phones: LabeledInput,
};

/** The helper's flags for a contact's fields, its lists as JSON. */
function contactFlags({
  birthday,
  emails,
  family_name,
  given_name,
  job_title,
  phones,
  ...rest
}: z.output<z.ZodObject<typeof ContactFields>>): string[] {
  return helperFlags({
    ...rest,
    // Without a year, a birthday reads --04-12, which the helper takes for a flag.
    birthday: birthday?.replace(/^--/, ""),
    emails: emails && JSON.stringify(emails),
    "family-name": family_name,
    "given-name": given_name,
    "job-title": job_title,
    phones: phones && JSON.stringify(phones),
  });
}

/** A delete: the helper's answer, and a line saying what went. */
async function deleteItem(context: ToolContext, args: string[]) {
  const deleted = await runHelper(context, args, DeletedSchema);
  return { structured: deleted, text: `Deleted "${deleted.deleted}".` };
}

/** Adds or takes people out of a group, by their ids. */
async function changeGroup(
  context: ToolContext,
  command: "add-to-group" | "remove-from-group",
  { group, ids }: { group: string; ids: string[] },
) {
  return {
    structured: {
      group: await runHelper(
        context,
        [command, ...helperFlags({ group, ids: ids.join(",") })],
        GroupSchema,
      ),
    },
  };
}

const GroupMembers = {
  group: z.string().min(1).meta({
    description: "The group's name, or its id when two share the name.",
  }),
  ids: z.array(z.string().min(1)).min(1),
};

export const CALENDAR_APP: MacAppDefinition = {
  about:
    "Calendar on this Mac, with every calendar added to it, Google and Exchange ones included.",
  bundleId: "com.apple.iCal",
  name: "Calendar",
  server: "apple-calendar",
  through: "helper",
  tools: [
    defineTool({
      description:
        "Every calendar, with its account, whether it takes new events, and its id, which any calendar input takes in place of the name to tell apart two with one name.",
      input: {},
      name: "list_calendars",
      output: { calendars: z.array(CalendarSchema) },
      readOnly: true,
      run: async (_input, context) => ({
        structured: {
          calendars: await runHelper(
            context,
            ["calendars"],
            z.array(CalendarSchema),
          ),
        },
      }),
    }),
    defineTool({
      description: `Events between two days, earliest first, with their notes, attendees and whether they repeat: today's when no days are given, and with only from, that day's, or what is left of it from a time. A date is ${DATE_WORDS}.`,
      input: {
        account: Account,
        calendar: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "Only this calendar's events." }),
        from: z.string().min(1).optional(),
        limit: Limit,
        search: z.string().min(1).optional().meta({
          description:
            "Only events whose title, location or notes holds every word.",
        }),
        to: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "The last day, included." }),
      },
      limited: { list: "events" },
      name: "list_events",
      output: { events: z.array(EventSchema) },
      readOnly: true,
      run: async (input, context, take) => ({
        structured: {
          events: await runHelper(
            context,
            [
              "events",
              ...helperFlags({
                ...input,
                limit: take,
                to: input.to ?? dayOfTime(input.from),
              }),
            ],
            z.array(EventSchema),
          ),
        },
      }),
    }),
    defineTool({
      description: `Add an event. It lasts an hour unless end says otherwise, and goes in the default calendar unless calendar names another. A start with no time makes an all-day event, whose end is its last day, included. It can't invite people. A date is ${DATE_WORDS}.`,
      input: {
        account: Account,
        calendar: z.string().min(1).optional(),
        end: z.string().min(1).optional(),
        location: z.string().min(1).optional(),
        notes: z.string().min(1).optional(),
        repeat: z
          .string()
          .min(1)
          .optional()
          .meta({
            description: `An iCalendar rule, counted from the start: ${REPEAT_WORDS}.`,
          }),
        start: z.string().min(1),
        title: z.string().min(1),
      },
      name: "add_event",
      output: { event: EventSchema },
      readOnly: false,
      run: async (input, context) => ({
        structured: {
          event: await runHelper(
            context,
            ["add-event", ...helperFlags(input)],
            EventSchema,
          ),
        },
      }),
    }),
    defineTool({
      description: `Change an event: each field given is set, and the rest stay as they are. Moving start keeps its length unless end is given too, and a day with no time keeps its time of day. An all-day event's end is its last day, included. It can't invite people. A date is ${DATE_WORDS}.`,
      input: {
        account: Account,
        all_day: z.boolean().optional(),
        calendar: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "Move it to this calendar." }),
        end: z.string().min(1).optional(),
        id: Id("event"),
        location: Clearable,
        notes: Clearable,
        repeat: z
          .string()
          .optional()
          .meta({
            description: `An iCalendar rule: ${REPEAT_WORDS}. Empty ends the repeat. An event that already repeats takes it with span future.`,
          }),
        span: Span,
        start: z.string().min(1).optional(),
        title: z.string().min(1).optional(),
      },
      name: "update_event",
      output: { event: EventSchema },
      readOnly: false,
      run: async ({ all_day, ...rest }, context) => ({
        structured: {
          event: await runHelper(
            context,
            [
              "update-event",
              ...helperFlags({
                ...rest,
                "all-day": all_day === undefined ? undefined : String(all_day),
              }),
            ],
            EventSchema,
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Delete an event from its calendar, on every device and for everyone the calendar is shared with.",
      input: { id: Id("event"), span: Span },
      name: "delete_event",
      output: DeletedSchema.shape,
      readOnly: false,
      run: (input, context) =>
        deleteItem(context, ["delete-event", ...helperFlags(input)]),
    }),
  ],
};

/**
 * What add_reminder and update_reminder both set, past the title, due, notes
 * and list. An empty string, an empty list of tags and a null location are
 * none, which clears what was there.
 */
const ReminderDetails = {
  early: z
    .string()
    .regex(/^(?:[1-9]\d*(?:m|h|d|w|mo))?$/, "takes 15m, 2h, 1d, 1w or 1mo")
    .optional()
    .meta({
      description:
        "An extra notice this long before the due: 15m, 2h, 1d, 1w or 1mo.",
    }),
  flagged: z.boolean().optional(),
  images: z.array(z.string().min(1)).min(1).optional().meta({
    description:
      "Paths of image files to add, which you have to be able to read. Reminders takes no other kind of file.",
  }),
  location: z
    .strictObject({
      address: z.string().min(1).meta({
        description:
          "A street address, looked up in Apple's maps; the answer has the place found.",
      }),
      radius: z
        .number()
        .positive()
        .optional()
        .meta({ description: "In meters, 100 unless given." }),
      when: z.enum(["arriving", "leaving"]),
    })
    .nullable()
    .optional()
    .meta({ description: "Remind on arriving at a place or leaving it." }),
  parent: z.string().optional().meta({
    description:
      "The id of the reminder to make it a subtask of, in the same list. Subtasks go one level deep.",
  }),
  priority: z.enum(["none", "low", "medium", "high"]).optional().meta({
    description: "The exclamation marks by the title. It sets no alarm.",
  }),
  repeat: z
    .string()
    .optional()
    .meta({
      description: `An iCalendar rule, counted from the due: ${REPEAT_WORDS}. FREQ=HOURLY takes only INTERVAL.`,
    }),
  section: z.string().optional().meta({
    description: "The list's section it goes in, made if there is none.",
  }),
  tags: z
    .array(z.string().regex(/^#?[^\s#]+$/, "a tag is one word, with no spaces"))
    .optional()
    .meta({ description: "All the tags it is to have, each one word." }),
  urgent: z.boolean().optional().meta({
    description:
      "Reminders' Urgent switch, an alarm that rings at the due, which needs a time.",
  }),
  url: z.string().optional().meta({ description: "The link shown on it." }),
};

/** The helper's flags for a reminder's fields. */
function reminderFlags({
  flagged,
  images,
  location,
  remove_images,
  tags,
  urgent,
  ...rest
}: z.output<z.ZodObject<typeof ReminderDetails>> & {
  account?: string | undefined;
  due?: string | undefined;
  id?: string;
  list?: string | undefined;
  notes?: string | undefined;
  remove_images?: boolean | undefined;
  title?: string | undefined;
}) {
  if (images?.some((file) => file.includes("\n"))) {
    throw new ToolRefusal("An image's path can't have a line break.");
  }
  return helperFlags({
    ...rest,
    flagged: flagged === undefined ? undefined : String(flagged),
    images: images?.join("\n"),
    location:
      location === undefined
        ? undefined
        : location === null
          ? ""
          : JSON.stringify(location),
    "remove-images": remove_images,
    tags: tags?.join("\n"),
    urgent: urgent === undefined ? undefined : String(urgent),
  });
}

export const REMINDERS_APP: MacAppDefinition = {
  about:
    "Reminders on this Mac, with every list synced to it, iCloud's included.",
  bundleId: "com.apple.reminders",
  name: "Reminders",
  server: "apple-reminders",
  through: "helper",
  tools: [
    defineTool({
      description:
        "Every reminder list, with its account, sections, whether it takes new reminders, and its id, which any list input takes in place of the name to tell apart two with one name.",
      input: {},
      name: "list_lists",
      output: { lists: z.array(ReminderListSchema) },
      readOnly: true,
      run: async (_input, context) => ({
        structured: {
          lists: await runHelper(
            context,
            ["lists"],
            z.array(ReminderListSchema),
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Add a reminder list, to the default list's account unless account names another.",
      input: {
        account: z.string().min(1).optional(),
        name: z.string().min(1),
      },
      name: "add_list",
      output: { list: ReminderListSchema },
      readOnly: false,
      run: async (input, context) => ({
        structured: {
          list: await runHelper(
            context,
            ["add-list", ...helperFlags(input)],
            ReminderListSchema,
          ),
        },
      }),
    }),
    defineTool({
      description: "Rename a reminder list.",
      input: {
        account: Account,
        list: z.string().min(1),
        name: z.string().min(1).meta({ description: "Its new name." }),
      },
      name: "rename_list",
      output: { list: ReminderListSchema },
      readOnly: false,
      run: async (input, context) => ({
        structured: {
          list: await runHelper(
            context,
            ["rename-list", ...helperFlags(input)],
            ReminderListSchema,
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Delete a reminder list and the completed reminders in it, on every device and for everyone it is shared with. One with reminders still to do is refused.",
      input: { account: Account, list: z.string().min(1) },
      name: "delete_list",
      output: DeletedSchema.shape,
      readOnly: false,
      run: (input, context) =>
        deleteItem(context, ["delete-list", ...helperFlags(input)]),
    }),
    defineTool({
      description: `Reminders not yet done, or every one with all, soonest due first and undated last, each in the order added. One with no urgent, flagged, tags, urls, images, repeat, early, location, parent or section in its answer has none. A date is ${DATE_WORDS}.`,
      input: {
        account: Account,
        all: z
          .boolean()
          .optional()
          .meta({ description: "Completed ones too." }),
        due_after: z.string().min(1).optional(),
        due_before: z.string().min(1).optional(),
        flagged: z.literal(true).optional(),
        limit: Limit,
        list: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "Only this list's reminders." }),
        search: z.string().min(1).optional().meta({
          description: "Only reminders whose title or notes holds every word.",
        }),
        tag: z.string().min(1).optional(),
        urgent: z.literal(true).optional(),
      },
      limited: { list: "reminders" },
      name: "list_reminders",
      output: { reminders: z.array(ReminderSchema) },
      readOnly: true,
      run: async ({ due_after, due_before, ...rest }, context, take) => ({
        structured: {
          reminders: await runHelper(
            context,
            [
              "reminders",
              ...helperFlags({
                ...rest,
                "due-after": due_after,
                "due-before": due_before,
                limit: take,
              }),
            ],
            z.array(ReminderSchema),
          ),
        },
      }),
    }),
    defineTool({
      description: `Add a reminder, to the default list unless list names another. A due with a time notifies then. A date is ${DATE_WORDS}.`,
      files: ["images"],
      input: {
        account: Account,
        due: z.string().min(1).optional(),
        list: z.string().min(1).optional(),
        notes: z.string().min(1).optional(),
        title: z.string().min(1),
        ...ReminderDetails,
      },
      name: "add_reminder",
      output: { reminder: ReminderSchema },
      readOnly: false,
      run: async (input, context) => ({
        structured: {
          reminder: await runHelper(
            context,
            ["add-reminder", ...reminderFlags(input)],
            ReminderSchema,
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Mark a reminder done, or not done again with undo. One that repeats comes back under the same id, not done and due next time. Its subtasks stay as they are.",
      input: { id: Id("reminder"), undo: z.boolean().optional() },
      name: "complete_reminder",
      output: { reminder: ReminderSchema },
      readOnly: false,
      run: async (input, context) => ({
        structured: {
          reminder: await runHelper(
            context,
            ["complete-reminder", ...helperFlags(input)],
            ReminderSchema,
          ),
        },
      }),
    }),
    defineTool({
      description: `Change a reminder: each field given is set, and the rest stay as they are. "" clears a text field, [] the tags and null the location. Taking the time off the due turns urgent off. A date is ${DATE_WORDS}.`,
      files: ["images"],
      input: {
        account: Account,
        due: Clearable,
        id: Id("reminder"),
        list: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "Move it to this list." }),
        notes: Clearable,
        remove_images: z.boolean().optional().meta({
          description: "Take out the images it has, before adding any given.",
        }),
        title: z.string().min(1).optional(),
        ...ReminderDetails,
      },
      name: "update_reminder",
      output: { reminder: ReminderSchema },
      readOnly: false,
      run: async (input, context) => ({
        structured: {
          reminder: await runHelper(
            context,
            ["update-reminder", ...reminderFlags(input)],
            ReminderSchema,
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Delete a reminder and its subtasks from its list, on every device and for everyone the list is shared with.",
      input: { id: Id("reminder") },
      name: "delete_reminder",
      output: DeletedSchema.shape,
      readOnly: false,
      run: (input, context) =>
        deleteItem(context, ["delete-reminder", ...helperFlags(input)]),
    }),
  ],
};

export const CONTACTS_APP: MacAppDefinition = {
  about: "Contacts on this Mac, with every account added to it.",
  bundleId: "com.apple.AddressBook",
  name: "Contacts",
  server: "apple-contacts",
  through: "helper",
  tools: [
    defineTool({
      description:
        "People whose name, nickname, company, title, email or phone holds every word of search, with their emails, phones, addresses and birthday; everyone without search.",
      input: { limit: Limit, search: z.string().min(1).optional() },
      limited: { list: "contacts" },
      name: "search_contacts",
      output: { contacts: z.array(ContactSchema) },
      readOnly: true,
      run: async (input, context, take) => ({
        structured: {
          contacts: await runHelper(
            context,
            ["contacts", ...helperFlags({ ...input, limit: take })],
            z.array(ContactSchema),
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Add a card to the default account, with a name or an organization.",
      input: ContactFields,
      name: "add_contact",
      output: { contact: ContactSchema },
      readOnly: false,
      run: async (input, context) => ({
        structured: {
          contact: await runHelper(
            context,
            ["add-contact", ...contactFlags(input)],
            ContactSchema,
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Change a card: each field given is set, and the rest stay as they are. An empty name, nickname, organization or job title clears it.",
      input: { ...ContactFields, id: Id("contact") },
      name: "update_contact",
      output: { contact: ContactSchema },
      readOnly: false,
      run: async ({ id, ...fields }, context) => ({
        structured: {
          contact: await runHelper(
            context,
            ["update-contact", ...helperFlags({ id }), ...contactFlags(fields)],
            ContactSchema,
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Delete a card from Contacts, on every device its account syncs to.",
      input: { id: Id("contact") },
      name: "delete_contact",
      output: DeletedSchema.shape,
      readOnly: false,
      run: (input, context) =>
        deleteItem(context, ["delete-contact", ...helperFlags(input)]),
    }),
    defineTool({
      description: "Every group, with how many people are in it.",
      input: {},
      name: "list_groups",
      output: { groups: z.array(GroupSchema) },
      readOnly: true,
      run: async (_input, context) => ({
        structured: {
          groups: await runHelper(context, ["groups"], z.array(GroupSchema)),
        },
      }),
    }),
    defineTool({
      description:
        "Add people to a group by their ids, making the group in their account when there is none by that name; a group has only cards from its own account. A group's link shows the person its cards together, to look over or delete at once.",
      input: GroupMembers,
      name: "add_to_group",
      output: { group: GroupSchema },
      readOnly: false,
      run: (input, context) => changeGroup(context, "add-to-group", input),
    }),
    defineTool({
      description:
        "Take people out of a group by their ids. Their cards stay in Contacts.",
      input: GroupMembers,
      name: "remove_from_group",
      output: { group: GroupSchema },
      readOnly: false,
      run: (input, context) => changeGroup(context, "remove-from-group", input),
    }),
  ],
};
