import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { emptySources, outlineRecord } from "../lib/report-outline";
import { ChatIdSchema } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import {
  createMockChatConfig,
  MOCK_WORKSPACE_DIRS,
} from "../test/helpers/mock-chat-config";
import { resetMockWorkspace } from "../test/helpers/mock-workspace-files";
import { runTool } from "../test/helpers/run-tool";
import { TOOLS } from "./all";

const model = createMockAIGatewayModel();
const { chatId } = createMockChatConfig(ChatIdSchema.parse("test"), {
  model,
});

const GREP_FILE_CONTENT = `This is a test file for grep functionality.

It contains multiple lines with various patterns to test:
- async functions
- regular expressions
- file system operations
- error handling

The grep tests will look for:
1. Specific keywords like "async" and "function"
2. Regular expressions like "test.*file"
3. Error messages and patterns

This file should help verify that the grep implementation:
- Finds all matches in a file
- Handles multiple matches correctly
- Returns empty array when no matches found
- Properly handles special characters

Some example patterns to search for:
async function testGrep() {
  console.log("Testing grep functionality");
  throw new Error("Test error message");
}

// Some JSX
export function HelloWorld() {
  return <div>Hello World</div>;
}
`;

function makeExecuteArgs(
  input: Parameters<typeof TOOLS.EditFile.execute>[0]["input"],
) {
  return {
    input,
    model,
    signal: AbortSignal.timeout(10_000),
    chatId,
  };
}

const setupFiles = (files: Record<string, Uint8Array | string> = {}) =>
  resetMockWorkspace({
    [path.join(MOCK_WORKSPACE_DIRS.work, chatId)]: {
      "grep-test.txt": GREP_FILE_CONTENT,
      ...files,
    },
  });

const readBack = (name: string) =>
  fs.readFile(path.join(MOCK_WORKSPACE_DIRS.work, chatId, name), "utf8");

describe("EditFile", () => {
  it("refuses a missing file, a directory, and an oldString it finds no times or twice, leaving the file as it was", async () => {
    await setupFiles();
    const refusal = async (filePath: string, oldString: string) =>
      (
        await runTool(
          TOOLS.EditFile,
          makeExecuteArgs({ filePath, newString: "new text", oldString }),
        )
      )._unsafeUnwrapErr().message;

    expect({
      directory: await refusal("./", "old text"),
      missingFile: await refusal("./non-existent-file.txt", "old text"),
      notFound: await refusal(
        "./grep-test.txt",
        "this text does not exist in the file",
      ),
      twice: await refusal("./grep-test.txt", "grep"),
    }).toMatchInlineSnapshot(`
        {
          "directory": "Path is a directory, not a file: ./",
          "missingFile": "File ./non-existent-file.txt not found",
          "notFound": "Failed to edit file ./grep-test.txt: oldString not found in content",
          "twice": "Failed to edit file ./grep-test.txt: Found multiple matches for oldString. Include more surrounding code lines in oldString to uniquely identify which occurrence to replace.",
        }
      `);
    await expect(readBack("grep-test.txt")).resolves.toBe(GREP_FILE_CONTENT);
  });

  it("refuses a file past 2 MB, with another way to change it", async () => {
    const edit = makeExecuteArgs({
      filePath: "./big.txt",
      newString: "end",
      oldString: "tail",
    });
    await setupFiles({ "big.txt": `${"a".repeat(2 * 1024 * 1024 - 4)}tail` });
    expect((await runTool(TOOLS.EditFile, edit)).isOk()).toBe(true);

    await setupFiles({ "big.txt": `${"a".repeat(2 * 1024 * 1024)}tail` });
    expect(
      (await runTool(TOOLS.EditFile, edit))._unsafeUnwrapErr().message,
    ).toBe(
      "File ./big.txt is 2,097,156 bytes, and edit_file takes one up to 2,097,152. Change it in bash with `python` or `sed -i`, checking first that what you replace is there exactly as often as you expect.",
    );
  });

  it("replaces the one match and tells the model how many places and which lines changed", async () => {
    await setupFiles({ "index.ts": "const x = 1;\nconst y = 1;\n" });

    const input = {
      filePath: "./index.ts",
      newString: "const x = 2;",
      oldString: "const x = 1;",
    };
    const output = (
      await runTool(TOOLS.EditFile, makeExecuteArgs(input))
    )._unsafeUnwrap();

    await expect(readBack("index.ts")).resolves.toBe(
      "const x = 2;\nconst y = 1;\n",
    );
    expect(TOOLS.EditFile.toModelOutput({ input, output, toolCallId: "test" }))
      .toMatchInlineSnapshot(`
      {
        "type": "text",
        "value": "Edited file ./index.ts: 1 replacement, now line 1.",
      }
    `);
  });

  it("says what each kind of edit changed", async () => {
    await setupFiles({
      "all.txt": "a\nold\nb\nold\nc\n",
      "grew.txt": "a\nold\nb\n",
      "removed.txt": "a\nold\nolder\nb\n",
    });
    const said = async (
      input: Parameters<typeof TOOLS.EditFile.execute>[0]["input"],
    ) => {
      const output = (
        await runTool(TOOLS.EditFile, makeExecuteArgs(input))
      )._unsafeUnwrap();
      const text = TOOLS.EditFile.toModelOutput({
        input,
        output,
        toolCallId: "test",
      });
      return text.type === "text" ? text.value : text;
    };

    expect({
      created: await said({
        filePath: "./new.txt",
        newString: "one\ntwo\n",
        oldString: "",
      }),
      grew: await said({
        filePath: "./grew.txt",
        newString: "one\ntwo\nthree",
        oldString: "old",
      }),
      removed: await said({
        filePath: "./removed.txt",
        newString: "",
        oldString: "old\nolder\n",
      }),
      replaceAll: await said({
        filePath: "./all.txt",
        newString: "new",
        oldString: "old",
        replaceAll: true,
      }),
    }).toMatchInlineSnapshot(`
      {
        "created": "Created file ./new.txt, 2 lines.",
        "grew": "Edited file ./grew.txt: 1 replacement, now lines 2-4.",
        "removed": "Edited file ./removed.txt: 1 replacement, removing old lines 2-3.",
        "replaceAll": "Edited file ./all.txt: 2 replacements, within lines 2-4.",
      }
    `);
  });

  // Diffing line by line costs the square of the lines changed, on the
  // app's main thread, so a large edit shows as one removed and added block.
  it("shows an edit that changes over a thousand lines as one block", async () => {
    const content = Array.from({ length: 1200 }, (_, i) => `line ${i}`);
    await setupFiles({ "big.txt": content.join("\n") + "\n" });

    const result = await runTool(
      TOOLS.EditFile,
      makeExecuteArgs({
        filePath: "./big.txt",
        newString: content
          .map((line, i) => (i === 600 ? line : `${line}!`))
          .join("\n"),
        oldString: content.join("\n"),
      }),
    );

    const diff = result._unsafeUnwrap().diff ?? "";
    expect(diff).toContain("@@ -1,1200 +1,1200 @@");
    expect(diff).toContain("\n-line 600\n");
    expect(diff).toContain("\n+line 600\n");
  });

  it("reads a result stored before the counts were kept as it did then", () => {
    expect(
      TOOLS.EditFile.toModelOutput({
        input: { filePath: "./index.ts", newString: "b", oldString: "a" },
        output: { filePath: "./index.ts", modifiedAt: 0 },
        toolCallId: "test",
      }),
    ).toMatchInlineSnapshot(`
      {
        "type": "text",
        "value": "Successfully edited file ./index.ts",
      }
    `);
  });

  it("replaces every match with replaceAll", async () => {
    await setupFiles();

    const result = await runTool(
      TOOLS.EditFile,
      makeExecuteArgs({
        filePath: "./grep-test.txt",
        newString: "GREP",
        oldString: "grep",
        replaceAll: true,
      }),
    );

    expect(result.isOk()).toBe(true);
    const edited = await readBack("grep-test.txt");
    expect(edited).not.toContain("grep");
    expect(edited.match(/GREP/g)).toHaveLength(4);
  });

  it.each([
    {
      description: "smart double quotes",
      fileContent: 'const msg = "Hello world";',
      newString: 'const msg = "Goodbye world";',
      oldString: "const msg = \u201CHello world\u201D;",
    },
    {
      description: "smart single quotes",
      fileContent: "const msg = 'Hello world';",
      newString: "const msg = 'Goodbye world';",
      oldString: "const msg = \u2018Hello world\u2019;",
    },
    {
      description: "an em dash",
      fileContent: "// range: 1-10",
      newString: "// range: 1-100",
      oldString: "// range: 1\u201410",
    },
    {
      description: "a non-breaking space",
      fileContent: "const x = 1;",
      newString: "const x = 2;",
      oldString: "const\u00A0x = 1;",
    },
  ])(
    "matches plain text an oldString wrote with $description",
    async ({ fileContent, newString, oldString }) => {
      await setupFiles({ "unicode-test.ts": fileContent });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./unicode-test.ts",
          newString,
          oldString,
        }),
      );

      expect(result.isOk()).toBe(true);
      await expect(readBack("unicode-test.ts")).resolves.toBe(newString);
    },
  );

  it("refuses whitespace it does not find, and finds every loose match on one line", async () => {
    await setupFiles({
      "pay.txt": "Pay  now or Pay  now.",
      "prices.csv": "Name,Price\nTea,3\n",
    });
    const edit = async (
      filePath: string,
      oldString: string,
      newString: string,
      replaceAll?: boolean,
    ) => {
      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({ filePath, newString, oldString, replaceAll }),
      );
      return result.isErr() ? result.error.message : await readBack(filePath);
    };

    expect({
      absentTab: await edit("./prices.csv", "\t", ","),
      absentTabEverywhere: await edit("./prices.csv", "\t", ",", true),
      phraseTwice: await edit("./pay.txt", "Pay now", "Buy"),
      phraseTwiceEverywhere: await edit("./pay.txt", "Pay now", "Buy", true),
    }).toMatchInlineSnapshot(`
      {
        "absentTab": "Failed to edit file ./prices.csv: oldString not found in content",
        "absentTabEverywhere": "Failed to edit file ./prices.csv: oldString not found in content",
        "phraseTwice": "Failed to edit file ./pay.txt: Found multiple matches for oldString. Include more surrounding code lines in oldString to uniquely identify which occurrence to replace.",
        "phraseTwiceEverywhere": "Buy or Buy.",
      }
    `);
  });

  // The Unicode matcher compares normalized text, where trailing spaces are
  // gone and an ellipsis is three dots, so a place found there sits at a
  // different offset in the file than in the text it searched.
  it.each([
    {
      content: "x  \nit\u2019s here\nit's there\n",
      expected: "x  \nREPLACED\nit's there\n",
      name: "trailing spaces on an earlier line",
      oldString: "it's here",
    },
    {
      content: "Wait\u2026\nSaving\u2026 done\n",
      expected: "Wait\u2026\nREPLACED\n",
      name: "an ellipsis that normalizes to three dots",
      oldString: "Saving... done",
    },
  ])(
    "replaces the text a Unicode match found after $name",
    async ({ content, expected, oldString }) => {
      await setupFiles({ "notes.md": content });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./notes.md",
          newString: "REPLACED",
          oldString,
        }),
      );

      expect(result.isOk()).toBe(true);
      await expect(readBack("notes.md")).resolves.toBe(expected);
    },
  );

  describe("empty oldString", () => {
    it("refuses to replace an existing file and leaves it untouched", async () => {
      const original = "const x = 1;\nconst y = 2;\n";
      await setupFiles({ "index.ts": original });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./index.ts",
          newString: "const z = 3;\n",
          oldString: "",
        }),
      );

      expect(result._unsafeUnwrapErr().message).toMatchInlineSnapshot(
        `"oldString cannot be empty when editing an existing file. Provide the exact text to replace, or use write_file for an intentional full-file replacement."`,
      );
      await expect(readBack("index.ts")).resolves.toBe(original);
    });

    it("creates the file when it does not exist, with a diff from nothing", async () => {
      await setupFiles({});

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./created.ts",
          newString: "const z = 3;\n",
          oldString: "",
        }),
      );

      expect(result._unsafeUnwrap().diff).toMatchInlineSnapshot(`
        "Index: ./created.ts
        ===================================================================
        --- ./created.ts
        +++ ./created.ts
        @@ -0,0 +1,1 @@
        +const z = 3;
        "
      `);
      await expect(readBack("created.ts")).resolves.toBe("const z = 3;\n");
    });
  });

  it("replaces every place a loose match finds with replaceAll", async () => {
    await setupFiles({ "calls.ts": "a();  \nb();\na();\t\nb();\n" });

    const result = await runTool(
      TOOLS.EditFile,
      makeExecuteArgs({
        filePath: "./calls.ts",
        newString: "c();",
        oldString: "a();\nb();",
        replaceAll: true,
      }),
    );

    expect(result._unsafeUnwrap().replacements).toBe(2);
    await expect(readBack("calls.ts")).resolves.toBe("c();\nc();\n");
  });

  // These matchers drop the empty line after oldString's final newline, so
  // their match ended before the newline that newString then wrote again.
  it.each([
    {
      content: "a  \nb\nc\n",
      expected: "x\nb\nc\n",
      name: "trimmed lines",
      newString: "x\nb\n",
      oldString: "a\nb\n",
    },
    {
      content: "function keep() {\n  doWork();\n\n}\nnext();\n",
      expected: "function keep() {\n  done();\n}\nnext();\n",
      name: "a passage with a blank line more",
      newString: "function keep() {\n  done();\n}\n",
      oldString: "function keep() {\n  doWork();\n}\n",
    },
  ])(
    "replaces the newline that ends a match by $name",
    async ({ content, expected, newString, oldString }) => {
      await setupFiles({ "lines.ts": content });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({ filePath: "./lines.ts", newString, oldString }),
      );

      expect(result.isOk()).toBe(true);
      await expect(readBack("lines.ts")).resolves.toBe(expected);
    },
  );

  // An oldString found in more than one place is ambiguous however loosely
  // the later matchers would read it: one of them finding a single place
  // among those picks one the model never chose.
  it.each([
    {
      content: "a\n  foo();\nb\n    foo();\n",
      name: "twice exactly, once more deeply indented",
      oldString: "foo();",
    },
    {
      content: "if (a) {\n  run(1);  \n}\nif (a) {\n  run(1);\n}\n",
      name: "twice by trimmed lines, once with trailing spaces",
      oldString: "if (a) {\n run(1);\n}",
    },
  ])(
    "refuses an oldString found $name, leaving the file as it was",
    async ({ content, oldString }) => {
      await setupFiles({ "twice.ts": content });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./twice.ts",
          newString: "bar();",
          oldString,
        }),
      );

      expect(result._unsafeUnwrapErr().message).toContain(
        "Found multiple matches",
      );
      await expect(readBack("twice.ts")).resolves.toBe(content);
    },
  );

  // read_file shows CRLF as "\n", so oldString and newString come with "\n"
  // whatever the file has. Ported from anomalyco/opencode#53166.
  describe("line endings", () => {
    it.each([
      {
        content: "a\r\nb\r\n",
        expected: "x\r\ny\r\nz\r\n",
        name: "a CRLF file's lines all CRLF",
        newString: "x\ny\nz",
        oldString: "a\nb",
      },
      {
        content: "head\r\nAAA OLD BBB\ntail\n",
        expected: "head\r\nAAA NEW\nLINE2\ntail\n",
        name: "lines added to an LF line in a file with one CRLF on LF",
        newString: "AAA NEW\nLINE2",
        oldString: "AAA OLD BBB",
      },
      {
        content: "one\r\ntwo\r\nthree\nfour\r\n",
        expected: "one\r\ntwO\r\nTHREE\nFOur\r\n",
        name: "each line's own ending in a match across both kinds",
        newString: "O\nTHREE\nFO",
        oldString: "o\nthree\nfo",
      },
      {
        // A CRLF file with a block pasted in from an LF editor, edited with
        // the lines around it.
        content:
          "All(item.Sku);\r\n\r\nFind(sku);\r\n\r\nvoid Add()\n{\n  _items[item.Sku] = item;\n}\r\n",
        expected:
          "All(item.Code);\r\n\r\nFind(code);\r\n\r\nvoid Add()\n{\n  _items[item.Code] = item;\n}\r\n\r\nbool Remove()\r\n{\r\n}\r\n",
        name: "the endings of unchanged and changed lines inside a match, and the region's most common for added ones",
        newString:
          "All(item.Code);\n\nFind(code);\n\nvoid Add()\n{\n  _items[item.Code] = item;\n}\n\nbool Remove()\n{\n}",
        oldString:
          "All(item.Sku);\n\nFind(sku);\n\nvoid Add()\n{\n  _items[item.Sku] = item;\n}",
      },
    ])("keeps $name", async ({ content, expected, newString, oldString }) => {
      await setupFiles({ "endings.txt": content });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({ filePath: "./endings.txt", newString, oldString }),
      );

      expect(result.isOk()).toBe(true);
      await expect(readBack("endings.txt")).resolves.toBe(expected);
    });
  });

  describe("file encoding", () => {
    it("refuses a file that is not UTF-8 and leaves its bytes as they were", async () => {
      // "Zoë,Köln" in Latin-1, on a line the edit does not touch.
      const bytes = Buffer.from("Zo\xeb,K\xf6ln\nprice,10\n", "latin1");
      await setupFiles({ "cities.csv": bytes });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./cities.csv",
          newString: "price,12",
          oldString: "price,10",
        }),
      );

      expect(result._unsafeUnwrapErr().message).toContain("is not UTF-8");
      await expect(
        fs.readFile(path.join(MOCK_WORKSPACE_DIRS.work, chatId, "cities.csv")),
      ).resolves.toEqual(bytes);
    });

    // The trimmed-line matcher takes the first line whole, so a BOM read as
    // part of that line went out with the text it replaced.
    it("keeps a UTF-8 BOM when a loose match replaces the first line", async () => {
      await setupFiles({ "Program.cs": "\uFEFFusing System;  \nclass A {}\n" });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./Program.cs",
          newString: "using Up;\nclass A {}",
          oldString: "using System;\nclass A {}",
        }),
      );

      expect(result._unsafeUnwrap().diff).not.toContain("\uFEFF");
      await expect(readBack("Program.cs")).resolves.toBe(
        "\uFEFFusing Up;\nclass A {}\n",
      );
    });
  });

  // The agent read the file, the person changed it, and the agent's oldString
  // is still the older text.
  describe("a passage the person changed after the agent read it", () => {
    const GUESTS = ["# Party", "- Ana", "- Ben", "- Lena", "## Food", "Pizza"];
    const TERMS = [
      "The deposit is 30%.",
      "Payment is due within 30 days.",
      "Late payments add 2%.",
    ];

    it.each([
      {
        name: "a line added near its end",
        now: GUESTS.toSpliced(4, 0, "- Rose"),
        read: GUESTS.slice(1, 5),
      },
      {
        name: "a line added at its start",
        now: GUESTS.toSpliced(2, 0, "- Rose"),
        read: GUESTS.slice(1, 5),
      },
      {
        name: "a line removed",
        now: GUESTS.toSpliced(2, 1),
        read: GUESTS.slice(1, 5),
      },
      {
        name: "a number changed in the middle",
        now: TERMS.with(1, "Payment is due within 14 days."),
        read: TERMS,
      },
      {
        name: "a superscript added",
        now: ["Area", "10\u00B2 m", "Total"],
        read: ["Area", "102 m", "Total"],
      },
      {
        name: "half its middle lines rewritten",
        now: ["start", "same", "a line of the person's own", "end"],
        read: ["start", "same", "x", "end"],
      },
    ])(
      "refuses an edit over $name and quotes the passage",
      async ({ now, read }) => {
        const content = `${now.join("\n")}\n`;
        await setupFiles({ "notes.md": content });

        const result = await runTool(
          TOOLS.EditFile,
          makeExecuteArgs({
            filePath: "./notes.md",
            newString: "REPLACED",
            oldString: read.join("\n"),
          }),
        );

        await expect(readBack("notes.md")).resolves.toBe(content);
        const passage = now.slice(
          now.indexOf(read[0] ?? ""),
          now.indexOf(read.at(-1) ?? "") + 1,
        );
        expect(result._unsafeUnwrapErr().message).toContain(passage.join("\n"));
      },
    );

    // The exact text the model redoes the edit from.
    it("says which lines differ and gives the passage as it is", async () => {
      await setupFiles({
        "terms.md": `# Terms\n${TERMS.with(1, "Payment is due within 14 days.").join("\n")}\n`,
      });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./terms.md",
          newString: TERMS.with(0, "The deposit is 40%.").join("\n"),
          oldString: TERMS.join("\n"),
        }),
      );

      expect(result._unsafeUnwrapErr().message).toMatchInlineSnapshot(`
        "Failed to edit file ./terms.md: nothing was changed, because lines 2-4 of the file differ from oldString. The user may have edited them since you read the file. Redo the edit from the text below, keeping in newString what differs unless the user asked you to change it.

        In the file but not in oldString:
        Payment is due within 14 days.

        In oldString but not in the file:
        Payment is due within 30 days.

        The file's lines 2-4:
        The deposit is 30%.
        Payment is due within 14 days.
        Late payments add 2%."
      `);

      // A problem report sends the start of a tool's error as written.
      const reported = JSON.stringify(
        outlineRecord(
          {
            part: {
              errorText: result._unsafeUnwrapErr().message,
              state: "output-error",
              type: "tool-edit_file",
            },
            t: "part",
          },
          emptySources(),
        ),
      );
      expect(reported).toContain("lines 2-4 of the file differ");
      expect(reported).not.toContain("days");
    });

    it("sends the model to read a changed passage too long to quote", async () => {
      const long = Array.from(
        { length: 600 },
        (_, i) => `row ${i} of the list`,
      );
      const content = long.with(300, "row 300, changed").join("\n");
      await setupFiles({ "long.txt": content });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./long.txt",
          newString: "REPLACED",
          oldString: long.join("\n"),
        }),
      );

      expect(result._unsafeUnwrapErr().message).toMatchInlineSnapshot(
        `"Failed to edit file ./long.txt: nothing was changed, because lines 1-600 of the file differ from oldString. The user may have edited them since you read the file. Read them again (offset 1, limit 600) and redo the edit from what they say, keeping in newString what differs unless the user asked you to change it."`,
      );
      await expect(readBack("long.txt")).resolves.toBe(content);
    });

    it("quotes no passage when several could be the one meant", async () => {
      await setupFiles({ "twice.txt": "start\na\nend\nstart\nb\nend\n" });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./twice.txt",
          newString: "REPLACED",
          oldString: "start\nc\nend",
        }),
      );

      expect(result._unsafeUnwrapErr().message).toBe(
        "Failed to edit file ./twice.txt: oldString not found in content",
      );
    });

    it("takes a passage that differs only in spacing, blank lines and typography, and tells the model what it replaced", async () => {
      await setupFiles({
        "menu.md": "# Menu\n  It\u2019s  soup\n\n  Bread\nTea\n",
      });
      const input = {
        filePath: "./menu.md",
        newString: "Salad\nBread\nTea",
        oldString: "It's soup\nBread\nTea",
      };

      const output = (
        await runTool(TOOLS.EditFile, makeExecuteArgs(input))
      )._unsafeUnwrap();

      await expect(readBack("menu.md")).resolves.toBe(
        "# Menu\nSalad\nBread\nTea\n",
      );
      expect(
        TOOLS.EditFile.toModelOutput({ input, output, toolCallId: "test" }),
      ).toMatchInlineSnapshot(`
        {
          "type": "text",
          "value": "Edited file ./menu.md: 1 replacement, now lines 2-3. The file differed from oldString in spacing or typography. This is what was replaced:

        Old lines 2-5:
          It’s  soup

          Bread
        Tea
        ",
        }
      `);
    });
  });

  describe("passages other than the one meant", () => {
    // The first block has a curly quote for oldString's straight one, and the
    // second is one character away.
    it("takes a match that differs only in typography over a nearer block", async () => {
      const first = ["start", "  it\u2019s one", "end"].join("\n");
      const second = ["start", "  it's one!", "end"].join("\n");
      await setupFiles({ "blocks.txt": `${first}\n${second}\n` });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./blocks.txt",
          newString: "REPLACED",
          oldString: ["start", "  it's one", "end"].join("\n"),
        }),
      );

      expect(result.isOk()).toBe(true);
      await expect(readBack("blocks.txt")).resolves.toBe(
        `REPLACED\n${second}\n`,
      );
    });

    it.each([
      {
        content: "foo();\n  const keep = 1;\nbar();\n",
        name: "a two-line oldString rather than eat the line between",
        oldString: "foo();\nbar();\n",
      },
      {
        content: [
          "function run() {",
          "  const a = 1;",
          "  const b = 2;",
          "  const c = 3;",
          "}",
        ].join("\n"),
        name: "a block whose first and last lines match around an unrelated middle",
        oldString: [
          "function run() {",
          "  totally different content here;",
          "  nothing like the real body;",
          "  not even close;",
          "}",
        ].join("\n"),
      },
      {
        content: [
          "start",
          ...Array.from({ length: 40 }, (_, i) => `  line ${i};`),
          "end",
        ].join("\n"),
        name: "to stretch a small search block across a much larger span",
        oldString: ["start", "  line 0;", "end"].join("\n"),
      },
    ])("refuses $name", async ({ content, oldString }) => {
      await setupFiles({ "anchors.ts": content });

      const result = await runTool(
        TOOLS.EditFile,
        makeExecuteArgs({
          filePath: "./anchors.ts",
          newString: "REPLACED",
          oldString,
        }),
      );

      expect(result.isErr()).toBe(true);
      await expect(readBack("anchors.ts")).resolves.toBe(content);
    });

    // A model that escapes its arguments twice sends `\n` as two characters
    // in newString too, so replacing on an unescaped match would write
    // backslashes into the file. Not found sends it back to read the file.
    it.each([2, 4])(
      "refuses a %i-line oldString sent with its newlines escaped",
      async (count) => {
        const content = ["a();", "b();", "c();", "d();"].join("\n") + "\n";
        await setupFiles({ "escaped.ts": content });
        const lines = content.split("\n").slice(0, count);

        const result = await runTool(
          TOOLS.EditFile,
          makeExecuteArgs({
            filePath: "./escaped.ts",
            newString: lines.map((line) => `// ${line}`).join(String.raw`\n`),
            oldString: lines.join(String.raw`\n`),
          }),
        );

        expect(result._unsafeUnwrapErr().message).toContain("not found");
        await expect(readBack("escaped.ts")).resolves.toBe(content);
      },
    );
  });
});
