import { StoreId } from "@instrument-org/workspace/electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startPhoneRequestTiming } from "./phone-request-timing";

vi.mock("./mac-native", () => ({ watchKeyValueStore: vi.fn() }));

const PHONE_KEY = "timing.phone-1";
const ASKED = Date.parse("2026-05-04T10:00:00.250Z");

type Watch = NonNullable<
  Parameters<typeof startPhoneRequestTiming>[0]["watch"]
>;

/** Starts the timing over a stand-in for the store, and answers what it logs and how to change it. */
async function started({ hasPhone = true } = {}) {
  const lines: string[] = [];
  const watch = vi.fn<Watch>(() => true);
  await startPhoneRequestTiming({
    log: (line) => lines.push(line),
    watch,
    whenPhone: () => Promise.resolve(hasPhone),
  });
  return { heard: watch.mock.calls[0]?.[0], lines, watch };
}

beforeEach(() => {
  vi.useFakeTimers({ now: ASKED + 2310 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("startPhoneRequestTiming", () => {
  it("opens no store where no phone uses the workspace", async () => {
    const { watch } = await started({ hasPhone: false });
    expect(watch).not.toHaveBeenCalled();
  });

  it("logs each request once as it arrives, and only counts those already there", async () => {
    const { heard, lines } = await started();
    const before = { at: ASKED / 1000 - 60, id: StoreId.newMessageId() };
    const id = StoreId.newMessageId();
    const values = { [PHONE_KEY]: { at: ASKED / 1000, id } };

    heard?.({ kind: "held", values: { [PHONE_KEY]: before } });
    heard?.({ kind: "changed", values: { [PHONE_KEY]: before } });
    heard?.({ kind: "changed", values });
    heard?.({ kind: "changed", values });

    expect(lines).toEqual([
      "Phone requests by key-value store: listening, 1 already there",
      `Phone request ${id} by key-value store: asked 2026-05-04T10:00:00.250Z, arrived 2026-05-04T10:00:02.560Z, 2310 ms`,
    ]);
  });

  it("passes over a value that is not a phone's request", async () => {
    const { heard, lines } = await started();
    const id = StoreId.newMessageId();

    heard?.({
      kind: "changed",
      values: {
        other: { at: ASKED / 1000, id },
        "timing.phone-2": { at: 1e300, id },
        "timing.phone-3": { at: ASKED / 1000, id: "Buy milk" },
      },
    });

    expect(lines).toEqual([]);
  });
});
