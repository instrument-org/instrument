import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import {
  type RecordedAppGuide,
  withAppGuideHandOffs,
} from "../apps/guide-hand-off";
import { runtimeLayout } from "../runtime-dir";
import {
  CommandRuns,
  runDispatched,
  withCommandRuns,
} from "../shell-commands/command-runs";
import { withRaisedAsks } from "../shell-commands/raised-asks";
import {
  type WindowPictures,
  withWindowPictures,
} from "../shell-commands/window-pictures";
import { cliSubcommands, generatedCommand } from "./cli";
import { type CapabilityScope, capabilityContexts } from "./context";
import {
  type Capability,
  CapabilityFailure,
  defineCapability,
  HintedFailure,
} from "./define";
import { unavailableReason } from "./admit";
import { describeCapabilities, dispatch } from "./dispatch";
import { CAPABILITIES } from "./registry";
import {
  AGENT_BROWSER_STUB_MESSAGE,
  ensureAgentBrowserStub,
  ensureInstrumentStub,
  INSTRUMENT_STUB_MESSAGE,
} from "./stub";
import { openStepFacts, recordAppCall } from "../transcript/step-facts";
import { workspacePlaces } from "../workspace-places";
import {
  createMockServices,
  NO_APP,
  WHOLE_APP,
} from "../../test/helpers/mock-services";

const scope: CapabilityScope = {
  chatId: ChatIdSchema.parse("capabilities-test"),
  role: "task",
  services: createMockServices(NO_APP),
  sessionId: StoreId.newSessionId(),
};

/** Hands its input back, gated by `gate` on its `app`. */
const echo = defineCapability({
  gate: ({ app }) =>
    Promise.resolve(
      app === "closed"
        ? { kind: "refused", message: `"closed" is not connected.` }
        : app === "asks"
          ? {
              ask: { kind: "app", target: "asks" },
              kind: "ask",
              message: "using asks needs the person's yes.",
            }
          : app === "mac"
            ? { askId: "ask-1", kind: "card", message: "macOS is asking." }
            : app === "guided"
              ? {
                  guides: [
                    {
                      app,
                      parts: [{ app, guide: "# Guide\n\nPages are 25." }],
                    },
                  ],
                  kind: "read-first",
                }
              : app === "both"
                ? {
                    guides: [
                      {
                        app: "docs",
                        parts: [
                          { app: "docs", guide: "# Docs\n\nPOST /documents." },
                        ],
                      },
                      {
                        app: "gmail",
                        parts: [
                          { app: "gmail", guide: "# Gmail\n\nDrafts only." },
                        ],
                      },
                    ],
                    kind: "read-first",
                  }
                : { kind: "allowed" },
    ),
  input: z.object({
    app: z.string({ error: "an app slug is required." }),
    count: z.number().optional(),
    data: z.json().optional(),
    labels: z.array(z.string()).optional(),
    params: z.record(z.string(), z.string()).default({}),
    start_time: z.string().optional(),
    verbose: z.boolean().optional(),
  }),
  name: "test.echo",
  output: z.json(),
  run: (input) =>
    input.app === "broken"
      ? Promise.reject(new CapabilityFailure("the service said no."))
      : input.app === "strict"
        ? Promise.reject(
            new HintedFailure("no such page.", "\nThe tool refused the call."),
          )
        : Promise.resolve(z.json().parse(input)),
  summary: "Hands its input back.",
  surfaces: {
    cli: {
      flagNames: { params: "param" },
      help: "For tests.",
      positional: ["app", "data"],
      stdin: "data",
      words: ["test", "echo"],
    },
    script: { positional: ["app"] },
  },
  text: (output) => JSON.stringify(output),
});

const chatOnly = defineCapability({
  input: z.object({}),
  name: "test.chat_only",
  output: z.object({}),
  run: () => Promise.resolve({}),
  summary: "Only the chat has it.",
  surfaces: { cli: { help: "", words: ["test", "chat-only"] }, script: {} },
  text: () => "",
  where: { roles: ["chat"] },
});

const cliOnly = defineCapability({
  input: z.object({}),
  name: "test.cli_only",
  output: z.object({}),
  run: () => Promise.resolve({}),
  summary: "Never in a script.",
  surfaces: { cli: { help: "", words: ["test", "cli-only"] } },
  text: () => "done",
});

/** Declares its fields in camelCase, as a model tool's capability does. */
const camel = defineCapability({
  input: z.object({ maxCharacters: z.number().optional(), url: z.string() }),
  name: "test.camel",
  output: z.json(),
  run: (input) => Promise.resolve(z.json().parse(input)),
  summary: "Hands its input back.",
  surfaces: { script: { positional: ["url"] } },
  text: (output) => JSON.stringify(output),
});

/** Fails by its render, as `app test` does. */
const failing = defineCapability({
  input: z.object({}),
  name: "test.failing",
  output: z.object({ passed: z.boolean() }),
  render: () => ({ exitCode: 1, stderr: "failed\n", stdout: "" }),
  run: () => Promise.resolve({ passed: false }),
  summary: "Always fails.",
  surfaces: { cli: { help: "", words: ["test", "failing"] } },
  text: () => "failed",
});

/** A PNG header for a 4x2 picture, enough for its size to be read. */
const PICTURE = Buffer.concat([
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"),
  Buffer.from([0, 0, 0, 4, 0, 0, 0, 2]),
]);

/** Takes a picture of the window, as `window look` does. */
const picture = defineCapability({
  input: z.object({}),
  name: "test.picture",
  output: z.object({}),
  run: (_input, ctx) => {
    ctx.windowPicture(PICTURE);
    return Promise.resolve({});
  },
  summary: "Takes a picture.",
  surfaces: { cli: { help: "", words: ["test", "picture"] } },
  text: () => "The picture is with this result.",
});

const REGISTRY: readonly Capability[] = [
  echo,
  camel,
  chatOnly,
  cliOnly,
  failing,
  picture,
];

async function cli(args: string[], stdin = "", runs = new CommandRuns()) {
  const command = generatedCommand(
    {
      name: "instrument test",
      scope,
      usage: (lines) => lines.join("\n"),
      word: "test",
    },
    REGISTRY,
  );
  const fs = new InMemoryFs();
  const recorded: RecordedAppGuide[] = [];
  const asks: string[] = [];
  const result = await withRaisedAsks(asks, () =>
    withAppGuideHandOffs(recorded, () =>
      withCommandRuns(runs, () =>
        runDispatched("instrument", "instrument", () =>
          command.execute(
            args,
            createCommandContext({
              cwd: "/work",
              env: new Map(),
              fs,
              stdin: stdin ? encodeUtf8ToBytes(stdin) : EMPTY_BYTES,
            }),
          ),
        ),
      ),
    ),
  );
  return { asks, fs, recorded, ...result };
}

describe("the generated command line", () => {
  it.each([
    ["an unknown subcommand", ["nope"], 'unknown subcommand "nope".'],
    [
      "an unknown flag",
      ["echo", "beacon", "--nope"],
      "unknown flag --nope on `instrument test echo`.",
    ],
    ["a failure with a hint after it", ["echo", "strict"], "no such page."],
    [
      "a guide to read first",
      ["echo", "guided"],
      expect.stringMatching(
        /^Not sent \(exit 3\): before the first request to "guided", its guide\..*stops here again\.$/s,
      ),
    ],
  ])(
    "records what went wrong apart from what follows it: %s",
    async (_what, args, error) => {
      const runs = new CommandRuns();
      await cli(args, "", runs);
      expect(runs.rows()).toMatchObject([{ error, failed: 1 }]);
    },
  );

  it("reads positional words, typed flags, repeated flags and pairs", async () => {
    const result = await cli([
      "echo",
      "beacon",
      '{"a":1}',
      "--count",
      "3",
      "--labels",
      "bug",
      "--labels",
      "ui",
      "--param",
      "state=open",
      "--start-time",
      "today",
      "--verbose",
    ]);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      app: "beacon",
      count: 3,
      data: { a: 1 },
      labels: ["bug", "ui"],
      params: { state: "open" },
      start_time: "today",
      verbose: true,
    });
  });

  it("takes a JSON field from stdin, and text where it is not JSON", async () => {
    expect(
      JSON.parse((await cli(["echo", "beacon"], '{"from":"stdin"}')).stdout),
    ).toMatchObject({ data: { from: "stdin" } });
    expect(
      JSON.parse((await cli(["echo", "beacon", "plain words"])).stdout),
    ).toMatchObject({ data: "plain words" });
    expect(
      JSON.parse((await cli(["echo", "beacon", '"quoted"'])).stdout),
    ).toMatchObject({ data: '"quoted"' });
  });

  it("prints the whole result with --json, and writes it with --out", async () => {
    expect((await cli(["echo", "beacon", "--json"])).stdout).toBe(
      '{"app":"beacon","params":{}}\n',
    );
    const written = await cli(["echo", "beacon", "--out", "out.json"]);
    expect(written.stdout).toMatchInlineSnapshot(`
      "Wrote out.json: JSON, an object with keys "app", "params", 28 bytes.
      "
    `);
    expect(await written.fs.readFile("/work/out.json")).toBe(
      '{"app":"beacon","params":{}}\n',
    );
    const json = await cli(["cli-only", "--json", "--out", "out.json"]);
    expect(await json.fs.readFile("/work/out.json")).toBe("{}\n");
  });

  it("writes a picture the call took with --out, still showing it to the model", async () => {
    const pictures: WindowPictures = {};
    const written = await withWindowPictures(pictures, () =>
      cli(["picture", "--out", "look.png"]),
    );
    expect(written.stdout).toMatchInlineSnapshot(`
      "Wrote look.png: a PNG of the window, 4x2 px, 24 bytes.
      The picture is with this result.
      "
    `);
    expect(
      Buffer.from(await written.fs.readFileBuffer("/work/look.png")),
    ).toEqual(PICTURE);
    expect(pictures.last).toEqual(PICTURE);
  });

  it.each([[["--json"]], [["--out", "out.txt"]], [[]]])(
    "keeps a rendered failure's exit code with %j",
    async (flags) => {
      expect((await cli(["failing", ...flags])).exitCode).toBe(1);
    },
  );

  it.each([
    ["closed", 1, 'instrument test: "closed" is not connected.\n'],
    ["asks", 1, "instrument test: using asks needs the person's yes.\n"],
    ["mac", 2, "macOS is asking.\n"],
    ["broken", 1, "instrument test: the service said no.\n"],
  ])("answers a call to %s with exit %d", async (app, exitCode, stderr) => {
    const result = await cli(["echo", app]);
    expect(result).toMatchObject({ exitCode, stderr, stdout: "" });
  });

  it.each([[[]], [["help"]], [["-h"]]])(
    "prints the usage for %j",
    async (args) => {
      const result = await cli(args);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toMatch(/^ {2}instrument test echo /);
      expect(result.stdout).toContain("instrument test cli-only");
    },
  );

  it("prints one subcommand's usage for --help after it", async () => {
    const result = await cli(["cli-only", "--help"]);
    expect(result).toMatchObject({
      exitCode: 0,
      stdout: "  instrument test cli-only\n      Never in a script.\n",
    });
  });

  it("takes the word stdin can give as a flag too, and only once", async () => {
    const flagged = await cli(["echo", "beacon", "--data", '{"from":"flag"}']);
    expect(JSON.parse(flagged.stdout)).toMatchObject({
      data: { from: "flag" },
    });
    const twice = await cli(["echo", "beacon", "{}", "--data", "{}"]);
    expect(twice).toMatchObject({
      exitCode: 1,
      stderr:
        'instrument test: the data was given twice, as "{}" and as --data.\n',
    });
  });

  it("refuses a subcommand it does not have, with the usage", async () => {
    const result = await cli(["frob"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(
      /^instrument test: unknown subcommand "frob"\.\n\n {2}instrument test echo /,
    );
  });

  it("refuses an unknown flag with the one form it takes", async () => {
    const result = await cli(["cli-only", "--nope"]);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument test: unknown flag --nope on \`instrument test cli-only\`.

        instrument test cli-only
            Never in a script.
      "
    `);
  });

  it("raises the card a gate says is up", async () => {
    expect((await cli(["echo", "mac"])).asks).toEqual(["ask-1"]);
  });

  it("sends nothing before the guide is read: the guide on stderr, exit 3, the hand-off recorded", async () => {
    const result = await cli(["echo", "guided"]);
    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatchInlineSnapshot(`
      "Not sent (exit 3): before the first request to "guided", its guide. Read it, then repeat the request. A guide counts as read only where its output is shown: this one, or \`instrument app guide <slug>\` printed whole. One sent to /dev/null or cut with head does not count, and the next request stops here again.

      # Guide

      Pages are 25.
      "
    `);
    expect(result.recorded).toEqual([
      expect.objectContaining({ app: "guided", printed: result.stderr }),
    ]);
  });

  it("says what the schema says of a missing field", async () => {
    const result = await cli(["echo"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("instrument test: an app slug is required.\n");
  });

  it("lists each capability in the usage from its schema", async () => {
    expect((await cli(["help"])).stdout).toMatchInlineSnapshot(`
      "  instrument test echo <app> ['<data>'] [--count <count>] [--labels <labels>]... [--param <key>=<value>]... [--start-time <start-time>] [--verbose] [<<'EOF' ... EOF]
            Hands its input back.
            For tests.
        instrument test chat-only
            Only the chat has it.
        instrument test cli-only
            Never in a script.
        instrument test failing
            Always fails.
        instrument test picture
            Takes a picture."
    `);
  });
});

describe("dispatch", () => {
  const script = capabilityContexts(scope, "script")();

  it("gives a script's camelCase field the name the capability declares", async () => {
    const answer = await dispatch(
      "test.echo",
      { app: "beacon", startTime: "today" },
      script,
      REGISTRY,
    );
    expect(answer).toMatchObject({ output: { start_time: "today" } });
  });

  it("gives a Python script's snake_case field the camelCase name a tool's capability declares", async () => {
    const answer = await dispatch(
      "test.camel",
      { max_characters: 5, url: "https://example.com" },
      script,
      REGISTRY,
    );
    expect(answer).toMatchObject({
      output: { maxCharacters: 5, url: "https://example.com" },
    });
  });

  it("frames the guide for a script, which runs again rather than repeating a command", async () => {
    const answer = await dispatch(
      "test.echo",
      { app: "guided" },
      script,
      REGISTRY,
    );
    expect(answer).toMatchObject({
      error: {
        kind: "read-first",
        message: expect.stringMatching(/^Not sent: .* run the script again\./),
      },
    });
  });

  // The exact words the model reads, kept so review shows a change to them.
  it("says what a script had already sent when a later call stops for a guide", async () => {
    const partId = StoreId.newPartId();
    openStepFacts({
      chatId: scope.chatId,
      messageId: StoreId.newMessageId(),
      sessionId: scope.sessionId,
      step: partId,
    });
    for (const [tool, failed] of [
      ["POST", false],
      ["POST", false],
      ["GET", false],
      ["DELETE", true],
    ] as const) {
      recordAppCall(partId, { app: "mail", failed, ms: 1, tool });
    }
    const answer = await dispatch(
      "test.echo",
      { app: "guided" },
      capabilityContexts({ ...scope, partId }, "script")(),
      REGISTRY,
    );
    expect(
      "error" in answer && answer.error.message.split("\n")[0],
    ).toMatchInlineSnapshot(
      `"Not sent: before the first request to "guided", its guide. Read it, then run only the rest of the script: what it did before this went through (mail POST ×2), and running it whole does that again. A guide counts as read only where its output is shown: this one, or \`instrument app guide <slug>\` printed whole. One sent to /dev/null or cut with head does not count, and the next request stops here again."`,
    );
  });

  it("hands every guide in the error over in one, each recorded", async () => {
    const recorded: RecordedAppGuide[] = [];
    const answer = await withAppGuideHandOffs(recorded, () =>
      dispatch("test.echo", { app: "both" }, script, REGISTRY),
    );
    expect("error" in answer && answer.error.message).toMatchInlineSnapshot(`
      "Not sent: before the first request to "docs" and "gmail", the connected API apps whose guides are not read yet. Read them, then run the script again. A guide counts as read only where its output is shown: this one, or \`instrument app guide <slug>\` printed whole. One sent to /dev/null or cut with head does not count, and the next request stops here again.

      --- the guide to "docs" ---

      # Docs

      POST /documents.

      --- the guide to "gmail" ---

      # Gmail

      Drafts only.
      "
    `);
    expect(recorded.map(({ app }) => app)).toEqual(["docs", "gmail"]);
  });

  it("refuses a call once its command is stopped, with nothing run", async () => {
    const stop = new AbortController();
    stop.abort();
    const stopped = capabilityContexts(scope, "script")(stop.signal);
    expect(await dispatch("test.echo", { app: "beacon" }, stopped, REGISTRY))
      .toMatchInlineSnapshot(`
      {
        "error": {
          "kind": "refused",
          "message": "The command was stopped, so instrument takes no more calls from it.",
        },
      }
    `);
  });

  it("refuses what the shell's role does not have", async () => {
    expect(await dispatch("test.chat_only", {}, script, REGISTRY))
      .toMatchInlineSnapshot(`
      {
        "error": {
          "kind": "refused",
          "message": "only the chat has test.chat_only. Say in your report what the chat should do with it.",
        },
      }
    `);
  });

  it("keeps a capability off the surface it is not on", async () => {
    expect(await dispatch("test.cli_only", {}, script, REGISTRY)).toEqual({
      error: {
        kind: "failed",
        message: 'there is no capability "test.cli_only".',
      },
    });
  });

  it("describes only what a script in this shell may call", () => {
    expect(
      describeCapabilities(script, REGISTRY).map(({ name, positional }) => ({
        name,
        positional,
      })),
    ).toEqual([
      { name: "test.echo", positional: ["app"] },
      { name: "test.camel", positional: ["url"] },
    ]);
  });
});

describe("the registry", () => {
  // The tabs and nothing else an app has, so the lists are the same on every
  // platform: printing is some platforms' alone.
  const services = createMockServices({
    ...NO_APP,
    tabHost: WHOLE_APP.tabHost,
  });
  const script = capabilityContexts({ ...scope, services }, "script")();

  // Setting an app up is the agent's own step, with its output in front of
  // it, and the turn-enders are model tools that end the turn: neither is a
  // script's to call. Neither is keeping a memory, changing what is in front
  // of the person, or starting and steering tasks. Reads and the web and
  // image tools are.
  it("puts reads and the web and image tools on the script surface, and app setup off it", () => {
    expect(
      describeCapabilities(script)
        .map(({ name }) => name)
        .toSorted(),
    ).toMatchInlineSnapshot(`
      [
        "apps.call",
        "apps.list",
        "apps.read",
        "apps.request",
        "apps.resources",
        "apps.tools",
        "browser.run",
        "chats.history",
        "images.generate",
        "memory.list",
        "memory.show",
        "projects.icons",
        "projects.list",
        "web.fetch",
        "web.search",
        "window.list",
        "window.read",
      ]
    `);
  });

  it("gives a task's script the reads alone", () => {
    expect(
      describeCapabilities(
        capabilityContexts({ ...scope, role: "task", services }, "script")(),
      )
        .map(({ name }) => name)
        .toSorted(),
    ).toMatchInlineSnapshot(`
      [
        "apps.call",
        "apps.list",
        "apps.read",
        "apps.request",
        "apps.resources",
        "apps.tools",
        "browser.run",
        "chats.history",
        "images.generate",
        "memory.list",
        "memory.show",
        "projects.icons",
        "projects.list",
        "web.fetch",
        "web.search",
        "window.list",
        "window.read",
      ]
    `);
  });

  // The chat's and a task's shells differ only by these: a task reads the
  // window, the memories and another task's log, and changes none of them.
  it("leaves out of a task what only the chat has, each saying what to do instead", () => {
    expect(
      Object.fromEntries(
        CAPABILITIES.flatMap((capability) => {
          const refused = unavailableReason(capability, "task", services);
          return refused === undefined ? [] : [[capability.name, refused]];
        }),
      ),
    ).toMatchInlineSnapshot(`
      {
        "apps.disconnect": "only the chat sets up and changes apps, since every chat uses them. End your last message with a needs fence naming the app and what it needs (set up, connected, or changed); the chat does it and sends you on.",
        "apps.icon": "only the chat sets up and changes apps, since every chat uses them. End your last message with a needs fence naming the app and what it needs (set up, connected, or changed); the chat does it and sends you on.",
        "apps.new": "only the chat sets up and changes apps, since every chat uses them. End your last message with a needs fence naming the app and what it needs (set up, connected, or changed); the chat does it and sends you on.",
        "apps.rename": "only the chat sets up and changes apps, since every chat uses them. End your last message with a needs fence naming the app and what it needs (set up, connected, or changed); the chat does it and sends you on.",
        "apps.test": "only the chat sets up and changes apps, since every chat uses them. End your last message with a needs fence naming the app and what it needs (set up, connected, or changed); the chat does it and sends you on.",
        "bookmarks.add": "only the chat changes the user's bookmarks. Say in your report what the chat should change.",
        "bookmarks.address": "only the chat changes the user's bookmarks. Say in your report what the chat should change.",
        "bookmarks.move": "only the chat changes the user's bookmarks. Say in your report what the chat should change.",
        "bookmarks.newFolder": "only the chat changes the user's bookmarks. Say in your report what the chat should change.",
        "bookmarks.remove": "only the chat changes the user's bookmarks. Say in your report what the chat should change.",
        "bookmarks.rename": "only the chat changes the user's bookmarks. Say in your report what the chat should change.",
        "chats.archive": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.list": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.mark_read": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.mark_unread": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.new": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.project": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.rename": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.schedule": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.send": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.star": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.stop": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.unarchive": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "chats.unstar": "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.",
        "computers.list": "you are a task the chat started, and the chat alone starts and steers tasks. Do your assignment here, and say in your report what is left.",
        "location.get": "location.get is not available on this computer.",
        "maps.order": "maps.order is not available on this computer.",
        "maps.picture": "maps.picture is not available on this computer.",
        "maps.place": "maps.place is not available on this computer.",
        "maps.route": "maps.route is not available on this computer.",
        "maps.search": "maps.search is not available on this computer.",
        "maps.street": "maps.street is not available on this computer.",
        "maps.times": "maps.times is not available on this computer.",
        "memory.forget": "only the chat saves and forgets memories. Say in your report what the chat should remember or forget.",
        "memory.save": "only the chat saves and forgets memories. Say in your report what the chat should remember or forget.",
        "message.done": "only the chat marks its message cards done. Say in your report what you did.",
        "pictures.sort": "pictures.sort is not available on this computer.",
        "printers.jobs": "printers.jobs is not available on this computer.",
        "printers.list": "printers.list is not available on this computer.",
        "printers.preview": "printers.preview is not available on this computer.",
        "printers.print": "only the chat prints. Say in your report what to print and with which settings.",
        "printers.show": "printers.show is not available on this computer.",
        "projects.add_folder": "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.",
        "projects.create": "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.",
        "projects.instructions": "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.",
        "projects.remove_folder": "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.",
        "projects.retire": "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.",
        "projects.set": "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.",
        "projects.unretire": "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.",
        "question.withdraw": "only the chat asks the user questions, and only it takes one down.",
        "settings.set": "only the chat changes the user's settings. Say in your report what the chat should change.",
        "task.list": "you are a task the chat started, and the chat alone starts and steers tasks. Do your assignment here, and say in your report what is left.",
        "task.new": "you are a task the chat started, and the chat alone starts and steers tasks. Do your assignment here, and say in your report what is left.",
        "task.send": "you are a task the chat started, and the chat alone starts and steers tasks. Do your assignment here, and say in your report what is left.",
        "task.stop": "you are a task the chat started, and the chat alone starts and steers tasks. Do your assignment here, and say in your report what is left.",
        "window.back": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.close": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.forward": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.group": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.join": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.look": "only the chat looks at the user's window, while it answers them. Say in your report what you would need to know about it.",
        "window.move": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.name": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.new": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.pin": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.place": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.project": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.restore": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.show": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.unpin": "only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.",
        "window.wait": "only the chat hands the user a page. End your last message with a needs fence naming the tab and what the user has to do there (sign in, prove they are a person); the chat asks them and sends you on.",
      }
    `);
  });

  it("generates every instrument subcommand", () => {
    expect(
      Object.fromEntries(
        ["activity", "app", "memory", "task", "window"].map((word) => [
          word,
          Object.keys(cliSubcommands(word).subcommands).toSorted(),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "activity": [
          "list",
        ],
        "app": [
          "account",
          "call",
          "catalog",
          "disconnect",
          "guide",
          "icon",
          "list",
          "new",
          "read",
          "rename",
          "request",
          "resources",
          "setup",
          "site",
          "test",
          "tool",
          "tools",
        ],
        "memory": [
          "forget",
          "list",
          "save",
          "show",
        ],
        "task": [
          "list",
          "log",
          "new",
          "send",
          "stop",
        ],
        "window": [
          "back",
          "close",
          "forward",
          "group",
          "history",
          "join",
          "list",
          "look",
          "move",
          "name",
          "new",
          "pin",
          "place",
          "project",
          "read",
          "restore",
          "show",
          "sites",
          "unpin",
          "wait",
        ],
      }
    `);
  });
});

describe.skipIf(process.platform === "win32")("the instrument program", () => {
  it("tells a script that runs it how to reach instrument, and exits 127", async () => {
    await ensureInstrumentStub();
    const result = spawnSync(
      path.join(runtimeLayout(workspacePlaces().runtimeDir).bin, "instrument"),
      ["app", "list"],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(127);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(`${INSTRUMENT_STUB_MESSAGE}\n`);
  });
});

describe.skipIf(process.platform === "win32")(
  "the agent-browser program",
  () => {
    it("tells a script that runs it how its own call reaches the browser, and exits 127", async () => {
      await ensureAgentBrowserStub();
      const result = spawnSync(
        path.join(
          runtimeLayout(workspacePlaces().runtimeDir).bin,
          "agent-browser",
        ),
        ["eval", "document.title"],
        { encoding: "utf8" },
      );
      expect(result.status).toBe(127);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe(`${AGENT_BROWSER_STUB_MESSAGE}\n`);
      expect(result.stderr).toMatchInlineSnapshot(`
        "agent-browser: agent-browser runs in Instrument's shell, not from a program, so a script cannot start it as one. A script calls it with the same words and gets back what it printed:
          Python: import instrument; out = instrument.browser("eval", js)
          Node: const out = await instrument.browser("eval", js)
        A loop in the shell repeats steps too (for n in 1 2 3; do agent-browser eval --stdin < step.js; done).
        "
      `);
    });
  },
);
