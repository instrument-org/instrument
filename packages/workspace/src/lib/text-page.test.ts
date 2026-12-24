import { describe, expect, it } from "vitest";

import { bytesSource, readTextPage } from "./text-page";

const page = (
  text: string | Uint8Array,
  options: Partial<{
    chunkBytes: number;
    limit: number;
    maxBytes: number;
    offset: number;
  }> = {},
) =>
  readTextPage(
    bytesSource(typeof text === "string" ? Buffer.from(text) : text),
    { limit: 3, maxBytes: 40, cutLineLength: 6, offset: 1, ...options },
  );

describe("readTextPage", () => {
  it("reads lines as the file tools show them", async () => {
    expect({
      byteCap: await page("aaaa\nbbbb\ncccc\n", { maxBytes: 9 }),
      crlf: await page("one\r\ntwo\r\nthree\r\n"),
      cut: await page(`${"abcdefghij".repeat(5)}\nk`),
      empty: await page(""),
      loneCrAtTheEnd: await page("one\r"),
      offsetPastALongLastLine: await page(`one\n${"abcdefghij".repeat(5)}`, {
        offset: 9,
      }),
      offsetPastTheEnd: await page("one\ntwo\nthree", { offset: 9 }),
    }).toMatchInlineSnapshot(`
      {
        "byteCap": {
          "cutLines": [],
          "hasMoreLines": true,
          "lines": [
            "aaaa",
            "bbbb",
          ],
          "offset": 1,
          "totalLines": 4,
          "truncatedByBytes": true,
        },
        "crlf": {
          "cutLines": [],
          "hasMoreLines": true,
          "lines": [
            "one",
            "two",
            "three",
          ],
          "offset": 1,
          "totalLines": 4,
          "truncatedByBytes": false,
        },
        "cut": {
          "cutLines": [
            {
              "bytes": 50,
              "line": 1,
            },
          ],
          "hasMoreLines": false,
          "lines": [
            "abcdef",
            "k",
          ],
          "offset": 1,
          "totalLines": 2,
          "truncatedByBytes": false,
        },
        "empty": {
          "cutLines": [],
          "hasMoreLines": false,
          "lines": [
            "",
          ],
          "offset": 1,
          "totalLines": 1,
          "truncatedByBytes": false,
        },
        "loneCrAtTheEnd": {
          "cutLines": [],
          "hasMoreLines": false,
          "lines": [
            "one
      ",
          ],
          "offset": 1,
          "totalLines": 1,
          "truncatedByBytes": false,
        },
        "offsetPastALongLastLine": {
          "cutLines": [
            {
              "bytes": 50,
              "line": 2,
            },
          ],
          "hasMoreLines": false,
          "lines": [
            "abcdef",
          ],
          "offset": 2,
          "totalLines": 2,
          "truncatedByBytes": false,
        },
        "offsetPastTheEnd": {
          "cutLines": [],
          "hasMoreLines": false,
          "lines": [
            "three",
          ],
          "offset": 3,
          "totalLines": 3,
          "truncatedByBytes": false,
        },
      }
    `);
  });

  it("shows a line whole up to the size of a page", async () => {
    const line = "x".repeat(40);
    const whole = { cutLines: [], lines: [line] };
    expect(await page(`${line}\nk`)).toMatchObject({
      ...whole,
      hasMoreLines: true,
      truncatedByBytes: true,
    });
    expect(await page(`${line}\r\nk`)).toMatchObject(whole);
    expect(await page(`k\n${line}`)).toMatchObject({
      hasMoreLines: true,
      lines: ["k"],
    });
    expect(await page(`k\n${line}`, { offset: 2 })).toMatchObject(whole);
  });

  it("cuts a line whose bytes grow past a page once decoded", async () => {
    // Each stray byte becomes a three-byte replacement character. Shown whole
    // it would never fit, and every read would answer the same empty page.
    expect(await page(Buffer.alloc(30, 0xff))).toMatchObject({
      cutLines: [{ bytes: 30, line: 1 }],
      lines: ["\uFFFD".repeat(6)],
      truncatedByBytes: false,
    });
  });

  // Every chunk size puts a chunk boundary in another place: inside a CRLF,
  // inside a multibyte character, inside a line long enough to cut, and on
  // a newline itself. The source reuses one buffer, as a file's does.
  it.each([1, 99])(
    "reads the same page at offset %i whatever the chunk size",
    async (offset) => {
      const text = Buffer.from(
        `one\r\né漢字🙈\n${"x".repeat(70)}\n🙈🙈🙈🙈🙈🙈🙈\r\nlast line, long`,
      );
      const reused = Buffer.alloc(text.byteLength);
      const source = {
        read: async (position: number, length: number) => {
          const read = text.copy(reused, 0, position, position + length);
          return reused.subarray(0, read);
        },
        size: text.byteLength,
      };
      const options = { limit: 9, maxBytes: 60, cutLineLength: 6, offset };
      const whole = await readTextPage(bytesSource(text), options);
      for (let chunkBytes = 1; chunkBytes <= 24; chunkBytes++) {
        expect(
          await readTextPage(source, { ...options, chunkBytes }),
        ).toStrictEqual(whole);
      }
    },
  );
});
