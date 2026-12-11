import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchForMcp } from "./fetch";

afterEach(() => {
  vi.unstubAllGlobals();
});

function refresh(token: string) {
  return fetchForMcp("https://auth.example/token", {
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: token,
    }),
    method: "POST",
  });
}

describe("fetchForMcp", () => {
  it("shares one refresh among callers holding the same refresh token", async () => {
    let answer = 0;
    const fetchMock = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      answer += 1;
      return Response.json({ access_token: `at-${answer}` });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [first, second] = await Promise.all([
      refresh("rt-shared"),
      refresh("rt-shared"),
    ]);
    const late = await refresh("rt-shared");
    await refresh("rt-other");

    expect(await first.json()).toEqual({ access_token: "at-1" });
    expect(await second.json()).toEqual({ access_token: "at-1" });
    expect(await late.json()).toEqual({ access_token: "at-1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("tries a refused refresh again rather than keeping the refusal", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: "temporarily_unavailable" }, { status: 503 }),
      )
      .mockResolvedValueOnce(Response.json({ access_token: "at" }));
    vi.stubGlobal("fetch", fetchMock);

    expect((await refresh("rt-retry")).status).toBe(503);
    expect((await refresh("rt-retry")).status).toBe(200);
  });

  it.each([
    [
      "a refusal as invalid_grant",
      "bad_client_secret",
      {
        body: {
          error: "invalid_grant",
          error_description: "bad_client_secret",
        },
        status: 400,
      },
    ],
    [
      "Slack's own trouble as it was",
      "internal_error",
      { body: { error: "internal_error", ok: false }, status: 200 },
    ],
  ])(
    "hands on a refresh answered ok: false with %s",
    async (_, code, expected) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ error: code, ok: false })),
      );
      vi.spyOn(console, "warn").mockImplementation(() => {});

      const answer = await refresh(`rt-${code}`);

      expect({ body: await answer.json(), status: answer.status }).toEqual(
        expected,
      );
    },
  );

  it("logs the host, status and error code of a refresh refused with a 200, never a token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ error: "invalid_refresh_token", ok: false }),
      ),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await refresh("rt-slack");
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });

    expect(warn.mock.calls).toMatchInlineSnapshot(`
      [
        [
          "MCP token refresh refused: auth.example HTTP 200 (invalid_refresh_token)",
        ],
      ]
    `);
    warn.mockRestore();
  });
});
