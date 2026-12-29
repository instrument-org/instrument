import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mac-native", () => ({ macHelperBinPath: () => undefined }));

import {
  photoPicture,
  photoPictureReader,
  type PhotoPicture,
} from "./photo-pictures";

const ask = (id: string) => ({ download: false, id, longest: 1024 });

describe("photoPictureReader", () => {
  it("reads lines and pictures however the helper's answer is cut", () => {
    // The first picture holds a line break and an opening brace of its own.
    const answer = Buffer.concat([
      Buffer.from('{"bytes":4,"id":"A","status":"here"}\n'),
      Buffer.from([0xff, 0x0a, 0x7b, 0xd9]),
      Buffer.from('{"id":"B","status":"missing"}\n'),
      Buffer.from('{"bytes":1,"id":"C","status":"here"}\n\u0007'),
    ]);
    const readIn = (size: number) => {
      const found: [string, PhotoPicture][] = [];
      const read = photoPictureReader((id, picture) => {
        found.push([id, picture]);
      });
      for (let at = 0; at < answer.length; at += size) {
        read(answer.subarray(at, at + size));
      }
      return found;
    };
    expect(readIn(1)).toEqual([
      ["A", { jpeg: new Uint8Array([255, 10, 123, 217]), status: "here" }],
      ["B", { status: "missing" }],
      ["C", { jpeg: new Uint8Array([7]), status: "here" }],
    ]);
    expect(readIn(answer.length)).toEqual(readIn(1));
  });
});

describe.skipIf(process.platform === "win32")("photoPicture", () => {
  let folder = "";
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "photo-pictures-"));
  });
  const helperRuns = (script: string) => {
    const helper = path.join(folder, "helper");
    fs.writeFileSync(
      helper,
      `#!/bin/sh\necho "$@" >> '${folder}/asked'\n${script}\n`,
      { mode: 0o755 },
    );
    return helper;
  };
  const asked = () =>
    fs.readFileSync(path.join(folder, "asked"), "utf8").trim().split("\n");

  it("answers the photos asked for together from one helper, and one it never spoke of as undrawn", async () => {
    const helper = helperRuns(`echo '{"id":"A/L0/001","status":"missing"}'`);
    expect(
      await Promise.all([
        photoPicture(ask("A/L0/001"), helper),
        photoPicture(ask("B/L0/001"), helper),
        photoPicture(ask("A/L0/001"), helper),
      ]),
    ).toEqual([
      { status: "missing" },
      { status: "undrawn" },
      { status: "missing" },
    ]);
    expect(asked()).toEqual([
      "photo-pictures --ids A/L0/001,B/L0/001 --longest 1024",
    ]);
  });

  it("tells macOS's refusal apart, and a computer with no helper", async () => {
    expect(await photoPicture(ask("A"), helperRuns("exit 2"))).toEqual({
      status: "not-allowed",
    });
    expect(await photoPicture(ask("A"))).toEqual({ status: "unsupported" });
  });
});
