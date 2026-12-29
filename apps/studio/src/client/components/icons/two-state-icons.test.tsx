import { render } from "@testing-library/react";
import { type ReactElement } from "react";
import { expect, it } from "vitest";

import { IconWithDot } from "./icon-with-dot";
import {
  CopyCheckIcon,
  PinFillIcon,
  PlayPauseIcon,
  SendStopIcon,
  SpeakerMuteIcon,
  StarFillIcon,
} from "./two-state-icons";

/** An icon's first drawing: its commands, without their numbers. */
function commandsOf(icon: ReactElement) {
  const { container, unmount } = render(icon);
  const d = container.querySelector("path")?.getAttribute("d") ?? "";
  unmount();
  return { commands: d.replaceAll(/[^a-z]/gi, ""), d };
}

// The browser eases between two drawings only when their commands match, and
// otherwise swaps them without a word.
it.each<[string, (isOn: boolean) => ReactElement]>([
  ["copy", (isOn) => <CopyCheckIcon isCopied={isOn} />],
  ["pin", (isOn) => <PinFillIcon isFilled={isOn} />],
  ["play", (isOn) => <PlayPauseIcon isPlaying={isOn} />],
  ["send", (isOn) => <SendStopIcon isStop={isOn} />],
  ["speaker", (isOn) => <SpeakerMuteIcon isMuted={isOn} />],
  ["star", (isOn) => <StarFillIcon isFilled={isOn} />],
  ...(
    ["branch", "chat", "help", "paused", "scheduled", "sidebar"] as const
  ).map((shape): [string, (isOn: boolean) => ReactElement] => [
    `${shape} with a dot`,
    (isOn) => (
      <IconWithDot dot={isOn ? "unread" : undefined} shape={shape} size={16} />
    ),
  ]),
])("draws %s two ways the browser can ease between", (_name, icon) => {
  const off = commandsOf(icon(false));
  const on = commandsOf(icon(true));
  expect(on.d).not.toBe(off.d);
  expect(on.commands).toBe(off.commands);
});
