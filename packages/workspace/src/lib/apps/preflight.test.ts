import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { packageExists, packageFirstPublished } from "./preflight";

describe("a package's registry", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const answers = (body: object) =>
    vi.mocked(fetch).mockResolvedValue(Response.json(body));

  // Both registries answer 404 for a name with a version on it.
  it.each([
    [
      "@acme/notes-mcp@1.2.0",
      "node",
      "https://registry.npmjs.org/@acme%2Fnotes-mcp",
    ],
    [
      "Notes_MCP[http]==1.2.0",
      "python",
      "https://pypi.org/pypi/notes-mcp/json",
    ],
  ] as const)(
    "is asked about %s by its name alone",
    async (spec, runtime, url) => {
      answers({});
      await packageExists(spec, runtime);
      expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(url);
    },
  );

  it("says when an npm package was first published", async () => {
    answers({
      time: {
        "1.0.0": "2026-12-17T10:00:00.000Z",
        created: "2026-12-17T09:00:00.000Z",
        modified: "2026-12-20T09:00:00.000Z",
      },
    });
    expect(await packageFirstPublished("notes-mcp", "node")).toBe(
      Date.parse("2026-12-17T09:00:00.000Z"),
    );
  });

  it("takes the earliest file PyPI has, whatever order its versions come in", async () => {
    answers({
      releases: {
        "0.1.0": [{ upload_time_iso_8601: "2026-12-10T09:00:00.000000Z" }],
        "0.0.1": [],
        "0.0.2": [
          { upload_time_iso_8601: "2026-12-02T09:00:05.000000Z" },
          { upload_time_iso_8601: "2026-12-02T09:00:00.000000Z" },
        ],
      },
    });
    expect(await packageFirstPublished("notes-mcp", "python")).toBe(
      Date.parse("2026-12-02T09:00:00.000Z"),
    );
  });

  it("stops reading an answer that goes on and on", async () => {
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 40) {
          controller.close();
        } else {
          controller.enqueue(chunk);
        }
      },
    });
    vi.mocked(fetch).mockResolvedValue(new Response(body));
    expect(await packageFirstPublished("notes-mcp", "node")).toBeUndefined();
    expect(sent).toBeLessThan(20);
  });

  it("gives no date where the registry gives none", async () => {
    answers({ releases: { "0.0.1": [] } });
    expect(await packageFirstPublished("notes-mcp", "python")).toBeUndefined();
    answers({ name: "notes-mcp" });
    expect(await packageFirstPublished("notes-mcp", "node")).toBeUndefined();
  });
});
