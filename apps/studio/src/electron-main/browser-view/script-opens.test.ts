import { PAGE_SCRIPT_OPEN_CHANNEL } from "@/shared/browser-guest-channels";
import { type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";

import { followScriptOpens } from "./script-opens";

function openPage() {
  const ipc = new EventEmitter();
  const onReused = vi.fn();
  const { wasAsked } = followScriptOpens(
    // Only the one method followed is reached.
    { ipc: ipc as unknown as WebContents["ipc"] },
    onReused,
  );
  return {
    onReused,
    tell: (step: string, reused?: string) => {
      ipc.emit(PAGE_SCRIPT_OPEN_CHANNEL, {}, step, reused);
    },
    wasAsked,
  };
}

it("counts one open as the script's, asked about before its call returns", () => {
  const { tell, wasAsked } = openPage();
  expect(wasAsked()).toBe(false);
  tell("start");
  expect(wasAsked()).toBe(true);
  // A link the page's script clicks before the call returns.
  expect(wasAsked()).toBe(false);
  tell("end");

  tell("start");
  tell("end");
  expect(wasAsked()).toBe(false);
});

it("hears of a named tab opened again only when main was not asked about it", () => {
  const { onReused, tell, wasAsked } = openPage();
  tell("start");
  wasAsked();
  tell("end", "login");
  expect(onReused).not.toHaveBeenCalled();

  tell("start");
  tell("end", "login");
  expect(onReused).toHaveBeenCalledExactlyOnceWith("login");
});
