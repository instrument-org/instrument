import { describe, expect, it } from "vitest";

import { appEventModelNote } from "./app-event-model-text";

describe("the note an app event wakes the chat with", () => {
  it("sends a web app's connection to the browser, not to app call", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            event: "connected",
            name: "Google Drive",
            slug: "google-drive",
            web: "https://drive.google.com",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - The user says they are signed in to Google Drive (google-drive) on the web, in Instrument's browser. It is connected. Work it there: open https://drive.google.com in a tab, where the sign-in holds, or use a tab already open there. No \`instrument app\` call reaches it. If its account is plain (the page you are on shows it, or the user said it), name it: \`instrument app account google-drive '<account>'\`. Don't hunt for it.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("asks for a suggestion of an app the directory doesn't list, only where it wakes the chat", () => {
    const note = (carried: boolean) =>
      appEventModelNote({
        apps: {},
        ...(carried && { carried: true }),
        events: [
          {
            event: "connected",
            name: "Clio",
            slug: "clio",
            suggest: true,
            web: "https://app.clio.com",
          },
        ],
      });
    expect(note(false)).toContain(
      `Clio isn't in the Instrument app directory. Once everything the user asked for is done, call offer_feedback once, just before your last words, with "clio" in \`apps\` beside any other app a note says this of, so they can suggest them together.`,
    );
    expect(note(true)).not.toContain("offer_feedback");
  });

  it("sends a Grok plan sign-in for X to its tools", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            event: "connected",
            name: "X",
            plan: "grok",
            slug: "x",
            web: "https://x.com",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - The user signed in to their Grok subscription on this computer, which X (x) searches on: \`instrument app tools x\` lists its tools, \`instrument app call x search '{"query": "..."}'\` runs one. Signing in to https://x.com itself is separate, in Instrument's browser.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("tells a Grok plan turned down for X as the plan's", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            event: "declined",
            name: "X",
            plan: "grok",
            slug: "x",
            web: "https://x.com",
          },
        ],
        signIns: [
          { name: "X", plan: "grok", slug: "x", standing: "declined" },
          { name: "Linear", slug: "linear", standing: "connected" },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - The user declined to sign in to their Grok subscription, which X (x) searches on. Do not ask again unless they bring it up; say in a line that searching X needs it, and carry on with what you can.
      Every app on your sign-in card is answered, and this is the one note it sends: connected: Linear (linear); skipped by the user: the Grok subscription for X (x). Answer it in one message: which apps are connected, as which account where it is named, and which the user skipped.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("tells an app's key going to a further address as that, with the app working either way", () => {
    const hosts = ["https://uploads.shelfmark.example"];
    const notes = (["connected", "declined"] as const).map((event) =>
      appEventModelNote({
        apps: {},
        events: [{ event, hosts, name: "Shelfmark", slug: "shelfmark" }],
        signIns: [
          { hosts, name: "Shelfmark", slug: "shelfmark", standing: event },
          { name: "Linear", slug: "linear", standing: "connected" },
        ],
      }),
    );
    expect(notes.join("\n")).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - The user allowed Shelfmark's key at https://uploads.shelfmark.example. Send the request again.
      Every app on your sign-in card is answered, and this is the one note it sends: connected: Shelfmark's key at https://uploads.shelfmark.example (shelfmark), Linear (linear). Answer it in one message: which apps are connected, as which account where it is named, and which the user skipped.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>

      <instrument-system-note>
      An app changed:
      - The user turned down sending Shelfmark's key to https://uploads.shelfmark.example. Shelfmark works as before; do not ask again unless they bring it up.
      Every app on your sign-in card is answered, and this is the one note it sends: connected: Linear (linear); skipped by the user: Shelfmark's key at https://uploads.shelfmark.example (shelfmark). Answer it in one message: which apps are connected, as which account where it is named, and which the user skipped.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("has a service's unnamed account asked for before the reply", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [{ event: "connected", name: "Notion", slug: "notion-2" }],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - The user signed in to Notion (notion-2). It is connected. Use it now: \`instrument app tools notion-2\`, then \`instrument app call\`. Its account is not named yet: before you reply, ask the service who it is signed in as (most have a call for the current user or workspace) and name it after the workspace, else the email or login: \`instrument app account notion-2 '<account>'\`.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("asks for no account of an app that has none", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            event: "connected",
            name: "Drafts",
            noAccount: true,
            slug: "drafts",
          },
        ],
      }),
    ).not.toContain("account");
  });

  it("asks for the account of another app of the service that names none", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            account: "Garden Club",
            event: "connected",
            name: "Notion",
            slug: "notion-2",
            unnamedSiblings: ["notion"],
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - The user signed in to Notion (notion-2). It is connected. Use it now: \`instrument app tools notion-2\`, then \`instrument app call\`. It is signed in as Garden Club. notion is another account of this service with none named: before you reply, ask its service who it is signed in as (most have a call for the current user or workspace) and name it after the workspace, else the email or login: \`instrument app account notion '<account>'\`.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("points an API app at requests, since it has no tools to list", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            account: "Library",
            api: true,
            event: "connected",
            name: "Links",
            slug: "links",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - The user signed in to Links (links). It is connected. Use it now: \`instrument app request links GET /path\`. It is signed in as Library.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("says which browser a direct sign-in went through", () => {
    const note = (signedInFrom: "app" | "external") =>
      appEventModelNote({
        apps: {},
        events: [
          {
            account: "Northwind",
            event: "connected",
            name: "Tella",
            signedInFrom,
            slug: "tella",
          },
        ],
      });
    expect(note("external")).toContain(
      "- The user signed in to Tella (tella) in their own browser, outside Instrument. It is connected.",
    );
    expect(note("app")).toContain(
      "- The user signed in to Tella (tella) in Instrument's browser. It is connected.",
    );
  });

  it("names the other sites a sign-in left cookies on, only on the wake", () => {
    const note = (carried: boolean) =>
      appEventModelNote({
        apps: {},
        ...(carried && { carried }),
        events: [
          {
            account: "sam",
            event: "connected",
            name: "Grok",
            signInCookieSites: [
              { cookies: 4, site: "x.com" },
              { cookies: 2, site: "doubleclick.net" },
            ],
            slug: "grok",
            web: "https://grok.com",
          },
        ],
      });
    expect(note(false)).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - The user says they are signed in to Grok (grok) on the web, in Instrument's browser. It is connected. Work it there: open https://grok.com in a tab, where the sign-in holds, or use a tab already open there. No \`instrument app\` call reaches it. It is signed in as sam.
        While they signed in, other sites set cookies in Instrument's browser: x.com (4), doubleclick.net (2). Signing in with another account (with X, with Google) leaves that site signed in here too; ad and analytics sites set cookies on any visit. Before you reply, open each one the user could use as an app and has not set up: one that loads signed in is theirs here too, so set it up (\`instrument app new <slug> --web <url>\`), record it with connect_app's \`signedIn\`, and name it in your reply.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
    expect(note(true)).not.toContain("x.com");
  });

  it("tells this computer's connections to a session last told another's", () => {
    expect(
      appEventModelNote({
        apps: {
          gmail: {
            account: "sam@example.com",
            connected: true,
            fingerprint: "c",
            name: "Gmail",
          },
          linear: { connected: true, fingerprint: "a", name: "Linear" },
          slack: { connected: false, fingerprint: "b", name: "Slack" },
        },
        carried: true,
        events: [],
        otherComputer: true,
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      You were last told about apps on another computer. Each computer has its own sign-ins and keys; on this one:
      - Connected: Gmail (gmail) as sam@example.com, Linear (linear). One with no account here is not named on this computer: any account you were told for it is the other computer's.
      - Not connected here: Slack (slack).
      It is only so you know: answer what the user wrote.
      </instrument-system-note>"
    `);
  });

  it("says a change carried on the user's message is only for knowing", () => {
    expect(
      appEventModelNote({
        apps: {},
        carried: true,
        events: [{ event: "removed", name: "Slack", slug: "slack" }],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      An app changed:
      - Slack (slack) was removed, along with its sign-in or key. Set it up again with \`instrument app new\` only if the user asks for it.
      This changed outside the conversation since your last turn. It is only so you know: answer what the user wrote.
      </instrument-system-note>"
    `);
  });

  it("names the buttons the card has after a sign-in that did not connect", () => {
    const ended = (["refused", "failed", "canceled", "expired"] as const).map(
      (how) =>
        appEventModelNote({
          apps: {},
          events: [
            {
              detail:
                how === "refused"
                  ? "access_denied: AADSTS65001: The user or administrator has not consented to use the application."
                  : how === "failed"
                    ? "HTTP 500: registration failed"
                    : undefined,
              event: "failed",
              name: "Outlook",
              signIn: { ended: how, web: "https://outlook.office.com" },
              slug: "outlook",
            },
          ],
        }).split("\n")[3],
    );
    expect(ended).toMatchInlineSnapshot(`
      [
        "- Outlook (outlook) refused to let Instrument connect directly: access_denied: AADSTS65001: The user or administrator has not consented to use the application. That is the service's rule, not the user declining, and the same sign-in meets it again in any browser. The card has "Fix with Instrument". Say why in a line and wait: do not change the app or call connect_app until they press "Fix with Instrument", which sends you a message asking for another way. With no better one, that is the web: \`instrument app new outlook --web https://outlook.office.com --force\`, at the service's own web app and not a page an error names, then connect_app.",
        "- Signing in to Outlook (outlook) failed: HTTP 500: registration failed. The card has "Fix with Instrument" and "Try again". Say why in a line and wait: do not change the app or call connect_app until they press "Fix with Instrument", which sends you a message asking for another way. With no better one, that is the web: \`instrument app new outlook --web https://outlook.office.com --force\`, at the service's own web app and not a page an error names, then connect_app.",
        "- The user stopped signing in to Outlook (outlook) before it finished. Ask in a line whether to sign in on the web or try again. For the web: \`instrument app new outlook --web https://outlook.office.com --force\`, then connect_app. To try again: connect_app as it is.",
        "- The sign-in to Outlook (outlook) was left unfinished and lapsed. Ask in a line whether to sign in on the web or try again. For the web: \`instrument app new outlook --web https://outlook.office.com --force\`, then connect_app. To try again: connect_app as it is.",
      ]
    `);
  });

  it("leaves the site to find when none is known", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            event: "failed",
            name: "Acme",
            signIn: { ended: "failed" },
            slug: "acme",
          },
        ],
      }).split("\n")[3],
    ).toMatchInlineSnapshot(
      `"- Signing in to Acme (acme) failed. The card has "Fix with Instrument" and "Try again". Say why in a line and wait: do not change the app or call connect_app until they press "Fix with Instrument", which sends you a message asking for another way. With no better one, that is the web: \`instrument app new acme --web <the service's site> --force\`, at the service's own web app and not a page an error names, then connect_app."`,
    );
  });

  it("keeps a decline a decline", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [{ event: "declined", name: "Outlook", slug: "outlook" }],
      }).split("\n")[3],
    ).toMatchInlineSnapshot(
      `"- The user declined to connect Outlook (outlook). Do not ask again unless they bring it up; say what you cannot do without it, in a line, and carry on with what you can."`,
    );
  });

  it("says a card with several apps is answered once, with what the user did on each", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            account: "you@example.com",
            event: "connected",
            name: "Gmail",
            slug: "gmail",
          },
          {
            account: "you@example.com",
            event: "connected",
            name: "Google Drive",
            slug: "drive",
          },
          { event: "declined", name: "Google Slides", slug: "slides" },
        ],
        signIns: [
          {
            account: "you@example.com",
            name: "Google Drive",
            slug: "drive",
            standing: "connected",
          },
          { name: "Google Slides", slug: "slides", standing: "declined" },
          {
            account: "you@example.com",
            name: "Gmail",
            slug: "gmail",
            standing: "connected",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Apps changed:
      - The user signed in to Gmail (gmail). It is connected. Use it now: \`instrument app tools gmail\`, then \`instrument app call\`. It is signed in as you@example.com.
      - The user signed in to Google Drive (drive). It is connected. Use it now: \`instrument app tools drive\`, then \`instrument app call\`. It is signed in as you@example.com.
      - The user declined to connect Google Slides (slides). Do not ask again unless they bring it up; say what you cannot do without it, in a line, and carry on with what you can.
      Every app on your sign-in card is answered, and this is the one note it sends: connected: Google Drive (drive) as you@example.com, Gmail (gmail) as you@example.com; skipped by the user: Google Slides (slides). Answer it in one message: which apps are connected, as which account where it is named, and which the user skipped.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("says where a card stands when one of its sign-ins does not connect", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [{ event: "failed", name: "Google Docs", slug: "docs" }],
        signIns: [
          {
            account: "you@example.com",
            name: "Google Drive",
            slug: "drive",
            standing: "connected",
          },
          { name: "Google Docs", slug: "docs", standing: "failed" },
          { name: "Gmail", slug: "gmail", standing: "waiting" },
        ],
      }).split("\n")[4],
    ).toMatchInlineSnapshot(
      `"Your sign-in card as it stands: connected: Google Drive (drive) as you@example.com; did not connect: Google Docs (docs); not answered yet: Gmail (gmail). The card shows the user the count, so leave it out; you are woken once more when no app on it is waiting."`,
    );
  });

  it("names an app the card's call could not ask for, for the reply to mention", () => {
    expect(
      appEventModelNote({
        apps: {},
        events: [
          {
            account: "you@example.com",
            event: "connected",
            name: "Gmail",
            slug: "gmail",
          },
          { event: "declined", name: "Google Slides", slug: "slides" },
        ],
        notOnCard: [
          {
            reason:
              'No app is "google-docs": no APP.md in Apps/ gives that as its id. Write the app\'s folder first (`instrument app new`), then ask.',
            slug: "google-docs",
          },
        ],
        signIns: [
          { name: "Google Slides", slug: "slides", standing: "declined" },
          {
            account: "you@example.com",
            name: "Gmail",
            slug: "gmail",
            standing: "connected",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Apps changed:
      - The user signed in to Gmail (gmail). It is connected. Use it now: \`instrument app tools gmail\`, then \`instrument app call\`. It is signed in as you@example.com.
      - The user declined to connect Google Slides (slides). Do not ask again unless they bring it up; say what you cannot do without it, in a line, and carry on with what you can.
      Every app on your sign-in card is answered, and this is the one note it sends: connected: Gmail (gmail) as you@example.com; skipped by the user: Google Slides (slides). Answer it in one message: which apps are connected, as which account where it is named, and which the user skipped.
      Never on the card, so not connected: an app your connect_app call named that could not be asked for:
      - google-docs: No app is "google-docs": no APP.md in Apps/ gives that as its id. Write the app's folder first (\`instrument app new\`), then ask.
      Your reply names each of these as not connected and says what it needs, beside what the card settled; the user has not seen this.
      Nobody typed anything; this note is why you are awake. Tell the user in one line where things stand, and finish what they asked for if it was waiting on this.
      </instrument-system-note>"
    `);
  });

  it("tells an app's further connections as its API and its tools, each by its own name", () => {
    const ways = [
      { api: true as const, name: "Asana", slug: "asana.api" },
      { name: "Garden Planner", slug: "garden-planner.tools" },
    ];
    expect(
      (["connected", "added", "disconnected", "removed"] as const).map(
        (event) =>
          appEventModelNote({
            apps: {},
            carried: true,
            events: ways.map((way) => ({ ...way, event })),
          })
            .split("\n")
            .filter((line) => line.startsWith("- "))
            .join("\n"),
      ),
    ).toMatchInlineSnapshot(`
      [
        "- The user signed in to Asana's API (asana.api). It is connected. Use it now: \`instrument app request asana.api GET /path\`. Its account is not named yet: before you reply, ask the service who it is signed in as (most have a call for the current user or workspace) and name it after the workspace, else the email or login: \`instrument app account asana.api '<account>'\`.
      - The user signed in to Garden Planner's tools (garden-planner.tools). It is connected. Use it now: \`instrument app tools garden-planner.tools\`, then \`instrument app call\`. Its account is not named yet: before you reply, ask the service who it is signed in as (most have a call for the current user or workspace) and name it after the workspace, else the email or login: \`instrument app account garden-planner.tools '<account>'\`.",
        "- Asana's API (asana.api) was set up outside this conversation, so your list of apps does not show it. \`instrument app list\` says where it stands.
      - Garden Planner's tools (garden-planner.tools) was set up outside this conversation, so your list of apps does not show it. \`instrument app list\` says where it stands.",
        "- Asana's API (asana.api) was disconnected. Its tools and requests will refuse until it is connected again.
      - Garden Planner's tools (garden-planner.tools) was disconnected. Its tools and requests will refuse until it is connected again.",
        "- Asana's API (asana.api) was removed, along with its sign-in or key. Set it up again with \`instrument app new\` only if the user asks for it.
      - Garden Planner's tools (garden-planner.tools) was removed, along with its sign-in or key. Set it up again with \`instrument app new\` only if the user asks for it.",
      ]
    `);
  });

  it("lists an app's further connections after it on another computer", () => {
    expect(
      appEventModelNote({
        apps: {
          asana: {
            account: "sam@example.com",
            connected: true,
            fingerprint: "a",
            name: "Asana",
            ways: {
              api: { api: true, connected: true },
              tools: { connected: false },
            },
          },
        },
        carried: true,
        events: [],
        otherComputer: true,
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      You were last told about apps on another computer. Each computer has its own sign-ins and keys; on this one:
      - Connected: Asana (asana) as sam@example.com, Asana's API (asana.api). One with no account here is not named on this computer: any account you were told for it is the other computer's.
      - Not connected here: Asana's tools (asana.tools).
      It is only so you know: answer what the user wrote.
      </instrument-system-note>"
    `);
  });
});
