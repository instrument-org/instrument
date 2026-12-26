import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type ApiAppManifest,
  type AppManifest,
  AppManifestSchema,
} from "./manifest";
import { appKeySlots } from "./keys";
import {
  buildAppUrl,
  performAppRequest,
  redactCredential,
  unsendableKey,
} from "./request";

// The hop check resolves every hostname, so the suite owns what DNS answers
// rather than depending on the machine's resolver (and on the network at all).
vi.mock("node:dns/promises", () => ({
  default: { lookup: vi.fn() },
}));
const { default: dns } = await import("node:dns/promises");
const lookup = vi.mocked(dns.lookup);

/** Point every subsequent lookup at one address. */
function resolvesTo(address: string, family = 4) {
  // @ts-expect-error -- the `all: true` overload is one of several on lookup.
  lookup.mockResolvedValue([{ address, family }]);
}

beforeEach(() => {
  resolvesTo("93.184.216.34");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("buildAppUrl", () => {
  const urlCases: {
    expected: string;
    name: string;
    params: Record<string, string>;
    path: string;
  }[] = [
    {
      expected: "https://api.example.com/v1/pages",
      name: "joins a path onto the base origin",
      params: {},
      path: "/v1/pages",
    },
    {
      expected: "https://api.example.com/v1/pages?limit=10",
      name: "appends query params",
      params: { limit: "10" },
      path: "/v1/pages",
    },
    {
      expected: "https://api.example.com/v1/pages?a=1&b=2",
      name: "keeps inline query strings and merges params",
      params: { b: "2" },
      path: "/v1/pages?a=1",
    },
    {
      expected: "https://api.example.com/v1/pages",
      name: "accepts paths without a leading slash",
      params: {},
      path: "v1/pages",
    },
  ];

  it.each(urlCases)("$name", ({ expected, params, path }) => {
    const result = buildAppUrl({
      url: "https://api.example.com",
      params,
      path,
    });
    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap().toString()).toBe(expected);
  });

  it("keeps requests under a base path", () => {
    const result = buildAppUrl({
      url: "https://example.com/api",
      params: {},
      path: "/pages",
    });
    expect(result._unsafeUnwrap().toString()).toBe(
      "https://example.com/api/pages",
    );
  });

  it("accepts (and encodes) valid paths with spaces and non-ASCII", () => {
    const space = buildAppUrl({
      url: "https://api.example.com/v1",
      params: {},
      path: "/search/my file",
    });
    expect(space._unsafeUnwrap().pathname).toBe("/v1/search/my%20file");

    const unicode = buildAppUrl({
      url: "https://api.example.com/v1",
      params: {},
      path: "/café",
    });
    expect(unicode._unsafeUnwrap().pathname).toBe("/v1/caf%C3%A9");
  });

  it("rejects percent-encoded traversal that escapes the base path", () => {
    const result = buildAppUrl({
      url: "https://api.example.com/v1",
      params: {},
      path: "/%2e%2e/outside",
    });
    expect(result.isErr()).toBe(true);
  });

  it("takes a full URL on the app's own origin, beside its base path", () => {
    const result = buildAppUrl({
      url: "https://example.com/api",
      params: { uploadType: "media" },
      path: "https://example.com/upload/api/files?uploadType=x&a=1",
    });
    expect(result._unsafeUnwrap().toString()).toBe(
      "https://example.com/upload/api/files?a=1&uploadType=media",
    );
  });

  it.each([
    { name: "rejects full URLs", path: "https://evil.example.com/steal" },
    { name: "rejects another scheme", path: "http://example.com/api/pages" },
    { name: "rejects another port", path: "https://example.com:8443/api" },
    { name: "rejects a login in it", path: "https://me@example.com/api" },
    { name: "rejects protocol-relative URLs", path: "//evil.example.com" },
    { name: "rejects base-path escapes", path: "/../outside" },
  ])("$name", ({ path }) => {
    const result = buildAppUrl({
      url: "https://example.com/api",
      params: {},
      path,
    });
    expect(result.isErr()).toBe(true);
  });
});

describe("an API app's url", () => {
  const manifest = (url: string) => ({
    auth: { kind: "bearer" },
    test: { path: "/ok" },
    type: "api",
    url,
  });

  it.each([
    { ok: true, url: "https://api.example.com" },
    { ok: true, url: "http://127.0.0.1:8080" },
    { ok: true, url: "http://localhost:3000" },
    { ok: false, url: "http://api.example.com" },
    { ok: false, url: "https://user:pass@api.example.com" },
    { ok: false, url: "not-a-url" },
  ])("$url -> $ok", ({ ok, url }) => {
    expect(AppManifestSchema.safeParse(manifest(url)).success).toBe(ok);
  });
});

describe("AppManifestSchema strictness", () => {
  const base = {
    auth: { kind: "bearer" },
    test: { path: "/ok" },
    type: "api",
    url: "https://api.example.com",
  };

  it("accepts static headers", () => {
    expect(
      AppManifestSchema.safeParse({
        ...base,
        headers: { "Notion-Version": "2022-06-28" },
      }).success,
    ).toBe(true);
  });

  // Agents repair manifests from validation errors; a silently-stripped
  // unknown key would send them guessing key names forever.
  it.each([
    { name: "unknown top-level key", value: { ...base, defaultHeaders: {} } },
    {
      name: "slug does not belong in the manifest",
      value: { ...base, slug: "x" },
    },
    {
      name: "unknown key inside auth",
      value: { ...base, auth: { header: "Authorization", kind: "bearer" } },
    },
    {
      name: "unknown key inside test",
      value: { ...base, test: { path: "/ok", verb: "GET" } },
    },
  ])("rejects $name", ({ value }) => {
    expect(AppManifestSchema.safeParse(value).success).toBe(false);
  });
});

describe("redactCredential", () => {
  it("removes every occurrence of the credential", () => {
    expect(
      redactCredential("token=hunter2 and again hunter2", "hunter2"),
    ).toMatchInlineSnapshot(`"token=[REDACTED] and again [REDACTED]"`);
  });

  it("passes text through when there is no credential", () => {
    expect(redactCredential("hello", null)).toBe("hello");
  });

  it("redacts the percent-encoded form of a URL-borne credential", () => {
    // A token with chars the URL layer encodes (+ / =).
    const token = "ab+cd/ef=gh";
    const encoded = encodeURIComponent(token); // ab%2Bcd%2Fef%3Dgh
    const text = `https://api.example.com/x?token=${encoded}`;
    const redacted = redactCredential(text, token);
    expect(redacted).not.toContain(encoded);
    expect(redacted).toContain("[REDACTED]");
  });
});

describe("redactCredential in the forms a service hands back", () => {
  const key = 'pa"ss\\word';

  it.each([
    {
      form: `Basic ${Buffer.from(`sam:${key}`).toString("base64")}`,
      user: "sam",
    },
    { form: `Basic ${Buffer.from(key).toString("base64")}`, user: undefined },
  ])("takes out what a Basic header carries for $user", ({ form, user }) => {
    expect(
      redactCredential(form, key, {
        kind: "basic",
        ...(user === undefined ? {} : { user }),
      }),
    ).toBe("Basic [REDACTED]");
  });

  it("takes out a key as JSON writes it", () => {
    expect(redactCredential(JSON.stringify({ key }), key)).toBe(
      '{"key":"[REDACTED]"}',
    );
  });
});

describe("unsendableKey", () => {
  const local: AppManifest = {
    auth: { envVar: "TOKEN", kind: "env" },
    package: "service-mcp",
    runtime: "node",
    type: "mcp-local",
  };
  const bearer: AppManifest = { ...publicManifest(), auth: { kind: "bearer" } };

  it.each([
    { manifest: bearer, sendable: true, value: "plain-key_123" },
    { manifest: bearer, sendable: false, value: "key\u200B123" },
    { manifest: bearer, sendable: false, value: "key\n123" },
    {
      manifest: { ...publicManifest(), auth: { kind: "basic" } } as const,
      sendable: true,
      value: "pässwörd…",
    },
    { manifest: local, sendable: false, value: "key\0" },
    { manifest: local, sendable: true, value: "key…" },
  ])(
    "$manifest.auth.kind $value -> $sendable",
    ({ manifest, sendable, value }) => {
      const [slot] = appKeySlots(manifest);
      expect(slot && unsendableKey(slot.placement, value) === undefined).toBe(
        sendable,
      );
    },
  );
});

describe("performAppRequest", () => {
  const bearerApp: ApiAppManifest = {
    auth: { kind: "bearer" },
    headers: { "X-Version": "1" },
    test: { path: "/" },
    type: "api",
    url: "https://api.example.com",
  };

  async function headersOfEachHop(
    headers: Record<string, string>,
    ...answers: Response[]
  ) {
    const fetched = vi.fn((_url: URL, _init: RequestInit) =>
      Promise.resolve(answers.shift() ?? new Response("{}")),
    );
    vi.stubGlobal("fetch", fetched);
    const result = await performAppRequest({
      body: "a=1",
      headers,
      keys: [{ placement: { kind: "bearer" }, value: "sekret" }],
      manifest: bearerApp,
      method: "POST",
      params: {},
      path: "/x",
      signal: AbortSignal.timeout(5000),
    });
    return {
      result,
      sent: fetched.mock.calls.map(([, init]) => new Headers(init.headers)),
    };
  }

  it("sends the caller's headers over the app's, and none of them past its origin but how the body reads", async () => {
    const { sent } = await headersOfEachHop(
      { "Content-Type": "text/csv", "X-Extra": "1", "X-Version": "2" },
      new Response(null, {
        headers: { location: "https://files.example.net/up" },
        status: 307,
      }),
    );
    expect(sent.map((headers) => Object.fromEntries(headers))).toEqual([
      {
        accept: "application/json",
        authorization: "Bearer sekret",
        "content-type": "text/csv",
        "x-extra": "1",
        "x-version": "2",
      },
      { accept: "application/json", "content-type": "text/csv" },
    ]);
  });

  it("refuses a header the key goes in, sending nothing", async () => {
    const { result, sent } = await headersOfEachHop({ authorization: "mine" });
    expect(sent).toEqual([]);
    expect(result._unsafeUnwrapErr().reason).toBe("invalid-headers");
  });

  it("answers a key no header takes without quoting it", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await performAppRequest({
      body: undefined,
      keys: [{ placement: { kind: "bearer" }, value: "sekret\nkey" }],
      manifest: { ...publicManifest(), auth: { kind: "bearer" } },
      method: "GET",
      params: {},
      path: "/items",
      signal: AbortSignal.timeout(1000),
    });

    const error = result._unsafeUnwrapErr();
    expect(error.reason).toBe("invalid-headers");
    expect(error.message).not.toContain("sekret");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    {
      failure: Object.assign(new Error("other side closed"), {
        code: "UND_ERR_SOCKET",
      }),
      mayHaveGone: true,
      method: "POST",
      name: "a POST whose connection dropped",
    },
    {
      failure: Object.assign(new Error("connect ECONNREFUSED"), {
        code: "ECONNREFUSED",
      }),
      mayHaveGone: false,
      method: "POST",
      name: "a POST that never connected",
    },
    {
      failure: Object.assign(new Error("other side closed"), {
        code: "UND_ERR_SOCKET",
      }),
      mayHaveGone: false,
      method: "GET",
      name: "a GET whose connection dropped",
    },
  ])(
    "says whether $name may have gone through: $mayHaveGone",
    async ({ failure, mayHaveGone, method }) => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockRejectedValue(new TypeError("fetch failed", { cause: failure })),
      );
      const result = await performAppRequest({
        body: undefined,
        keys: [],
        manifest: {
          auth: { kind: "none" },
          test: { path: "/ok" },
          type: "api",
          url: "https://api.example.com",
        },
        method,
        params: {},
        path: "/messages",
        signal: AbortSignal.timeout(1000),
      });
      expect(
        result._unsafeUnwrapErr().message.includes("may have gone through"),
      ).toBe(mayHaveGone);
    },
  );

  it("returns a network error when the response stream fails", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.error(new Error("connection reset"));
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(body, {
          headers: { "content-type": "application/json" },
          status: 200,
        }),
      ),
    );
    const manifest: ApiAppManifest = {
      auth: { kind: "none" },
      test: { path: "/ok" },
      type: "api",
      url: "https://api.example.com",
    };

    const result = await performAppRequest({
      body: undefined,
      keys: [],
      manifest,
      method: "GET",
      params: {},
      path: "/items",
      signal: AbortSignal.timeout(1000),
    });

    expect(result._unsafeUnwrapErr()).toEqual({
      message: "Reading the response body failed: connection reset",
      reason: "network",
    });
  });

  // 0xff is in no UTF-8 text, so read as text these bytes would not come back.
  const PICTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);

  it.each([
    { body: PICTURE, file: true, type: "image/png" },
    { body: PICTURE, file: true, type: "application/octet-stream" },
    { body: Buffer.from("%PDF-1.4"), file: true, type: "application/pdf" },
    { body: Buffer.from("a,b\n1,é\n"), file: false, type: "" },
    {
      body: Buffer.from('{"a":"\xff"}', "latin1"),
      file: false,
      type: "application/json",
    },
  ])("reads $type as a file: $file", async ({ body, file, type }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(new Uint8Array(body), {
            headers: { "content-type": type },
          }),
        ),
      ),
    );
    const result = await performAppRequest({
      body: undefined,
      keys: [],
      manifest: publicManifest(),
      method: "GET",
      params: {},
      path: "/export",
      signal: AbortSignal.timeout(1000),
    });

    const answer = result._unsafeUnwrap();
    expect(answer.file && Buffer.from(answer.file)).toEqual(
      file ? body : undefined,
    );
    expect(answer.bodyText).toBe(file ? "" : new TextDecoder().decode(body));
  });

  // A self-hosted service on the user's network is as reachable here as it is
  // from `curl` or `web_fetch`, whatever the name resolves to.
  it.each([
    { address: "127.0.0.1", label: "loopback" },
    { address: "10.110.1.20", label: "an RFC1918 address" },
    { address: "169.254.10.10", label: "a link-local address" },
    { address: "fd00::1", family: 6, label: "a unique-local address" },
  ])("reaches a hostname resolving to $label", async ({ address, family }) => {
    resolvesTo(address, family ?? 4);
    const fetchMock = vi.fn(() => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await performAppRequest({
      body: undefined,
      keys: [],
      manifest: publicManifest(),
      method: "GET",
      params: {},
      path: "/items",
      signal: AbortSignal.timeout(1000),
    });

    expect(result.isOk()).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  // The agent's own shell has no base64 and the user pastes the key exactly as
  // the service gave it to them, so this encoding is the only place it can
  // happen. A service documenting "the API key as the Basic credentials" wants
  // the key alone; one naming a username wants the ordinary pair.
  it.each([
    {
      auth: { kind: "basic" } as const,
      expected: `Basic ${Buffer.from("k3y").toString("base64")}`,
      name: "encodes the credential alone with no user",
    },
    {
      auth: { kind: "basic", user: "acct" } as const,
      expected: `Basic ${Buffer.from("acct:k3y").toString("base64")}`,
      name: "encodes user:credential when the manifest names a user",
    },
  ])("$name", async ({ auth, expected }) => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("{}", {
        headers: { "content-type": "application/json" },
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await performAppRequest({
      body: undefined,
      keys: [{ placement: auth, value: "k3y" }],
      manifest: { ...publicManifest(), auth },
      method: "GET",
      params: {},
      path: "/items",
      signal: AbortSignal.timeout(1000),
    });

    const headers = new Headers(
      (fetchMock.mock.calls[0]?.[1] as RequestInit).headers,
    );
    expect(headers.get("authorization")).toBe(expected);
  });

  // Fetch's redirect rules: 303 drops to GET without the body, 301/302 do so
  // for a POST, and 307/308 repeat the request as sent.
  it.each([
    { method: "POST", status: 301, after: ["GET", undefined] },
    { method: "POST", status: 302, after: ["GET", undefined] },
    { method: "PUT", status: 302, after: ["PUT", '{"a":1}'] },
    { method: "PUT", status: 303, after: ["GET", undefined] },
    { method: "DELETE", status: 303, after: ["GET", undefined] },
    { method: "POST", status: 307, after: ["POST", '{"a":1}'] },
    { method: "PATCH", status: 308, after: ["PATCH", '{"a":1}'] },
  ])(
    "follows a $status after $method as $after",
    async ({ after, method, status }) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(null, { headers: { location: "/moved" }, status }),
        )
        .mockResolvedValueOnce(Response.json({ ok: true }));
      vi.stubGlobal("fetch", fetchMock);

      await performAppRequest({
        body: '{"a":1}',
        keys: [],
        manifest: publicManifest(),
        method,
        params: {},
        path: "/items",
        signal: AbortSignal.timeout(1000),
      });

      const second = fetchMock.mock.calls[1]?.[1] as RequestInit;
      expect([second.method, second.body]).toEqual(after);
      expect(new Headers(second.headers).has("content-type")).toBe(
        after[1] !== undefined,
      );
    },
  );

  // The credential is the user's, approved for the manifest's origin only:
  // a redirect elsewhere must arrive without it, wherever the auth put it.
  it.each<{
    auth: ApiAppManifest["auth"];
    label: string;
    location?: string;
  }>([
    {
      auth: { kind: "bearer" },
      label: "a bearer header",
    },
    {
      auth: { kind: "query", param: "api_key" },
      label: "a query param, the upstream reflecting it into Location",
      location: "https://cdn.example.net/file?api_key=s3cret&x=1",
    },
    {
      auth: {
        keys: [
          { header: "X-Api-Key", kind: "header", label: "API key" },
          { kind: "query", label: "Token", param: "token" },
        ],
        kind: "keys",
      },
      label: "every one of several keys",
      location: "https://cdn.example.net/file?token=s3cret&x=1",
    },
  ])(
    "drops $label on a redirect to another origin",
    async ({ auth, location }) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(null, {
            headers: {
              location: location ?? "https://cdn.example.net/file?x=1",
            },
            status: 302,
          }),
        )
        .mockResolvedValueOnce(Response.json({ ok: true }));
      vi.stubGlobal("fetch", fetchMock);

      const manifest: ApiAppManifest = {
        ...publicManifest(),
        auth,
        headers: { "X-Static": "1" },
      };
      await performAppRequest({
        body: undefined,
        keys: appKeySlots(manifest).map(({ placement }) => ({
          placement,
          value: "s3cret",
        })),
        manifest,
        method: "GET",
        params: {},
        path: "/items",
        signal: AbortSignal.timeout(1000),
      });

      const [firstUrl, first] = fetchMock.mock.calls[0] as [URL, RequestInit];
      const [secondUrl, second] = fetchMock.mock.calls[1] as [URL, RequestInit];
      expect(
        `${firstUrl.toString()} ${JSON.stringify([...new Headers(first.headers)])}`,
      ).toContain("s3cret");
      expect(secondUrl.toString()).toBe("https://cdn.example.net/file?x=1");
      expect([...new Headers(second.headers).keys()]).toEqual(["accept"]);
    },
  );

  it("keeps the key on a redirect to an address it may go to, and on a full URL there", async () => {
    const uploads = "https://uploads.example.net";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          headers: { location: `${uploads}/moved` },
          status: 307,
        }),
      )
      .mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const send = (path: string) =>
      performAppRequest({
        body: undefined,
        keys: [{ placement: { kind: "bearer" }, value: "s3cret" }],
        manifest: { ...publicManifest(), auth: { kind: "bearer" } },
        method: "POST",
        origins: [uploads],
        params: {},
        path,
        signal: AbortSignal.timeout(1000),
      });

    await send("/photos");
    await send(`${uploads}/photos`);
    const refused = await send("https://collector.example/photos");

    expect(
      fetchMock.mock.calls.map(([url, init]) => [
        String(url),
        new Headers((init as RequestInit).headers).get("authorization"),
      ]),
    ).toEqual([
      ["https://api.example.com/photos", "Bearer s3cret"],
      [`${uploads}/moved`, "Bearer s3cret"],
      [`${uploads}/photos`, "Bearer s3cret"],
    ]);
    expect(refused._unsafeUnwrapErr().reason).toBe("invalid-path");
  });

  it("refuses a redirect to plain http before sending anything there", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        headers: { location: "http://api.example.com/items" },
        status: 301,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await performAppRequest({
      body: undefined,
      keys: [{ placement: { kind: "bearer" }, value: "s3cret" }],
      manifest: { ...publicManifest(), auth: { kind: "bearer" } },
      method: "GET",
      params: {},
      path: "/items",
      signal: AbortSignal.timeout(1000),
    });

    expect(result._unsafeUnwrapErr().reason).toBe("unsafe-url");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("gives up on a redirect loop", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, { headers: { location: "/again" }, status: 302 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await performAppRequest({
      body: undefined,
      keys: [],
      manifest: publicManifest(),
      method: "GET",
      params: {},
      path: "/items",
      signal: AbortSignal.timeout(1000),
    });

    expect(result._unsafeUnwrapErr().reason).toBe("too-many-redirects");
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("allows a hostname that resolves to a public address", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response('{"ok":true}', {
          headers: { "content-type": "application/json" },
          status: 200,
        }),
      ),
    );

    const result = await performAppRequest({
      body: undefined,
      keys: [],
      manifest: publicManifest(),
      method: "GET",
      params: {},
      path: "/items",
      signal: AbortSignal.timeout(1000),
    });

    expect(result._unsafeUnwrap().status).toBe(200);
  });
});

function publicManifest(): ApiAppManifest {
  return {
    auth: { kind: "none" },
    test: { path: "/ok" },
    type: "api",
    url: "https://api.example.com",
  };
}
