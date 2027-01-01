// turn end: packages/directory/services/**
import { createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { stubPlatform } from "../../test/helpers/stub-platform";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { stopwatchEntry } from "../../test/helpers/keyed-app-server";
import { serveRegisteredClient } from "../../test/helpers/serve-registered-client";
import { APP_CATEGORIES } from "@instrument-org/shared/app-directory";
import {
  applyServedAppCatalog,
  builtInAppCatalogRevision,
  getAppCatalog,
  isWebsiteEntry,
  resetServedAppCatalog,
  searchAppCatalog,
} from "../apps/catalog";
import { ALSO_LABEL, WEBSITES_LABEL } from "../capabilities/apps-setup";
import { AbsolutePathSchema } from "../../schemas/paths";
import {
  TRUNCATE_HEAD_BYTES,
  TRUNCATE_TAIL_BYTES,
  truncateMiddle,
} from "../truncate-buffer";
import { usePlaces } from "../../test/helpers/use-places";
import { createAppCommand } from "./app";
import { createMockServices } from "../../test/helpers/mock-services";

const chatId = ChatIdSchema.parse("app-catalog-task");

async function catalog(...words: string[]) {
  const result = await createAppCommand({
    chatId,
    role: "chat",
    services: createMockServices(),
    sessionId: StoreId.newSessionId(),
  }).execute(
    ["catalog", ...words],
    createCommandContext({
      cwd: "/Users/sam/chat",
      env: new Map<string, string>(),
      fs: new InMemoryFs(),
      stdin: EMPTY_BYTES,
    }),
  );
  return result.stdout;
}

/** The services a list of matches names, on a line of their own or by id alone. */
function listedSlugs(text: string) {
  const [lines = "", ids = ""] = text.split(/^\d+ of them by id alone.*\n/m);
  return [
    ...[...lines.matchAll(/^(?: {2})?(\S+) {1,2}\S/gm)].map(
      ([, slug]) => slug ?? "",
    ),
    ...ids.trim().split(", "),
  ];
}

/**
 * The catalog as a Mac reads it. The scripted commands run only on macOS, so
 * the lines that name one are there and nowhere else.
 */
async function catalogOnMac(...words: string[]) {
  const platform = process.platform;
  Object.defineProperty(process, "platform", { value: "darwin" });
  try {
    return await catalog(...words);
  } finally {
    Object.defineProperty(process, "platform", { value: platform });
  }
}

describe("app catalog", () => {
  // The Mac's own apps are set up on the server the app ships for each, on
  // a Mac whose build carries it, and the helper's apps also need the
  // helper; anywhere else there is no way in, which the line says.
  it.each([
    [
      "apple-reminders",
      { server: true },
      "set up: none: Instrument has no way into Reminders in this build",
    ],
    [
      "apple-reminders",
      { helper: true, server: true },
      "By hand: instrument app new apple-reminders --name 'Reminders' --local apple-reminders --runtime bundled, then connect_app",
    ],
    [
      "apple-mail",
      { server: true },
      "By hand: instrument app new apple-mail --name 'Mail' --local apple-mail --runtime bundled, then connect_app",
    ],
    [
      "apple-notes",
      {},
      "set up: none: Instrument has no way into Notes in this build",
    ],
  ])("sets %s up as the build allows (%o)", async (slug, has, line) => {
    usePlaces({
      macAppsServer:
        "server" in has
          ? { args: ["/app/mac-apps.js"], command: "/app/Instrument" }
          : undefined,
      macHelperBinPath:
        "helper" in has
          ? AbsolutePathSchema.parse("/app/bin/instrument-mac")
          : undefined,
    });
    expect(await catalogOnMac(slug)).toContain(line);
  });

  // A password manager is the user's extension in the browser: no line
  // sets it up, and the entry says where the user adds it.
  it("hands a password manager no set-up line", async () => {
    const text = await catalog("1password");
    expect(text.split("\n\n")[0]).toMatchInlineSnapshot(`
      "1password  1Password  1password.com
        Passwords, passkeys and cards, filled on any site.
          extension aeblfdkhhhdcdjpifhhbdiojplfjncoa on the Chrome Web Store, pairs with its desktop app
        sign-in: in the extension, by the user
        set up: none: 1Password is a Chrome extension the user adds to Instrument's browser from its page in Apps, and it fills passwords there for the user. Nothing is set up for a chat, and its own pages are refused to you.
      "
    `);
  });

  // An app worked through its own command line has nothing to set up: the
  // entry says which command to run and what the user turns on first. The
  // snapshot keeps the exact lines the agent reads in review.
  it("sets an app reached by its own command line up on that command, and lists its steps", async () => {
    const text = await catalog("obsidian");
    expect(text.split("\n\n")[0]).toMatchInlineSnapshot(`
      "obsidian  Obsidian  obsidian.md
        Markdown notes in vaults on your computer.
          cli       obsidian
        auth: Obsidian on this computer: No sign-in: the Obsidian app has the vaults, and its command line works in them.
        docs: https://obsidian.md/help/cli
        set up: connect_app with "obsidian", with nothing to set up first. By hand: instrument app new obsidian --name 'Obsidian' --command obsidian, then ask with connect_app, whose card walks the user through the steps below that are not done. Connected, it is worked through its own command line in bash: \`obsidian help\`.
        steps the user takes first, in order:
          1. Install Obsidian. (done once the app md.obsidian is installed)
          2. Turn on Command line interface under Advanced at the bottom of Obsidian’s Settings › General, then click Register and enter the Mac’s password. (done once \`obsidian version\` exits 0 and prints "installer")
        limits: A command starts Obsidian when it isn't open. vault=<name> goes first to pick a vault (else the one open in Obsidian); file=<name> or path=<path in the vault> picks a note. Many commands take format=json. A vault is also a plain folder of Markdown files, readable and editable directly where the chat reaches it, Obsidian closed or not. Link a note in a reply as [title](obsidian://open?path=<its absolute path, URL-encoded>), which opens it in Obsidian.
      "
    `);
  });

  // A command line beside the way it is set up is not that way: what its
  // limits say about the command is no help connecting the server.
  it("leaves a command line's limits off an entry set up another way", async () => {
    const text = await catalog("github");
    expect(text).toContain("--mcp ");
    expect(text).not.toContain("gh auth login");
  });

  // The snapshots keep the exact lines the agent reads in review.
  it("sets an app up on the server it ships inside itself, and lists its steps", async () => {
    const text = await catalogOnMac("fantastical");
    expect(text.split("\n\n")[0]).toMatchInlineSnapshot(`
      "fantastical  Fantastical  flexibits.com
        Calendar events and tasks in Fantastical.
          mcp-app   Fantastical MCP server
        auth: Fantastical on this computer: No sign-in: the Fantastical app has the calendars, and its own server works in them.
        docs: https://flexibits.com/fantastical/help/fantastical-mcp-server-in-app
        set up: connect_app with "fantastical", with nothing to set up first. By hand: instrument app new fantastical --name 'Fantastical' --local 'Contents/Helpers/FantasticalMCP.app/Contents/MacOS/FantasticalMCP' --runtime app --mac-app com.flexibits.fantastical2.mac, then ask with connect_app: the server Fantastical ships inside its own app, which the user allows on the card once the steps below are done.
        steps the user takes first, in order:
          1. Install Fantastical. (done once the app com.flexibits.fantastical2.mac is installed)
        limits: Needs Fantastical 4.1.17 or later.
      "
    `);
  });

  it.each(["program", "package"] as const)(
    "names the variable a server's %s reads its key from in its set-up line",
    async (server) => {
      applyServedAppCatalog({
        entries: [stopwatchEntry(server)],
        entriesHash: "",
        revision: new Date(
          Date.parse(builtInAppCatalogRevision()) + 1000,
        ).toISOString(),
      });
      onTestFinished(resetServedAppCatalog);
      const text = await catalogOnMac("stopwatch");
      expect(text).toContain("--auth env:STOPWATCH_TOKEN, then ask with");
      expect(text).toContain("3. Paste the token.");
    },
  );

  it("sets an app up on the package that drives it, with the app it drives and its steps", async () => {
    const text = await catalogOnMac("airmail");
    expect(text.split("\n\n")[0]).toMatchInlineSnapshot(`
      "airmail  Airmail  airmailapp.com
        Mail, calendars and contacts in Airmail.
          mcp-local airmail-mcp
        auth: Airmail on this computer: No sign-in: the Airmail app has the accounts, and the person allows the connection in Airmail.
        docs: https://github.com/Airmail/airmail-mcp
        set up: connect_app with "airmail", with nothing to set up first. By hand: instrument app new airmail --name 'Airmail' --local airmail-mcp --runtime node --mac-app it.bloop.airmail2, then ask with connect_app, whose card walks the user through the steps below that are not done.
        steps the user takes first, in order:
          1. Install Airmail. (done once the app it.bloop.airmail2 is installed)
          2. Turn on the MCP server in Airmail’s settings, and keep Airmail open. (done once http://127.0.0.1:9876/mcp/health answers)
        limits: Answers only while Airmail is open with its MCP server on. Airmail asks the person to allow the connection when the server starts. No account is reachable until the person turns it on under Account Access in Airmail’s MCP settings, and sending and deleting stay blocked until they allow them there.
      "
    `);
  });

  it("gives the app on this computer as another way where the site comes first", async () => {
    const text = await catalog("figma");
    expect(text.split("\n\n")[0]).toMatchInlineSnapshot(`
      "figma  Figma  figma.com
        Design files, components and variables.
          mcp       https://mcp.figma.com/mcp (not usable: its sign-in takes only a client registered with Figma, which Instrument does not have yet; Figma registers only the clients in its catalog)
          mcp-app   http://127.0.0.1:3845/mcp (none)
        auth: Figma sign-in: Signs in on figma.com in Instrument's browser, on any plan. Figma's own MCP sign-in takes only clients Figma has approved, which Instrument is not.
        docs: https://developers.figma.com/docs/figma-mcp-server/local-server-installation/
        set up: connect_app with "figma", with nothing to set up first. By hand: instrument app new figma --name 'Figma' --web https://www.figma.com/files  (on the web: the user signs in on the site in Instrument's browser and it is worked in a tab)
        its API as well: read files, export frames as images and post comments, among other things. \`instrument app guide figma.api\` lists its main endpoints. connect_app with "figma.api"; the user makes a personal access token and pastes it.
        through the Figma app on this computer instead, when the user asks for that: instrument app new figma --name 'Figma' --mcp http://127.0.0.1:3845/mcp --auth none, then connect_app, whose card walks the user through its steps. Answers only while the Figma desktop app is open with its desktop MCP server on, and takes a Dev or Full seat on a paid plan. It reads the file open in Figma and cannot write to the canvas.
      "
    `);
  });

  it("names the MCP server as the way in when a service has one", async () => {
    const text = await catalog("linear");
    expect(text).toContain(
      "By hand: instrument app new linear --name 'Linear' --mcp https://mcp.linear.app/mcp",
    );
  });

  // The set-up line used to be placeholders (--api <base-url> --auth <kind>)
  // for every service without an MCP server, which the agent filled in and
  // had refused; a keyed API gets its real base, and a service with no way in
  // that a card can open is told so rather than handed a line that cannot run.
  it("sets a keyed API up at its own base", async () => {
    const text = await catalog("front");
    expect(text).toContain(
      "By hand: instrument app new front --name 'Front' --api https://api2.frontapp.com --auth bearer --test",
    );
    expect(text).not.toContain("<base-url>");
  });

  // A key that is not a bearer token is refused exactly like a wrong key, so
  // the entry names the placement and the set-up line carries it: WakaTime's
  // key is HTTP Basic credentials, and the bearer default spends the
  // conversation on 401s the agent has no way to read as a placement problem.
  it("carries a keyed API's own auth placement into the set-up line", async () => {
    const text = await catalog("wakatime");
    expect(text).toContain(
      "By hand: instrument app new wakatime --name 'WakaTime' --api https://api.wakatime.com/api/v1 --auth basic --test",
    );
  });

  // Paper's server runs in its desktop app and wants no sign-in, and the
  // line has to say so, since an MCP app defaults to a sign-in card.
  it("puts --auth none on a keyless MCP server's line", async () => {
    const text = await catalog("paper");
    expect(text).toContain(
      "By hand: instrument app new paper --name 'Paper' --mcp http://127.0.0.1:29979/mcp --auth none",
    );
  });

  // Every way in to these waits on a sign-in client the vendor has to
  // approve, so the line sets the service up on its own site instead.
  it.each([
    [
      "zoom",
      "instrument app new zoom --name 'Zoom' --web https://app.zoom.us/wc/home",
    ],
    // Figma's desktop server needs a paid seat, so a free account is led
    // to the site rather than to a server it cannot turn on.
    [
      "figma",
      "instrument app new figma --name 'Figma' --web https://www.figma.com/files",
    ],
  ])(
    "sets %s up as a web app when every way in needs a client the card cannot make",
    async (slug, line) => {
      const text = await catalog(slug);
      expect(text).toContain(`By hand: ${line} `);
      expect(text).not.toContain("<base-url>");
    },
  );

  // Google's sign-in client is served only to admins, and for them each
  // Google product is set up on its REST API with a sign-in.
  describe("with Google's sign-in client", () => {
    afterEach(resetServedAppCatalog);

    it.each([
      [
        "gmail",
        "instrument app new gmail --name 'Gmail' --api https://gmail.googleapis.com/gmail/v1 --auth oauth --test /users/me/profile",
      ],
      [
        "google-drive",
        "instrument app new google-drive --name 'Google Drive' --api https://www.googleapis.com/drive/v3 --auth oauth --test /about?fields=user",
      ],
    ])("sets %s up on its API", async (slug, line) => {
      serveRegisteredClient(slug, "google-client");
      expect(await catalog(slug)).toContain(`By hand: ${line}\n`);
    });
  });

  // The listing reaches the model through a command's output, which is kept as
  // a head and a tail with the middle dropped. Every entry in full ran to 43KB
  // and came back missing everything from "consensus" to "slack", the agent's
  // own note the only sign the directory it read was a fifth of the real one.
  // Every website by id then grew it to the edge of that cap, so a category
  // names its most used websites and counts the rest, and the listing keeps
  // its size however many websites are added. The other services past a
  // category's most used go by id alone for the same reason.
  it("lists every service but the websites, and counts each category's websites", async () => {
    const text = await catalog();
    expect(truncateMiddle(text).truncated).toBe(false);
    // Room for the services that are not websites to keep growing.
    expect(Buffer.byteLength(text)).toBeLessThan(
      (TRUNCATE_HEAD_BYTES + TRUNCATE_TAIL_BYTES) * 0.9,
    );
    const browsed = searchAppCatalog("");
    const lines = new Set([
      ...[...text.matchAll(/^ {2}(\S+) /gm)].map(([, first]) => first),
      ...text
        .split("\n")
        .filter((line) => line.startsWith(`  ${ALSO_LABEL} `))
        .flatMap((line) => line.slice(ALSO_LABEL.length + 3).split(", ")),
    ]);
    expect(
      browsed
        .filter((entry) => !isWebsiteEntry(entry))
        .map((entry) => entry.slug)
        .filter((slug) => !lines.has(slug)),
    ).toEqual([]);
    const groups = new Map(
      text
        .split("\n\n")
        .slice(1)
        .map((group) => [group.slice(0, group.indexOf("\n")), group]),
    );
    for (const { id, label } of APP_CATEGORIES) {
      const websites = browsed.filter(
        (entry) => entry.category === id && isWebsiteEntry(entry),
      );
      const line = groups
        .get(label)
        ?.split("\n")
        .find((one) => one.startsWith(`  ${WEBSITES_LABEL} `));
      if (websites.length === 0) {
        expect(line).toBeUndefined();
        continue;
      }
      const named = websites.slice(0, 9).map((entry) => entry.slug);
      const more = websites.length - named.length;
      expect(line).toBe(
        `  ${WEBSITES_LABEL} ${named.join(", ")}${more > 0 ? `, and ${more} more: \`instrument app catalog ${id}\`` : ""}`,
      );
    }
  });

  // The listing's pointer: a category's word lists every service in it, most
  // used first and the least used websites by id alone, where a search for
  // the word would also bring back services in other categories whose tagline
  // mentions it.
  it.each(APP_CATEGORIES.map(({ id }) => id))(
    "lists the %s category whole, most used first",
    async (id) => {
      const text = await catalog(id);
      expect(truncateMiddle(text).truncated).toBe(false);
      const inCategory = searchAppCatalog("").filter(
        (entry) => entry.category === id,
      );
      const known = new Set(inCategory.map((entry) => entry.slug));
      const listed = listedSlugs(text).filter((slug) => known.has(slug));
      expect(listed.toSorted()).toEqual([...known].toSorted());
      // A service a chat reaches some other way keeps its line, so only the
      // websites are in order from one end of the listing to the other.
      const websites = inCategory
        .filter(isWebsiteEntry)
        .map((entry) => entry.slug);
      expect(listed.filter((slug) => websites.includes(slug))).toEqual(
        websites,
      );
    },
  );

  // The Money category reached the cap with a line for each service, which
  // would have dropped the ones in the middle with the next few rows.
  it("fits a category many times the size, counting the websites it cannot name", async () => {
    const entries = getAppCatalog();
    applyServedAppCatalog({
      entries: [
        ...entries,
        ...Array.from({ length: 1000 }, (_, n) => ({
          ...entries.find((entry) => entry.slug === "zions-bank")!,
          aliases: [],
          domain: `bank-${n}.example`,
          name: `Zz Example Bank ${n}`,
          slug: `zz-example-bank-${n}`,
        })),
      ],
      entriesHash: "",
      revision: new Date(
        Date.parse(builtInAppCatalogRevision()) + 1000,
      ).toISOString(),
    });
    onTestFinished(resetServedAppCatalog);
    const text = await catalog("money");
    expect(truncateMiddle(text).truncated).toBe(false);
    const more = Number(
      /, and (\d+) more, each found by its name/.exec(text)?.[1],
    );
    const unnamed = searchAppCatalog("")
      .filter((entry) => entry.category === "money")
      .map((entry) => entry.slug)
      .filter((slug) => !listedSlugs(text).includes(slug));
    expect(unnamed.length).toBe(more);
    const last = unnamed.at(-1);
    expect(last).toBe("zz-example-bank-999");
    expect(searchAppCatalog("zz example bank 999")[0]?.slug).toBe(last);
  });

  it("takes a category's name as well as its id", async () => {
    expect(await catalog("Food", "&", "groceries")).toBe(await catalog("food"));
  });

  it.each([
    // A name a person calls the product by.
    ["jira", "atlassian"],
    ["excel", "onedrive"],
    ["imessage", "apple-messages"],
    ["google docs", "google-docs"],
    ["sheets", "google-sheets"],
    // A documentation server comes back when named, and only then.
    ["context7", "context7"],
  ])("answers %s with %s first", async (query, slug) => {
    // Messages is offered only on a Mac.
    onTestFinished(stubPlatform("darwin"));
    expect(searchAppCatalog(query)[0]?.slug).toBe(slug);
  });

  // The vendor's name reaches every product it signs in to, ahead of any
  // service that only mentions it.
  it.each([
    [
      "google",
      [
        "gemini",
        "gmail",
        "google-calendar",
        "google-docs",
        "google-drive",
        "google-sheets",
        "google-slides",
      ],
    ],
    ["microsoft", ["microsoft-copilot", "onedrive", "onenote", "outlook"]],
  ])("answers %s with its products first", (query, slugs) => {
    // Windows Settings is offered only on Windows.
    onTestFinished(stubPlatform("win32"));
    expect(
      searchAppCatalog(query)
        .slice(0, slugs.length)
        .map((entry) => entry.slug)
        .toSorted(),
    ).toEqual(slugs);
  });

  it("keeps documentation servers out of a search that only mentions docs", () => {
    expect(
      searchAppCatalog("docs").filter((entry) => entry.tier === "hidden"),
    ).toEqual([]);
  });

  it("reaches Gmail on the web until its sign-in client is verified, even on a Mac", async () => {
    usePlaces({
      macAppsServer: { args: ["/app/mac-apps.js"], command: "/app/Instrument" },
    });
    expect(await catalogOnMac("gmail")).toContain(
      "By hand: instrument app new gmail --name 'Gmail' --web https://mail.google.com",
    );
  });

  // A query names a service, so an entry that is the thing asked for comes
  // ahead of one that mentions it: "paper" also matches Consensus, whose
  // tagline reads "read what the papers found", and used to answer with it.
  it.each(["paper", "expo", "front", "box", "make"])(
    "answers %s with the service of that name first",
    async (query) => {
      const text = await catalog(query);
      expect(text.startsWith(`${query}  `)).toBe(true);
    },
  );

  // A word like "orders" matches dozens, and those in full are the same wall the
  // bare listing was.
  it("gives a broad query the detail on a few and a line for the rest", async () => {
    const text = await catalog("orders");
    expect(truncateMiddle(text).truncated).toBe(false);
    expect(text).toContain('more match "orders":');
  });
});
