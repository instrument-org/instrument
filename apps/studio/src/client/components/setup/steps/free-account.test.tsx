import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { renderWithDefaultStore } from "@/tests/render";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { type LastConnection, noteConnection } from "../last-connection";
import { FreeAccountStep } from "./free-account";

const calls = vi.hoisted(() => [] as string[]);
const google = vi.hoisted(() => ({ waiting: false }));

vi.mock("@/client/hooks/use-connect", () => ({
  useInstrumentConnect: () => ({
    cancel: () => calls.push("cancel"),
    waiting: google.waiting,
  }),
}));

// Google's sign-in, as a button that answers with what the test names.
vi.mock("@/client/components/connect-button", () => ({
  ConnectButton: ({
    onResult,
  }: {
    onResult: (result: ConnectResult) => void;
  }) => (
    <>
      <button
        onClick={() => {
          onResult({ outcome: { kind: "ready" } });
        }}
        type="button"
      >
        Google ready
      </button>
      <button
        onClick={() => {
          onResult({
            outcome: {
              invite: {
                endsAt: Date.UTC(2027, 0, 28, 12),
                from: "Priya",
                name: "Sam",
                shownAs: { months: 1, plan: "basic" },
              },
              kind: "ready",
            },
          });
        }}
        type="button"
      >
        Google ready with an invite
      </button>
      <button
        onClick={() => {
          onResult({ outcome: { kind: "sign-up-refused" } });
        }}
        type="button"
      >
        Google refused
      </button>
    </>
  ),
}));

function renderStep() {
  calls.length = 0;
  renderWithDefaultStore(
    <FreeAccountStep
      hold={() => {}}
      isLast={false}
      isNewStepOnly={false}
      onContinue={() => calls.push("continue")}
      onFinish={() => {}}
      step="free-account"
    />,
  );
}

describe("FreeAccountStep", () => {
  it("goes on once Google signs in", () => {
    renderStep();
    fireEvent.click(screen.getByRole("button", { name: "Google ready" }));
    expect(calls).toEqual(["continue"]);
  });

  it("welcomes someone whose sign-in claimed an invite, then goes on", () => {
    renderStep();
    fireEvent.click(
      screen.getByRole("button", { name: "Google ready with an invite" }),
    );
    expect(screen.getByRole("heading", { name: "Welcome, Sam" })).toBeDefined();
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(calls).toEqual(["continue"]);
  });

  it("stays put when the account isn't made", () => {
    renderStep();
    fireEvent.click(screen.getByRole("button", { name: "Google refused" }));
    expect(calls).toEqual([]);
  });

  it("goes on with Not now", () => {
    renderStep();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(calls).toEqual(["cancel", "continue"]);
  });

  it("says where to finish while the browser has Google, and still takes its answer", () => {
    google.waiting = true;
    renderStep();
    google.waiting = false;
    expect(
      screen.getByRole("heading", { name: "Finish in your browser" }),
    ).toBeDefined();
    expect(
      screen.getByText("Signing in with Google in your browser"),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Not now" })).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Google ready" }),
    );
    expect(calls).toEqual(["continue"]);
  });

  it.each<[LastConnection, string, string[]]>([
    [
      { kind: "sign-in", provider: "chatgpt" },
      "doesn’t count against your ChatGPT subscription",
      ["Dictation", "Images"],
    ],
    [
      {
        kind: "key",
        providerConfigId: AIProviderConfigIdSchema.parse("openai"),
      },
      "doesn’t use your subscription or your key",
      ["Web search", "Dictation", "Images"],
    ],
  ])(
    "says what a free account adds and leaves alone after %o",
    (connection, line, perks) => {
      noteConnection(connection);
      renderStep();
      expect(screen.getByText(line, { exact: false })).toBeDefined();
      expect(
        ["Web search", "Dictation", "Images"].filter((title) =>
          screen.queryByText(title),
        ),
      ).toEqual(perks);
    },
  );
});
