import { LogOutButton } from "@/client/components/log-out-button";
import { NetworkStatusIndicator } from "@/client/components/network-status/network-status-pill";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ language: "en" }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        ({
          "dictation.here.live.state": {
            kept: [],
            models: {
              english: { kind: "ready" },
              european: { kind: "absent" },
              hindi: { kind: "absent" },
              multilingual: { kind: "absent" },
            },
          },
          "network.live.status": {
            platformApiBaseUrl: "https://api.example.com",
            status: "instrument-unreachable",
          },
          "preferences.live.get": { dictationLanguage: state.language },
        })[route],
    },
  ),
}));

describe("what stops with the Instrument account", () => {
  beforeEach(() => {
    state.language = "en";
  });

  it("leaves dictation out once the language picked is on this computer", async () => {
    renderWithProviders(
      <>
        <LogOutButton />
        <NetworkStatusIndicator />
      </>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Can’t reach Instrument" }),
    );
    expect(
      await screen.findByText(
        "Instrument’s AI models, web search and image generation aren’t available right now.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Sign out"));
    expect(
      await screen.findByText(
        "You’ll need to sign in again to use Instrument’s AI models, web search and image generation.",
      ),
    ).toBeTruthy();
  });

  it("names dictation while another language is the one picked", async () => {
    state.language = "de";
    renderWithProviders(
      <>
        <LogOutButton />
        <NetworkStatusIndicator />
      </>,
    );
    // The pill is up once the routes have answered.
    await screen.findByRole("button", { name: "Can’t reach Instrument" });
    fireEvent.click(screen.getByText("Sign out"));
    expect(
      await screen.findByText(
        "You’ll need to sign in again to use Instrument’s AI models, web search, dictation and image generation.",
      ),
    ).toBeTruthy();
  });
});
