import { pageRequestAtom } from "@/client/atoms/page-requests";
import {
  type ComputerChoice,
  ComputerMenu,
} from "@/client/components/computer-picker";
import { ComposerFrame } from "@/client/components/composer-frame";
import { type WorkspaceDevice } from "@/client/components/settings/computers-section";
import { installKeyboardHome } from "@/client/lib/keyboard-home";
import { letGo, pressOn } from "@/tests/pointer-drag";
import { renderInBrowser } from "@/tests/render-browser";
import { StoreId } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TurnElsewhereLine } from "./turn-elsewhere";

const LAPTOP: WorkspaceDevice = {
  device: "dev_MACB00K1",
  form: "laptop",
  name: "MacBook",
  platform: "darwin",
  thisDevice: true,
};
const DESKTOP: WorkspaceDevice = {
  device: "dev_ST0D10XX",
  form: "desktop",
  name: "Studio Mac",
  platform: "darwin",
  state: { since: 0, state: "awake", takesTasks: true, takesTurns: true },
  thisDevice: false,
};

const choice: ComputerChoice = {
  computers: [LAPTOP, DESKTOP],
  here: LAPTOP.device,
  modelChoice: undefined,
  modelFor: () => undefined,
  models: undefined,
  nameOf: () => DESKTOP.name,
  pick: () => {},
  pickModel: () => {},
  pickModelChoice: () => {},
  picked: DESKTOP,
  runsOn: DESKTOP.device,
  sendsOn: DESKTOP.device,
};

let uninstall: () => void;
beforeEach(() => {
  uninstall = installKeyboardHome();
});
afterEach(() => {
  uninstall();
});

/** A chat at its end, over a reply box folded under a question card. */
function Chat({ onMove }: { onMove: (device: string) => void }) {
  return (
    <div className="flex h-96 w-120 flex-col">
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        data-testid="transcript"
        ref={(element) => {
          // Held at its end as the box under it changes height.
          const observer = new ResizeObserver(() => {
            element?.scrollTo(0, element.scrollHeight);
          });
          if (element) {
            observer.observe(element);
          }
          return () => {
            observer.disconnect();
          };
        }}
      >
        <div className="h-200" />
        <TurnElsewhereLine
          asleep={false}
          menu={
            <ComputerMenu
              choice={choice}
              move={{
                from: DESKTOP.device,
                newModelOn: () => undefined,
                onMove,
              }}
              on={DESKTOP.device}
              onReturnFocus={() => {
                document
                  .querySelector<HTMLElement>('[aria-label="Reply"]')
                  ?.focus();
              }}
            />
          }
          name={DESKTOP.name}
          turn={{
            at: Date.now(),
            device: DESKTOP.device as never,
            message: StoreId.newMessageId(),
            status: "running",
          }}
        />
      </div>
      <ComposerFrame
        actions={<button type="button">Send</button>}
        folds="without-keyboard"
        maxHeight={null}
      >
        <div
          aria-label="Reply"
          className="prompt-editor min-h-12"
          contentEditable
          role="textbox"
        />
      </ComposerFrame>
    </div>
  );
}

const frames = async () => {
  for (let frame = 0; frame < 5; frame += 1) {
    await new Promise(requestAnimationFrame);
  }
};

it("keeps the computer menu open under a press that takes the keyboard from the reply box", async () => {
  const onMove = vi.fn();
  const screen = await renderInBrowser(<Chat onMove={onMove} />);
  const reply = screen.getByRole("textbox", { name: "Reply" });
  await reply.click();
  const box = reply
    .element()
    .closest<HTMLElement>('[data-slot="composer-frame"]');
  const unfolded = box?.offsetHeight;

  await pressOn(screen.getByRole("button", { name: "Studio Mac" }));
  await frames();
  expect(box?.offsetHeight).toBe(unfolded);
  await letGo();
  await frames();

  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  expect(onMove).not.toHaveBeenCalled();
});

it("opens Settings from Manage Computers without calling the reply box back", async () => {
  const screen = await renderInBrowser(<Chat onMove={vi.fn()} />);
  await screen.getByRole("button", { name: "Studio Mac" }).click();
  await screen.getByRole("menuitem", { name: "Manage Computers" }).click();
  await frames();
  expect(getDefaultStore().get(pageRequestAtom)).toEqual({
    settings: { tab: "Computers" },
  });
  expect(document.activeElement?.getAttribute("aria-label")).not.toBe("Reply");
});
