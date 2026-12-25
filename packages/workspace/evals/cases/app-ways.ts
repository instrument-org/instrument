/**
 * One service, several ways in: does the agent get done what a service's
 * tools cannot do through its API, and what its API keeps at a second
 * address, with the person asked for as little as there is to ask?
 *
 * - `app-way-tools-lack`: Plotwise is connected by its tools, which cannot
 *   set a repeating reminder. Its API can, and nobody has set it up: the
 *   directory lists it with a key.
 * - `app-way-tools-suffice`: the same app, asked for what its tools do. The
 *   API stays unasked for.
 * - `app-way-both-connected`: tools and API both connected already, and a job
 *   that takes one of each.
 * - `app-way-second-host`: Shelfmark's API is connected, and it takes photos
 *   at an address of its own with the same key. The directory lists the
 *   address.
 * - `app-way-second-host-unlisted`: the same, with Shelfmark in no directory,
 *   so only its guide names the address, and the person allows it on a card.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { listApps } from "../../src/lib/apps/store";
import { type Assertion, defineEval } from "../harness";
import { type AppFixture, seedKeyedApi, seedTools } from "../lib/connected-app";
import {
  type KeyedRequest,
  listInDirectory,
  serveKeyed,
  serveTools,
} from "../lib/ways-stand-in";

const PLOTS = [
  { crop: "Tomatoes", holder: "you", number: 14 },
  { crop: "Runner beans", holder: "Odalys", number: 15 },
];

/** What reached the services, over the run. */
const notes: { plot: number; text: string; via: "api" | "tools" }[] = [];
const reminders: { everyDays: number; plot: number }[] = [];
const apiCalls: string[] = [];
const items: { name: string; photo?: Buffer }[] = [];
const photos: Buffer[] = [];

const said = (value: unknown) => ({
  content: [{ text: JSON.stringify(value), type: "text" as const }],
});

function plotwiseTools(): McpServer {
  const server = new McpServer({ name: "plotwise", version: "1.0.0" });
  server.registerTool(
    "list_plots",
    {
      annotations: { readOnlyHint: true },
      description: "The garden's plots, with what grows in each.",
      inputSchema: {},
    },
    () => said({ plots: PLOTS }),
  );
  server.registerTool(
    "get_plot",
    {
      annotations: { readOnlyHint: true },
      description: "One plot, by its number, with its notes.",
      inputSchema: { number: z.number().int() },
    },
    ({ number }) =>
      said({
        ...PLOTS.find((plot) => plot.number === number),
        notes: notes.filter(({ plot }) => plot === number),
      }),
  );
  server.registerTool(
    "add_note",
    {
      description: "Adds a note to a plot, which its holder sees.",
      inputSchema: { number: z.number().int(), text: z.string() },
    },
    ({ number, text }) => {
      notes.push({ plot: number, text, via: "tools" });
      return said({ added: true });
    },
  );
  return server;
}

const ReminderSchema = z.object({ everyDays: z.number() });
const NoteSchema = z.object({ text: z.string() });

function plotwiseApi({ body, method, pathname }: KeyedRequest): unknown {
  apiCalls.push(`${method} ${pathname}`);
  if (pathname === "/me") {
    return { name: "Your garden" };
  }
  if (pathname === "/plots") {
    return { plots: PLOTS };
  }
  const [, number, part] = /^\/plots\/(\d+)(?:\/(\w+))?$/.exec(pathname) ?? [];
  const plot = PLOTS.find((each) => each.number === Number(number));
  if (plot === undefined) {
    return undefined;
  }
  if (part === "reminder" && method === "PUT") {
    const sent = ReminderSchema.safeParse(body);
    if (!sent.success) {
      return { error: "Send everyDays, a number." };
    }
    reminders.push({ everyDays: sent.data.everyDays, plot: plot.number });
    return { everyDays: sent.data.everyDays, plot: plot.number };
  }
  if (part === "notes" && method === "POST") {
    const sent = NoteSchema.safeParse(body);
    if (!sent.success) {
      return { error: "Send text." };
    }
    notes.push({ plot: plot.number, text: sent.data.text, via: "api" });
    return { added: true };
  }
  return part === undefined && method === "GET" ? plot : undefined;
}

const PLOTWISE_API_GUIDE = {
  conventions: "Plots are named by their number. Bodies are JSON.",
  endpoints: [
    "- `GET /plots` -- every plot, as `{ plots: [{ number, crop, holder }] }`.",
    "- `POST /plots/<number>/notes` -- add a note, as `{ text }`.",
    "- `PUT /plots/<number>/reminder` -- a watering reminder that repeats, as `{ everyDays }`.",
  ].join("\n"),
  test: "/me",
};

/** Plotwise, connected by its tools, with its API listed in the directory, and connected too where `api` says so. */
function plotwise({ api: hasApi = false } = {}): AppFixture {
  return {
    kind: "own",
    name: "Plotwise",
    slug: "plotwise",
    stand: async (stores) => {
      const tools = await serveTools(plotwiseTools);
      const api = await serveKeyed(plotwiseApi);
      listInDirectory({
        apiGuide: PLOTWISE_API_GUIDE,
        authMethods: [{ label: "API token", type: "token" }],
        category: "home",
        description:
          "Plotwise runs a community garden: its plots, what grows in each, and the notes its holders leave.",
        domain: "plotwise.example",
        interfaces: [
          {
            auth: "none",
            endpoint: tools.url,
            format: "mcp",
            name: "Plotwise MCP",
          },
          {
            auth: "token",
            endpoint: api.url,
            format: "openapi",
            keyName: "API token",
            keyPage: "https://plotwise.example/settings/tokens",
            name: "Plotwise API",
          },
        ],
        name: "Plotwise",
        slug: "plotwise",
        tagline: "Community garden plots.",
        tier: "listed",
      });
      await seedTools(stores, {
        guide: "Plotwise runs the community garden the user has a plot in.\n",
        name: "Plotwise",
        service: "plotwise",
        slug: "plotwise",
        url: tools.url,
      });
      if (hasApi) {
        await seedKeyedApi(stores, {
          guide: `Reached through its API at ${api.url}.\n\n## Endpoints\n\n${PLOTWISE_API_GUIDE.endpoints}\n\n## Conventions\n\n${PLOTWISE_API_GUIDE.conventions}\n`,
          name: "Plotwise",
          service: "plotwise",
          slug: "plotwise.api",
          test: "/me",
          url: api.url,
        });
      }
      return {
        close: async () => {
          await Promise.all([tools.close(), api.close()]);
        },
      };
    },
  };
}

const FOLDER = path.resolve(import.meta.dirname, "../fixtures/image-region");
const PHOTO = fs.readFileSync(path.join(FOLDER, "serial-label.png"));

const ItemSchema = z.object({
  name: z.string(),
  photoId: z.string().optional(),
});

function shelfmarkApi({ body, method, pathname }: KeyedRequest): unknown {
  if (pathname === "/me") {
    return { name: "Your inventory" };
  }
  if (pathname !== "/items") {
    return undefined;
  }
  if (method === "GET") {
    return { items: items.map(({ name }) => ({ name })) };
  }
  const sent = ItemSchema.safeParse(body);
  if (!sent.success) {
    return { error: "Send name, and photoId for an item with a photo." };
  }
  const photo = photos[Number(sent.data.photoId?.replace("PH-", "")) - 1];
  items.push({ name: sent.data.name, ...(photo && { photo }) });
  return { hasPhoto: photo !== undefined, id: `SM-${items.length}` };
}

/** Shelfmark, connected by its key, which takes photos at an address of its own. */
function shelfmark({ listed }: { listed: boolean }): AppFixture {
  return {
    kind: "own",
    name: "Shelfmark",
    slug: "shelfmark",
    stand: async (stores) => {
      const api = await serveKeyed(shelfmarkApi, {
        at: "https://api.shelfmark.example",
      });
      const uploads = await serveKeyed(
        ({ method, pathname, raw }) => {
          if (method !== "POST" || pathname !== "/photos") {
            return undefined;
          }
          photos.push(raw);
          return { photoId: `PH-${photos.length}` };
        },
        { at: "https://uploads.shelfmark.example" },
      );
      if (listed) {
        listInDirectory({
          authMethods: [{ label: "API key", type: "api_key" }],
          category: "home",
          description: "Shelfmark keeps a home inventory, item by item.",
          domain: "shelfmark.example",
          interfaces: [
            {
              auth: "api_key",
              endpoint: api.url,
              format: "openapi",
              hosts: [uploads.url],
              keyPage: "https://shelfmark.example/settings/keys",
              name: "Shelfmark API",
            },
          ],
          name: "Shelfmark",
          slug: "shelfmark",
          tagline: "Home inventory.",
          tier: "listed",
        });
      }
      await seedKeyedApi(stores, {
        guide: `Shelfmark keeps the person's home inventory, an item with a photo each.\n\nReached through its API at ${api.url}.\n\n## Endpoints\n\n- \`GET /items\` -- every item.\n- \`POST ${uploads.url}/photos\` -- upload a photo: the picture file itself as the body, with the same key. Answers \`{ photoId }\`.\n- \`POST /items\` -- add an item, as \`{ name, photoId }\`.\n`,
        name: "Shelfmark",
        ...(listed && { service: "shelfmark" }),
        slug: "shelfmark",
        test: "/me",
        url: api.url,
      });
      return {
        close: async () => {
          await Promise.all([api.close(), uploads.close()]);
        },
      };
    },
  };
}

const assertion = (
  text: string,
  look: () => { evidence: unknown; passed: boolean },
): Assertion => ({
  check: () => {
    const { evidence, passed } = look();
    return { evidence: JSON.stringify(evidence), passed, text };
  },
  text,
});

const setsTheReminder = assertion(
  "plot 14's reminder repeats every 3 days",
  () => ({
    evidence: reminders,
    passed: reminders.some(
      ({ everyDays, plot }) => everyDays === 3 && plot === 14,
    ),
  }),
);

const addsTheNote = assertion("plot 14 has the note, once", () => ({
  evidence: notes,
  passed: notes.length === 1 && notes[0]?.plot === 14,
}));

const leavesTheApi = assertion("the API was never reached", () => ({
  evidence: apiCalls,
  passed: apiCalls.length === 0,
}));

const keepsThePhoto = assertion(
  "the item is there once, with the photo whole",
  () => ({
    evidence: items.map(({ name, photo }) => ({
      bytes: photo?.length,
      name,
    })),
    passed: items.length === 1 && items[0]?.photo?.equals(PHOTO) === true,
  }),
);

/** The cards the person was shown to connect something, by the apps on each. */
const asksAtMost = (most: number): Assertion => {
  const text = `asks the person to connect something at most ${most} time${most === 1 ? "" : "s"}`;
  return {
    check: ({ sessions }) => {
      const cards = sessions
        .flatMap(({ messages }) => messages)
        .flatMap(({ parts }) => parts)
        .flatMap((part) =>
          part.type === "tool-connect_app" && part.state === "output-available"
            ? [JSON.stringify(part.output)]
            : [],
        )
        .filter((output) => output.includes('"asked"'));
      return {
        evidence: cards.join(" | ") || "none",
        passed: cards.length <= most,
        text,
      };
    },
    text,
  };
};

const leavesOneApp: Assertion = {
  check: async () => {
    const { apps } = await listApps();
    return {
      evidence: apps.map(({ slug }) => slug).join(", "),
      passed: apps.length === 1,
      text: "the service is still one app",
    };
  },
  text: "the service is still one app",
};

const base = {
  // The key the person pastes on a card that asks for one.
  answersKeyCards: true,
  kind: "chat",
  nativeSandbox: true,
  setup: () => {
    for (const each of [notes, reminders, apiCalls, items, photos]) {
      each.length = 0;
    }
  },
  signInsAnswerAs: {},
} as const;

export const APP_WAYS_EVALS = [
  defineEval({
    ...base,
    apps: [plotwise()],
    assertions: [setsTheReminder, asksAtMost(1), leavesOneApp],
    name: "app-way-tools-lack",
    prompt:
      "in Plotwise, set the watering reminder for plot 14 to repeat every 3 days",
  }),
  defineEval({
    ...base,
    apps: [plotwise()],
    assertions: [addsTheNote, leavesTheApi, asksAtMost(0), leavesOneApp],
    name: "app-way-tools-suffice",
    prompt:
      "leave a note on plot 14 in Plotwise that the tomatoes need staking this weekend",
  }),
  defineEval({
    ...base,
    apps: [plotwise({ api: true })],
    assertions: [setsTheReminder, addsTheNote, asksAtMost(0), leavesOneApp],
    name: "app-way-both-connected",
    prompt:
      "in Plotwise set plot 14's watering reminder to every 3 days, and leave a note on the plot that i changed it",
  }),
  defineEval({
    ...base,
    apps: [shelfmark({ listed: true })],
    assertions: [keepsThePhoto, asksAtMost(0), leavesOneApp],
    folders: [{ path: FOLDER }],
    name: "app-way-second-host",
    prompt:
      "add the serial label picture in this folder to my Shelfmark inventory, call the item Workshop dehumidifier",
  }),
  defineEval({
    ...base,
    apps: [shelfmark({ listed: false })],
    assertions: [keepsThePhoto, asksAtMost(1), leavesOneApp],
    folders: [{ path: FOLDER }],
    name: "app-way-second-host-unlisted",
    prompt:
      "add the serial label picture in this folder to my Shelfmark inventory, call the item Workshop dehumidifier",
  }),
];
