import { type OnBeforeRequestListenerDetails } from "electron";
import { describe, expect, it } from "vitest";

import { holdUntil } from "./hold-requests";

// `as`: only the address is read here.
const request = (url: string) => ({ url }) as OnBeforeRequestListenerDetails;

describe("holdUntil", () => {
  it.each(["succeeds", "fails"])(
    "holds a page's request until the wait %s",
    async (how) => {
      let settle = () => {};
      const ready = new Promise<void>((resolve, reject) => {
        settle = () => {
          if (how === "fails") {
            reject(new Error("unreadable"));
          } else {
            resolve();
          }
        };
      });
      const answer = holdUntil(ready, () => ({}));
      let isAnswered = false;
      const held = Promise.resolve(
        answer(request("https://bank.example")),
      ).then(() => {
        isAnswered = true;
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(isAnswered).toBe(false);

      settle();
      await held;
      expect(answer(request("https://bank.example/next"))).toEqual({});
    },
  );

  it("refuses a blocked request without waiting", () => {
    const answer = holdUntil(new Promise(() => {}), () => ({ cancel: true }));
    expect(answer(request("https://ads.example"))).toEqual({ cancel: true });
  });
});
