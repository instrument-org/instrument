import { describe, expect, it } from "vitest";

import {
  curlProgramArgs,
  curlProxyEnv,
  curlReads,
  curlWrites,
} from "./curl-args";

const URL = "https://example.com/a";

describe("curlWrites", () => {
  it.each<[string, string[]]>([
    [`-sSLo out.html ${URL}`, ["out.html"]],
    [`-o./out.html ${URL}`, ["./out.html"]],
    [`-O ${URL}`, ["."]],
    [`-O --output-dir down ${URL}`, ["down"]],
    [`-c jar -D head ${URL}`, ["jar", "head"]],
    [`-o /dev/null -D - ${URL}`, []],
    // `-o` here is the header's value, not an option.
    [`-H -o ${URL}`, []],
    [`--request -O ${URL}`, []],
  ])("curl %s", (line, expected) => {
    expect(curlWrites(line.split(" "))).toEqual(expected);
  });
});

describe("curlReads", () => {
  it.each<[string, string[]]>([
    [`-d @body.json ${URL}`, ["body.json"]],
    [`-d a=@b ${URL}`, []],
    [`-d @- ${URL}`, []],
    [`--data-raw @body ${URL}`, []],
    [`--data-urlencode q@words.txt ${URL}`, ["words.txt"]],
    [`--data-urlencode q=a@b ${URL}`, []],
    [`-F f=@a.png;type=image/png -F n=v ${URL}`, ["a.png"]],
    [`-T up.txt -K conf ${URL}`, ["up.txt", "conf"]],
    [`-b jar -b k=v ${URL}`, ["jar"]],
    ["file:///x/notes.txt", ["/x/notes.txt"]],
  ])("curl %s", (line, expected) => {
    expect(curlReads(line.split(" "))).toEqual(expected);
  });
});

describe("curlProgramArgs", () => {
  it("hides the progress meter, and errors only where the call asks", () => {
    expect(curlProgramArgs([URL], "darwin")).toEqual(["-q", "-sS", URL]);
    expect(curlProgramArgs(["-fsL", URL], "darwin")).toEqual([
      "-q",
      "-fsL",
      URL,
    ]);
  });

  it("names Windows' own null device", () => {
    const args = ["-so/dev/null", "-D", "/dev/null", "-d", "x/dev/null", URL];
    expect(curlProgramArgs(args, "win32").slice(2)).toEqual([
      "-soNUL",
      "-D",
      "NUL",
      "-d",
      "x/dev/null",
      URL,
    ]);
  });
});

describe("curlProxyEnv", () => {
  const proxyEnv = (
    line: string,
    { env = {}, other }: { env?: Record<string, string>; other?: string } = {},
  ) =>
    curlProxyEnv(
      line.split(" "),
      env,
      (origin) =>
        Promise.resolve(
          origin === "http://inside.test"
            ? { kind: "direct" }
            : { kind: "proxy", uri: "http://proxy.test:8080" },
        ),
      () => other,
    );

  it("goes the way the system sends the URL's origin", async () => {
    expect(await proxyEnv(`-sL ${URL}`)).toMatchObject({
      HTTPS_PROXY: "http://proxy.test:8080",
      http_proxy: "http://proxy.test:8080",
    });
  });

  it("goes direct past the proxy other programs are given", async () => {
    expect(
      await proxyEnv("inside.test/page", { other: "http://proxy.test:8080" }),
    ).toEqual({ NO_PROXY: "*", no_proxy: "*" });
    expect(await proxyEnv("inside.test/page")).toEqual({});
  });

  it.each([
    [`-x http://own.test ${URL}`, {}],
    [URL, { https_proxy: "http://own.test" }],
    ["http://localhost:3000/", {}],
  ])("adds nothing for %s with %j", async (line, env) => {
    expect(await proxyEnv(line, { env })).toEqual({});
  });
});
