import type { SpeechVoiceId } from "@instrument-org/shared/speech";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runtimeLayout } from "../runtime-dir";
import {
  removeOtherSpeechVersions,
  SpeechDownload,
  type SpeechDownloadProgress,
} from "./download";
import { speechModelDir } from "./files";

const VOICES = ["zoey", "juniper", "everly", "harper", "hadley", "delia"];
const CONTENT = new Map(
  ["model.gguf", ...VOICES.map((voice) => `voices/${voice}`)].map((name) => [
    name,
    Buffer.from(`${name} `.repeat(1000)),
  ]),
);

let root: string;
let dir: string;
let server: http.Server;
let base: string;
/** The files asked for, in order. */
let asked: string[];
/** What the host does for a file, where it isn't to send it whole. */
let answers: Map<string, (response: http.ServerResponse) => void>;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "speech-download-"));
  dir = path.join(root, "speech", "v2");
  asked = [];
  answers = new Map();
  server = http.createServer((request, response) => {
    const name = (request.url ?? "").slice(1);
    const from = Number(
      /^bytes=(\d+)-$/.exec(request.headers.range ?? "")?.[1] ?? 0,
    );
    asked.push(from > 0 ? `${name} from ${from}` : name);
    const answer = answers.get(name);
    if (answer) {
      answer(response);
      return;
    }
    response.writeHead(from > 0 ? 206 : 200);
    response.end(CONTENT.get(name)?.subarray(from));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterEach(async () => {
  server.closeAllConnections();
  server.close();
  // A download goes on once whoever asked has what they need, so it can still
  // be writing its lock here.
  await fs.rm(root, {
    force: true,
    maxRetries: 5,
    recursive: true,
    retryDelay: 20,
  });
});

/** A process's download of the files. */
function open(
  options: Partial<ConstructorParameters<typeof SpeechDownload>[0]> = {},
) {
  return new SpeechDownload({
    dir,
    files: [...CONTENT].map(([name, content]) => ({
      bytes: content.length,
      path: name,
      sha256: createHash("sha256").update(content).digest("hex"),
      urls: [`${base}/${name}`],
      // `as`: the names here are voices of the model's.
      ...(name.startsWith("voices/") && {
        voice: name.slice("voices/".length) as SpeechVoiceId,
      }),
    })),
    freeBytes: () => Promise.resolve(1e12),
    lookEveryMs: 5,
    stallMs: 300,
    ...options,
  });
}

const arrived = (name: string) => existsSync(path.join(dir, name));
const sendHalf = (name: string) => (response: http.ServerResponse) => {
  response.writeHead(200);
  response.write(CONTENT.get(name)?.subarray(0, 2000));
};

describe("SpeechDownload", () => {
  it("gets the model and the voice asked for, then the rest", async () => {
    const download = open();
    const progress: SpeechDownloadProgress[] = [];
    await download.get(["harper"], {
      onProgress: (at) => {
        progress.push(at);
      },
    });
    expect(asked.slice(0, 2).toSorted()).toEqual([
      "model.gguf",
      "voices/harper",
    ]);
    expect(progress[0]).toEqual({
      received: 0,
      total:
        Number(CONTENT.get("model.gguf")?.length) +
        Number(CONTENT.get("voices/harper")?.length),
    });
    await download.getAll("harper");
    expect(asked.toSorted()).toEqual([...CONTENT.keys()].toSorted());
    expect(await fs.readdir(path.join(dir, "voices"))).toEqual(
      VOICES.toSorted(),
    );

    // Here already: nothing to ask for, and nothing to say about it.
    progress.length = 0;
    await open().get(["delia"], {
      onProgress: (at) => {
        progress.push(at);
      },
    });
    expect([asked.length, progress]).toEqual([CONTENT.size, []]);
  });

  it("gets a voice asked for during the download next", async () => {
    let send = () => {};
    const isAsked = new Promise<void>((resolve) => {
      answers.set("model.gguf", (response) => {
        send = () => {
          response.end(CONTENT.get("model.gguf"));
        };
        resolve();
      });
    });
    const download = open();
    const all = download.getAll("zoey");
    await isAsked;
    const delia = download.get(["delia"], {
      // Told once it is waiting, which is once the download knows of it.
      onProgress: () => {
        send();
      },
    });
    await Promise.all([all, delia]);
    expect(asked[2]).toBe("voices/delia");
  });

  it("waits for another process's download rather than make its own", async () => {
    await Promise.all([
      open().getAll("zoey"),
      open().get(["harper"]),
      open().getAll("delia"),
    ]);
    expect(asked.toSorted()).toEqual([...CONTENT.keys()].toSorted());
  });

  it("takes over from a process that ended in the middle", async () => {
    await fs.mkdir(path.join(dir, "voices"), { recursive: true });
    await fs.writeFile(path.join(root, "speech", "download.lock"), "");
    await fs.writeFile(
      path.join(dir, "model.gguf.part"),
      CONTENT.get("model.gguf")?.subarray(0, 2000) ?? "",
    );
    await open().get(["harper"]);
    expect(asked).toContain("model.gguf from 2000");
  });

  it("fails where the connection is lost, and goes on from there the next time", async () => {
    answers.set("model.gguf", sendHalf("model.gguf"));
    const download = open();
    await expect(download.get(["harper"])).rejects.toThrow(
      /nothing arrived for/,
    );
    expect(arrived("model.gguf")).toBe(false);
    answers.clear();
    asked.length = 0;
    await download.get(["harper"]);
    expect(asked[0]).toBe("model.gguf from 2000");
  });

  it("never gives a file its name with other bytes in it", async () => {
    answers.set("model.gguf", (response) => {
      response.end(Buffer.alloc(CONTENT.get("model.gguf")?.length ?? 0));
    });
    await expect(open().get(["harper"])).rejects.toThrow(/SHA-256/);
    expect(arrived("model.gguf")).toBe(false);
  });

  it("downloads a file damaged since it arrived again, the first time it is used", async () => {
    await open().getAll("harper");
    const size = CONTENT.get("voices/harper")?.length ?? 0;
    await fs.writeFile(path.join(dir, "voices/harper"), Buffer.alloc(size));
    asked.length = 0;
    await open().get(["harper"]);
    expect(asked).toEqual(["voices/harper"]);
    expect(await fs.readFile(path.join(dir, "voices/harper"))).toEqual(
      CONTENT.get("voices/harper"),
    );
  });

  it("goes on once whoever asked has left", async () => {
    let send = () => {};
    answers.set("model.gguf", (response) => {
      send = () => {
        response.end(CONTENT.get("model.gguf"));
      };
    });
    const download = open();
    const leaving = new AbortController();
    await expect(
      download.get(["harper"], {
        onProgress: () => {
          if (asked.includes("model.gguf")) {
            leaving.abort();
          }
        },
        signal: leaving.signal,
      }),
    ).rejects.toThrow(/abort/i);
    send();
    await download.getAll("harper");
    expect(asked.filter((name) => name === "model.gguf")).toHaveLength(1);
  });

  it("asks for no file where the disk has no room for them", async () => {
    await expect(
      open({ freeBytes: () => Promise.resolve(50_000_000) }).get(["harper"]),
    ).rejects.toMatchObject({ needsMb: 200 });
    expect(asked).toEqual([]);
  });

  it("says the disk has no room where that is why a file failed", async () => {
    answers.set("model.gguf", sendHalf("model.gguf"));
    const free = [1e12];
    await expect(
      open({ freeBytes: () => Promise.resolve(free.pop() ?? 0) }).get([
        "harper",
      ]),
    ).rejects.toMatchObject({ needsMb: 300 });
  });
});

it("deletes other versions and keeps this one's", async () => {
  const { speech } = runtimeLayout(root);
  const current = path.basename(speechModelDir(root));
  for (const version of ["an-earlier-version", current]) {
    await fs.mkdir(path.join(speech, version), { recursive: true });
  }
  await removeOtherSpeechVersions(root);
  expect(await fs.readdir(speech)).toEqual([current]);
});
