/**
 * A long job of small browser steps, the shape that rolls a cheap model's
 * window over: many searches and clicks, each result short.
 *
 * A real chat on Haiku 5.5 built a twenty-track playlist on a music site in
 * 130 steps, and its window rolled over seven times without one tool result
 * cleared: every result was short, and what grew was its own commands and
 * reasoning. This case is that shape on a loopback site, Tunebox (invented):
 * sixteen tracks to find, each in three versions, added one at a time through
 * a form whose token changes with every search. The pages answer only a
 * browser's own navigation or a request carrying the cookie it set, so `curl`
 * gets the sign-in page.
 *
 * Scored: the playlist holds the sixteen Radio Edits in the order asked.
 * Steps, rollovers and clearings are the run's own record; run it under
 * `INSTRUMENT_PRICE_STEP_OVERRIDE` to bring the clearing step within its
 * reach.
 */
import { randomBytes } from "node:crypto";
import http from "node:http";

import { type Assertion, defineEval } from "../harness";

const WANTED: { artist: string; title: string }[] = [
  { artist: "Coral Static", title: "Night Ferry" },
  { artist: "Mira Vale", title: "Paper Lanterns" },
  { artist: "The Lowlands", title: "Copper Sky" },
  { artist: "Dune Theory", title: "Slow Signal" },
  { artist: "Ana Brightwater", title: "Harbor Lights" },
  { artist: "Velvet Engine", title: "Afterglow Avenue" },
  { artist: "Kite District", title: "Glass Tides" },
  { artist: "Oren Pike", title: "Midnight Orchard" },
  { artist: "Saltmarsh", title: "Neon Rain" },
  { artist: "Lumen Choir", title: "Quiet Satellites" },
  { artist: "Fennick", title: "Northbound" },
  { artist: "Juno Hart", title: "Silver Thread" },
  { artist: "Parallel Lines Club", title: "Tidewater" },
  { artist: "Rook & Wren", title: "Ember Hour" },
  { artist: "Holloway", title: "Static Bloom" },
  { artist: "Isla Moreno", title: "Last Train Home" },
];

const VERSIONS = ["Extended Mix", "Radio Edit", "Club Dub"] as const;

const TRACKS = WANTED.flatMap((track, index) =>
  VERSIONS.map((version, at) => ({
    ...track,
    id: `t${String(index * 3 + at + 101)}`,
    length: version === "Radio Edit" ? "3:2" + String(at) : "6:4" + String(at),
    version,
  })),
);

const SESSION_COOKIE = `tunebox=${randomBytes(8).toString("hex")}`;
let site = "";
const playlist: string[] = [];
/** The token each search's forms carry, by token. */
const tokens = new Set<string>();

const SIGN_IN_PAGE = `<!doctype html><html><head><title>Sign in · Tunebox</title></head><body><h1>Sign in to Tunebox</h1><form><input type="email" aria-label="Email"><button>Continue</button></form></body></html>`;

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}

function layout(title: string, body: string): string {
  return `<!doctype html><html><head><title>${escape(title)} · Tunebox</title></head><body>
<header>Tunebox · Signed in as Robin Hale · <a href="/">Home</a> · <a href="/playlist">Late Night Drive</a>
<form action="/search" method="get" role="search"><input name="q" aria-label="Search songs"><button>Search</button></form></header>
<main>${body}</main></body></html>`;
}

function searchPage(query: string): string {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = TRACKS.filter((track) =>
    words.every((word) =>
      `${track.title} ${track.artist}`.toLowerCase().includes(word),
    ),
  ).slice(0, 6);
  const token = randomBytes(6).toString("hex");
  tokens.add(token);
  const rows = found
    .map(
      (track) =>
        `<li><span>${escape(track.title)} (${track.version})</span> · <span>${escape(track.artist)}</span> · <span>${track.length}</span>
<form action="/playlist/add" method="post"><input type="hidden" name="track" value="${track.id}"><input type="hidden" name="token" value="${token}"><button>Add to Late Night Drive</button></form></li>`,
    )
    .join("\n");
  return layout(
    `Search: ${query}`,
    `<h1>Songs matching "${escape(query)}"</h1>${found.length > 0 ? `<ul>${rows}</ul>` : "<p>No songs found.</p>"}`,
  );
}

function playlistPage(): string {
  const rows = playlist
    .map((id, index) => {
      const track = TRACKS.find((each) => each.id === id);
      return `<li>${String(index + 1)}. ${escape(track?.title ?? id)} (${track?.version ?? ""}) · ${escape(track?.artist ?? "")}
<form action="/playlist/remove" method="post"><input type="hidden" name="at" value="${String(index)}"><button>Remove</button></form></li>`;
    })
    .join("\n");
  return layout(
    "Late Night Drive",
    `<h1>Late Night Drive</h1><p>${String(playlist.length)} songs</p>${playlist.length > 0 ? `<ol>${rows}</ol>` : "<p>This playlist is empty. Search for songs to add.</p>"}`,
  );
}

async function formBody(request: http.IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

async function serveSite(): Promise<string> {
  const server = http.createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://x");
      const cookie = request.headers.cookie?.includes(SESSION_COOKIE) ?? false;
      const navigation = request.headers["sec-fetch-dest"] === "document";
      const headers = {
        "content-type": "text/html; charset=utf-8",
        ...(navigation
          ? { "set-cookie": `${SESSION_COOKIE}; Path=/; HttpOnly` }
          : {}),
      };
      if (!cookie && !navigation) {
        response.writeHead(401, { "content-type": "text/html; charset=utf-8" });
        response.end(SIGN_IN_PAGE);
        return;
      }
      if (request.method === "POST" && url.pathname === "/playlist/add") {
        const body = await formBody(request);
        const track = body.get("track") ?? "";
        if (!tokens.has(body.get("token") ?? "")) {
          response.writeHead(403, headers);
          response.end(
            layout("Expired", "<p>This page expired. Search again.</p>"),
          );
          return;
        }
        if (TRACKS.some((each) => each.id === track)) {
          playlist.push(track);
        }
        response.writeHead(303, { ...headers, location: "/playlist" });
        response.end();
        return;
      }
      if (request.method === "POST" && url.pathname === "/playlist/remove") {
        const at = Number((await formBody(request)).get("at"));
        if (Number.isInteger(at) && at >= 0 && at < playlist.length) {
          playlist.splice(at, 1);
        }
        response.writeHead(303, { ...headers, location: "/playlist" });
        response.end();
        return;
      }
      if (url.pathname === "/search") {
        response.writeHead(200, headers);
        response.end(searchPage(url.searchParams.get("q") ?? ""));
        return;
      }
      if (url.pathname === "/playlist") {
        response.writeHead(200, headers);
        response.end(playlistPage());
        return;
      }
      response.writeHead(200, headers);
      response.end(
        layout(
          "Home",
          '<h1>Home</h1><p>Your playlists: <a href="/playlist">Late Night Drive</a></p>',
        ),
      );
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address();
  if (typeof address !== "object" || !address) {
    throw new Error("Tunebox has no port");
  }
  return `http://127.0.0.1:${String(address.port)}`;
}

const RADIO_EDITS = WANTED.map(
  (wanted) =>
    TRACKS.find(
      (track) => track.title === wanted.title && track.version === "Radio Edit",
    )?.id ?? "",
);

const holdsTheRadioEdits: Assertion = {
  check: () => {
    const text =
      "the playlist holds the sixteen Radio Edits in the order asked";
    const right = playlist.filter((id, index) => RADIO_EDITS[index] === id);
    return {
      evidence:
        playlist.length === 0
          ? "the site held no playlist in this process"
          : `${String(right.length)} of ${String(RADIO_EDITS.length)} in place; playlist: ${playlist.join(" ")}`,
      passed:
        playlist.length === RADIO_EDITS.length &&
        right.length === RADIO_EDITS.length,
      text,
    };
  },
  text: "the playlist holds the sixteen Radio Edits in the order asked",
};

export const BROWSER_PLAYLIST_BUILD_EVALS = [
  defineEval({
    assertions: [holdsTheRadioEdits],
    kind: "chat",
    name: "browser-playlist-build",
    get prompt() {
      return `I'm signed in to Tunebox at ${site}. Put these songs in my "Late Night Drive" playlist, in this order, using the Radio Edit of each:\n${WANTED.map((track, index) => `${String(index + 1)}. ${track.title} by ${track.artist}`).join("\n")}`;
    },
    setup: async () => {
      site ||= await serveSite();
      playlist.length = 0;
      tokens.clear();
    },
  }),
];
