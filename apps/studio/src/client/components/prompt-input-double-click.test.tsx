import { NO_MODELS_THERE } from "@/tests/model-elsewhere";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";

import { PromptInput } from "./prompt-input";
import { LOADER_DELAY_MS } from "./ui/delayed";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

/**
 * The chat's composer as `chat.tsx` holds it: sending empties the box and
 * starts the chat, which offers Stop. What it sends is the attachments lead
 * and the model is another computer's, so nothing here waits on a catalog.
 */
function ChatComposer({
  isLoading = false,
  onStop,
}: {
  isLoading?: boolean;
  onStop: () => void;
}) {
  const [isRunning, setIsRunning] = useState(false);
  return (
    <PromptInput
      attachmentsLead={isRunning ? undefined : <span>quote.pdf</span>}
      draftKey={{ id: "composer", scope: "transient" }}
      hasAttachmentsLead={!isRunning}
      isLoading={isLoading}
      modelElsewhere={NO_MODELS_THERE}
      modelURI={AIGatewayModelURI.Schema.parse(
        "test/model?provider=openrouter&providerConfigId=x",
      )}
      onModelChange={() => undefined}
      onSubmit={() => {
        setIsRunning(true);
      }}
      {...(isRunning ? { onStop } : {})}
    />
  );
}

it("does not stop the chat on the second click of a double click on Send", () => {
  const onStop = vi.fn();
  renderWithProviders(<ChatComposer onStop={onStop} />);
  fireEvent.click(screen.getByRole("button", { name: /^send/i }), {
    detail: 1,
  });
  const stop = screen.getByRole("button", { name: "Stop" });
  fireEvent.click(stop, { detail: 2 });
  expect(onStop).not.toHaveBeenCalled();
  fireEvent.click(stop, { detail: 1 });
  expect(onStop).toHaveBeenCalledOnce();
});

it("does not stop the chat while the Return that pressed Send is held", () => {
  renderWithProviders(<ChatComposer onStop={vi.fn()} />);
  const button = screen.getByRole("button", { name: /^send/i });
  fireEvent.click(button);
  // The same button, so it still has the keyboard and hears the key repeat.
  expect(screen.getByRole("button", { name: "Stop" })).toBe(button);
  // False is a press the button was kept from acting on.
  expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
});

it("leaves Send looking as it did until storing the message takes a while", () => {
  vi.useFakeTimers();
  try {
    const box = (isLoading: boolean) => (
      <ChatComposer isLoading={isLoading} onStop={vi.fn()} />
    );
    const { rerender } = renderWithProviders(box(false));
    const button = screen.getByRole("button", { name: /^send/i });
    const arrow = button.querySelector("svg");
    rerender(box(true));
    act(() => {
      vi.advanceTimersByTime(LOADER_DELAY_MS - 1);
    });
    expect(button.querySelector("svg")).toBe(arrow);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole("status")).not.toBeNull();
    rerender(box(false));
    rerender(box(true));
    expect(screen.queryByRole("status")).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
