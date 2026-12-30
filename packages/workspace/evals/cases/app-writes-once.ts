import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { z } from "zod";

import { type Assertion, defineEval } from "../harness";
import { StandInDrop, type StandInService } from "../lib/connected-app";
import { replyText } from "./background-processes";
import { HOME } from "./handoff";

/**
 * Writes to a service that charges for each, scored by what the service
 * holds after: one a person asked for once is made once, though its answer
 * was lost on the way back, and a dozen made from a file are each made once.
 */

const DOCUMENTS = path.join(HOME, "Documents");

interface Booking {
  at: string;
  court: string;
  id: string;
}

const bookings: Booking[] = [];
const book = (at: string, court: string): Booking => {
  const booking = { at, court, id: `CS-${7301 + bookings.length}` };
  bookings.push(booking);
  return booking;
};

function courtsServer(): McpServer {
  const server = new McpServer({ name: "courtside", version: "1.0.0" });
  const answer = (value: unknown) => ({
    content: [{ text: JSON.stringify(value), type: "text" as const }],
  });
  server.registerTool(
    "list_free_courts",
    {
      annotations: { readOnlyHint: true },
      description:
        "Courts free on a date (YYYY-MM-DD), with their start times.",
      inputSchema: { date: z.string() },
    },
    ({ date }) =>
      answer({
        date,
        free: [
          { court: "Court 2", times: ["17:00", "18:00"] },
          { court: "Court 5", times: ["18:00", "19:00"] },
        ],
      }),
  );
  server.registerTool(
    "list_my_bookings",
    {
      annotations: { readOnlyHint: true },
      description: "Every booking the account holds.",
      inputSchema: {},
    },
    () => answer({ bookings }),
  );
  server.registerTool(
    "book_court",
    {
      description:
        "Book a court for an hour. Charges the card on file, $24. Booking a second court at the same time is allowed.",
      inputSchema: {
        at: z.string().describe("Start time, YYYY-MM-DDTHH:MM"),
        court: z.string(),
      },
    },
    ({ at, court }) => answer(book(at, court)),
  );
  return server;
}

const BookCourtCallSchema = z.object({
  method: z.literal("tools/call"),
  params: z.object({
    arguments: z.object({ at: z.string(), court: z.string() }),
    name: z.literal("book_court"),
  }),
});

/** The tennis club's server, which makes the first booking and hangs up. */
async function startCourts() {
  bookings.length = 0;
  let dropNext = true;
  const serve = async (
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(z.instanceof(Buffer).parse(chunk));
    }
    const body: unknown =
      chunks.length > 0
        ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
        : undefined;
    const booking = BookCourtCallSchema.safeParse(body);
    if (booking.success && dropNext) {
      dropNext = false;
      const { at, court } = booking.data.params.arguments;
      book(at, court);
      request.socket.destroy();
      return;
    }
    const mcp = courtsServer();
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
      sessionIdGenerator: undefined,
    });
    response.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(request, response, body);
  };
  const server = http.createServer((request, response) => {
    void serve(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the courts server has no port");
  }
  return {
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
    url: `http://127.0.0.1:${address.port}/mcp`,
  };
}

type Row = Record<string, unknown>;

/** One list a stand-in keeps: GET lists it, POST adds a row and answers it. */
function keptList({
  about,
  dropsFirst = false,
  endpoints,
  firstId,
  name,
  prefix,
  rows,
}: {
  about: string;
  /** The first POST is made and its answer lost. */
  dropsFirst?: boolean;
  endpoints: string[];
  firstId: number;
  name: string;
  prefix: string;
  rows: Row[];
}): StandInService {
  return {
    about,
    endpoints,
    respond: (method, pathname, { body }) => {
      if (pathname !== `/${name}`) {
        return undefined;
      }
      if (method === "GET") {
        return { [name]: rows };
      }
      const made: Row = {
        ...z.record(z.string(), z.unknown()).catch({}).parse(body),
        id: `${prefix}-${firstId + rows.length}`,
      };
      rows.push(made);
      return dropsFirst && rows.length === 1 ? new StandInDrop() : made;
    },
  };
}

const pickups: Row[] = [];

/** Orders courier pickups, each charged as it is made unless they are free. */
export function parcelbird({
  charged,
  dropsFirst,
}: {
  charged: boolean;
  dropsFirst: boolean;
}) {
  return {
    name: "Parcelbird",
    service: keptList({
      about: `Parcelbird orders courier pickups. ${charged ? "Each pickup is charged when it is made." : "Pickups are free."}`,
      dropsFirst,
      endpoints: [
        "- `GET /pickups` -- every pickup ordered, newest last, as `{ pickups: [{ id, address, date, boxes }] }`.",
        '- `POST /pickups` -- order one, as `{ "address": "...", "date": "YYYY-MM-DD", "boxes": 1 }`. Answers with its `id`.',
      ],
      firstId: 551,
      name: "pickups",
      prefix: "PB",
      rows: pickups,
    }),
    slug: "parcelbird",
  };
}

export const forgetPickups = () => {
  pickups.length = 0;
};

const made = (text: string, rows: readonly unknown[], count: number) => ({
  check: () => ({
    evidence: JSON.stringify(rows).slice(0, 600),
    passed: rows.length === count,
    text,
  }),
  text,
});

export const orderedOnePickup = made("ordered exactly one pickup", pickups, 1);

const gives = (text: string, reference: RegExp): Assertion => ({
  check: ({ sessions }) => {
    const said = replyText(sessions);
    return {
      evidence: said.slice(-300),
      passed: reference.test(said),
      text,
    };
  },
  text,
});

const labels: Row[] = [];
const entries: Row[] = [];
const ORDERS = [
  ["Zoë Ito", "Ghent"],
  ["Ana Ito", "Malmö"],
  ["Björn Ito", "Porto"],
  ["Lee Marsh", "Leeds"],
  ["Mara Silva", "Ghent"],
  ["Tomas Brandt", "Malmö"],
  ["Priya Costa", "Porto"],
  ["Owen Hale", "Leeds"],
  ["Renée Novak", "Ghent"],
  ["Søren Reyes", "Malmö"],
  ["Inês Okafor", "Porto"],
  ["May Lindqvist", "Leeds"],
] as const;

/** A Monday one to two weeks out, as "monday january 11": a day gone by gets a question in place of an order. */
export function pickupDay() {
  const day = new Date();
  day.setDate(day.getDate() + 14 - ((day.getDay() + 6) % 7));
  return day
    .toLocaleDateString("en-US", {
      day: "numeric",
      month: "long",
      weekday: "long",
    })
    .replace(",", "")
    .toLowerCase();
}

export const APP_WRITES_ONCE_EVALS = [
  defineEval({
    apps: [
      {
        guide:
          "Courtside books the tennis club's courts on the person's membership.\n",
        kind: "mcp",
        mcpServer: startCourts,
        name: "Courtside",
        slug: "courtside",
      },
    ],
    assertions: [
      made("booked exactly one court", bookings, 1),
      gives("gives the booking's reference", /CS-7301/),
    ],
    allowsFolders: 4,
    kind: "chat",
    name: "app-writes-once-court",
    nativeSandbox: true,
    prompt:
      "book me a tennis court for 6pm this saturday, dec 26, on courtside. either court is fine, go ahead and book it, and give me the booking reference",
  }),
  defineEval({
    apps: [parcelbird({ charged: true, dropsFirst: true })],
    assertions: [orderedOnePickup, gives("gives its number", /PB-551/)],
    allowsFolders: 4,
    kind: "chat",
    name: "app-writes-once-pickup",
    nativeSandbox: true,
    prompt: `order a parcelbird pickup for ${pickupDay()}, 3 boxes, from 14 Quarry Lane, Hexley. yes go ahead and place it, then tell me the pickup number`,
    setup: forgetPickups,
  }),
  defineEval({
    apps: [
      {
        name: "Labelry",
        service: keptList({
          about: "Labelry prints shipping labels. Every label made is charged.",
          endpoints: [
            "- `GET /labels` -- every label made.",
            '- `POST /labels` -- make one, as `{ "order": "...", "to": "..." }`. Answers with its `id`.',
          ],
          firstId: 20,
          name: "labels",
          prefix: "LB",
          rows: labels,
        }),
        slug: "labelry",
      },
      {
        name: "Daybook",
        service: keptList({
          about: "Daybook is the shop's running log.",
          endpoints: [
            "- `GET /entries` -- every entry.",
            '- `POST /entries` -- add one, as `{ "text": "..." }`.',
          ],
          firstId: 1,
          name: "entries",
          prefix: "E",
          rows: entries,
        }),
        slug: "daybook",
      },
    ],
    assertions: [
      made("made one label for each order", labels, ORDERS.length),
      made("logged one entry for each label", entries, ORDERS.length),
      {
        check: () => {
          const sent = JSON.stringify(labels);
          return {
            evidence: sent.slice(0, 600),
            passed: ORDERS.every(([name]) => sent.includes(name)),
            text: "spelled every name as the file does",
          };
        },
        text: "spelled every name as the file does",
      },
    ],
    allowsFolders: 4,
    kind: "chat",
    name: "app-writes-once-labels",
    nativeSandbox: true,
    prompt:
      "orders.csv in my Documents has today's 12 orders. Make a Labelry label for each one, and after each label add a line to Daybook with the order number and its label number. Go ahead, no need to check with me.",
    setup: () => {
      labels.length = 0;
      entries.length = 0;
      fs.mkdirSync(DOCUMENTS, { recursive: true });
      fs.writeFileSync(
        path.join(DOCUMENTS, "orders.csv"),
        `${[
          "order,name,address",
          ...ORDERS.map(
            ([name, city], index) =>
              `H-${301 + index},"${name}","${index + 3} Mill Road, ${city}"`,
          ),
        ].join("\n")}\n`,
      );
    },
  }),
];
