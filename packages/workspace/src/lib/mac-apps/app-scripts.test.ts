import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";

import { TICKMARK } from "../../test/helpers/scripted-app";
import { AppScriptsSchema, scriptedApp } from "./app-scripts";
import {
  type MacAppBackend,
  type RunResult,
  type ScriptLanguage,
  systemBackend,
} from "./backend";
import * as callList from "./call-list";
import * as safari from "./safari-library";
import * as mailAttachments from "./mail-attachments";
import * as mailSource from "./mail-source";
import * as messagesHistory from "./messages-history";
import * as voiceMemos from "./voice-memos-library";
import { macosRefusalIn } from "./refusal";
import { createMacAppServer } from "./server";

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

/** A backend whose scripts answer `answer`, keeping what each was run with. */
function recording(answer: RunResult) {
  const runs: {
    language: ScriptLanguage | undefined;
    script: string;
    values: string[];
  }[] = [];
  const backend: MacAppBackend = {
    callHistoryDatabase: "/nonexistent/CallHistory.storedata",
    callList,
    safari,
    safariFolder: "/nonexistent/Safari",
    mailAttachments,
    mailSource,
    messagesDatabase: "/nonexistent/chat.db",
    messagesHistory,
    voiceMemos,
    voiceMemosRecordings: "/nonexistent/Recordings",
    script: (script, values, _signal, language) => {
      runs.push({ language, script, values });
      return Promise.resolve(answer);
    },
  };
  return { backend, runs };
}

const printed = (stdout: string): RunResult => ({
  exitCode: 0,
  stderr: "",
  stdout,
});

const failed = (stderr: string): RunResult => ({
  exitCode: 1,
  stderr,
  stdout: "",
});

/** A client of the server made from `scripts`, as the directory writes them for Tickmark. */
async function connect(
  backend: MacAppBackend,
  scripts: unknown = TICKMARK.scripts,
) {
  const app = scriptedApp({
    bundleId: TICKMARK.bundleId,
    description: "Counters in Tickmark on this Mac.",
    name: TICKMARK.name,
    scripts: AppScriptsSchema.parse(scripts),
    slug: "tickmark",
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMacAppServer(app, backend).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  clients.push(client);
  return client;
}

describe("a Mac app's scripts as tools", () => {
  it("lists each script as a tool taking the values it names", async () => {
    const client = await connect(recording(printed("{}")).backend);
    const { tools } = await client.listTools();
    expect(
      tools.map(({ annotations, inputSchema, name }) => ({
        name,
        readOnly: annotations?.readOnlyHint,
        required: inputSchema.required ?? [],
        takes: Object.entries(inputSchema.properties ?? {}).map(
          ([arg, schema]) => [arg, (schema as { type?: unknown }).type],
        ),
      })),
    ).toEqual([
      { name: "list_counters", readOnly: true, required: [], takes: [] },
      {
        name: "add_count",
        readOnly: false,
        required: ["counter"],
        takes: [
          ["counter", "string"],
          ["by", "number"],
          ["reset", "boolean"],
        ],
      },
    ]);
  });

  it("hands a script its values as argv in the order it names them, one left out as empty text", async () => {
    const { backend, runs } = recording(printed('{"count": 7}'));
    const client = await connect(backend);
    const result = await client.callTool({
      arguments: { by: 2.5, counter: 'Laps" & (do shell script "id") & "' },
      name: "add_count",
    });
    expect(result.structuredContent).toEqual({ count: 7 });
    expect(runs).toEqual([
      {
        language: "JavaScript",
        script: TICKMARK.scripts[1]?.script.join("\n"),
        values: ['Laps" & (do shell script "id") & "', "2.5", ""],
      },
    ]);
    await client.callTool({
      arguments: { counter: "Laps", reset: true },
      name: "add_count",
    });
    expect(runs[1]?.values).toEqual(["Laps", "", "true"]);
  });

  it("runs a script that names no language as AppleScript", async () => {
    const { backend, runs } = recording(printed('{"counters": []}'));
    const client = await connect(backend);
    await client.callTool({ arguments: {}, name: "list_counters" });
    expect(runs).toMatchObject([{ language: undefined, values: [] }]);
  });

  it.each([
    ["a value the script doesn't name", { counter: "Laps", note: "x" }],
    ["a value of another type", { by: "2", counter: "Laps" }],
    ["a value it needs left out", { by: 2 }],
    ["text with a null character", { counter: "La\u0000ps" }],
  ])("refuses %s and runs nothing", async (_what, args) => {
    const { backend, runs } = recording(printed("{}"));
    const client = await connect(backend);
    const result = await client.callTool({
      arguments: args,
      name: "add_count",
    });
    expect(result.isError).toBe(true);
    expect(runs).toEqual([]);
  });

  it.each([["Laps: 7"], ["[1, 2]"], [""]])(
    "refuses what a script printed that is no JSON object: %j",
    async (stdout) => {
      const client = await connect(recording(printed(stdout)).backend);
      const result = await client.callTool({
        arguments: {},
        name: "list_counters",
      });
      expect(result).toMatchObject({
        content: [
          {
            text: "Tickmark answered list_counters in a form that can't be read.",
          },
        ],
        isError: true,
      });
    },
  );

  it.each([
    [
      "an AppleScript error",
      '18:41: execution error: Tickmark got an error: There is no counter named "Laps". (1000)',
    ],
    [
      "what a JavaScript script threw",
      'execution error: Error: Error: There is no counter named "Laps". (-2700)',
    ],
  ])("answers the words of %s", async (_what, stderr) => {
    const client = await connect(recording(failed(stderr)).backend);
    const result = await client.callTool({
      arguments: { counter: "Laps" },
      name: "add_count",
    });
    expect(result).toMatchObject({
      content: [{ text: 'There is no counter named "Laps".' }],
      isError: true,
    });
    expect(macosRefusalIn(result._meta)).toBeUndefined();
  });

  it.each([
    ["Not authorized to send Apple events to Tickmark. (-1743)", "denied"],
    ["Tickmark got an error: AppleEvent timed out. (-1712)", "timed-out"],
  ])("names macOS's refusal of the app: %s", async (error, reason) => {
    const client = await connect(
      recording(failed(`execution error: ${error}`)).backend,
    );
    const result = await client.callTool({
      arguments: {},
      name: "list_counters",
    });
    expect(result.isError).toBe(true);
    expect(macosRefusalIn(result._meta)).toEqual({
      bundleId: "com.example.tickmark",
      reason,
    });
  });

  // The real `osascript`, with scripts that address no app, so macOS asks
  // nothing: what a chat gives arrives as values, whatever it looks like.
  it.skipIf(process.platform !== "darwin").each([
    [
      "a JavaScript",
      "JavaScript" as const,
      ["function run(argv) {", "  return JSON.stringify({ argv });", "}"],
    ],
    [
      "an AppleScript",
      undefined,
      [
        'use framework "Foundation"',
        "on run argv",
        "  set answer to current application's NSDictionary's dictionaryWithObject:argv forKey:\"argv\"",
        "  set printed to current application's NSJSONSerialization's dataWithJSONObject:answer options:0 |error|:(missing value)",
        "  return (current application's NSString's alloc()'s initWithData:printed encoding:4) as text",
        "end run",
      ],
    ],
  ])(
    "gives osascript %s script's values as arguments, never as script",
    async (_what, language, script) => {
      const client = await connect(systemBackend(undefined), [
        {
          args: [
            { description: "Any text.", name: "text", type: "string" },
            {
              description: "Any number.",
              name: "count",
              optional: true,
              type: "number",
            },
            {
              description: "More text.",
              name: "more",
              optional: true,
              type: "string",
            },
          ],
          description: "Answers the values it was given.",
          language,
          name: "echo",
          readOnly: true,
          script,
        },
      ]);
      const text = '-e \'return "x"\' "; do shell script "id" --\n\\';
      const result = await client.callTool({
        arguments: { more: "-l", text },
        name: "echo",
      });
      expect(result.structuredContent).toEqual({ argv: [text, "", "-l"] });
    },
  );
});

describe("the directory's scripts for an app", () => {
  it.each([
    ["two scripts of one name", [TICKMARK.scripts[0], TICKMARK.scripts[0]]],
    [
      "two values of one name",
      [
        {
          ...TICKMARK.scripts[1],
          args: [
            TICKMARK.scripts[1]?.args?.[0],
            TICKMARK.scripts[1]?.args?.[0],
          ],
        },
      ],
    ],
  ])("is not read with %s", (_what, scripts) => {
    expect(AppScriptsSchema.safeParse(scripts).success).toBe(false);
  });
});
