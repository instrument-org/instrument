import { type OnErrorOccurredListenerDetails, type Session } from "electron";
import { withResolvers } from "radashi";
import { expect, it } from "vitest";

import { requestSignals } from "./request-signals";

const URL_ASKED = "app://files/harbor%20map.png";

function handler() {
  let gone: ((details: OnErrorOccurredListenerDetails) => void) | undefined;
  const withSignal = requestSignals(
    {
      webRequest: {
        onErrorOccurred: (
          _filter: unknown,
          listener: (details: OnErrorOccurredListenerDetails) => void,
        ) => {
          gone = listener;
        },
      },
      // `as`: the one listener the signals come from.
    } as unknown as Session,
    ["app://*/*"],
  );
  const signals: AbortSignal[] = [];
  const ask = () => {
    const answer = withResolvers<Response>();
    return {
      answer,
      response: withSignal(new Request(URL_ASKED), ({ signal }) => {
        signals.push(signal);
        return answer.promise;
      }),
    };
  };
  return {
    ask,
    // `as`: only what the signals read of it.
    leave: (method = "GET") =>
      gone?.({ method, url: URL_ASKED } as OnErrorOccurredListenerDetails),
    signals,
  };
}

it("aborts a request's signal once everyone who asked for its address has gone", () => {
  const { ask, leave, signals } = handler();
  void ask();
  void ask();
  leave("HEAD");
  leave();
  expect(signals.map(({ aborted }) => aborted)).toEqual([false, false]);
  leave();
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, true]);
});

it("counts no request already answered", async () => {
  const { ask, leave, signals } = handler();
  const first = ask();
  first.answer.resolve(new Response("map"));
  expect(await (await first.response).text()).toBe("map");
  void ask();
  leave();
  expect(signals.map(({ aborted }) => aborted)).toEqual([false, true]);
});
