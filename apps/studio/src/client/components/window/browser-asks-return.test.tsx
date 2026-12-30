import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { extensionInstallModalAtom } from "@/client/atoms/extension-install-modal";
import { renderWithProviders } from "@/tests/render";

import { ExtensionInstallModal } from "../studio-modals/extension-install-modal";
import { CertificatePickerSheet } from "./browser-guest-security";
import { ScreenShareSheet } from "./browser-screen-share";

const { answered } = vi.hoisted(() => ({
  answered: vi.fn((_route: string, _input: unknown) => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    // Sent as a dialog opens, and no answer.
    { window: { noteWakeOnlyAreas: { call: () => Promise.resolve() } } },
    { call: answered, mutate: answered },
  ),
}));

afterEach(() => {
  vi.clearAllMocks();
});

/** What was sent once Cancel is pressed: answers go a moment after a press, so one Return had sent comes first. */
async function sentThroughCancel() {
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => {
    expect(answered).toHaveBeenCalled();
  });
  return answered.mock.calls.map(([, input]) => input);
}

// A site or an extension brings these up at any moment, a stray Return's
// included, so Return grants nothing from where the keyboard starts.

it("leaves an extension's ask to a click on Allow", async () => {
  const { store } = renderWithProviders(<ExtensionInstallModal />);
  store.set(extensionInstallModalAtom, {
    askId: "ask",
    icon: null,
    kind: "allow-more",
    lines: ["Read your browsing history"],
    name: "Tab Counter",
    notWorking: null,
  });
  const allow = await screen.findByRole("button", { name: "Allow" });
  expect(document.activeElement).not.toBe(allow);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter" });
  expect(answered).not.toHaveBeenCalled();
  fireEvent.click(allow);
  expect(answered.mock.calls[0]?.[1]).toEqual({ allow: true, askId: "ask" });
});

it("leaves a site's certificate ask to a click on Continue", async () => {
  renderWithProviders(
    <CertificatePickerSheet
      request={{
        certificates: [
          {
            fingerprint: "one",
            issuer: "Example CA",
            subject: "Sam",
            validExpiry: 1_900_000_000,
          },
        ],
        id: "ask",
        site: "intranet.example",
        targetId: browserTargetOf(StoreId.newTabId()),
      }}
    />,
  );
  fireEvent.keyDown(screen.getByRole("radio"), { key: "Enter" });
  expect(await sentThroughCancel()).toEqual([{ fingerprint: null, id: "ask" }]);
});

it("leaves a page's screen ask to a click on Share", async () => {
  renderWithProviders(
    <ScreenShareSheet
      share={{
        id: "ask",
        site: "meet.example",
        sources: [
          { id: "screen:1", kind: "screen", name: "Screen 1", thumbnail: "" },
        ],
        targetId: browserTargetOf(StoreId.newTabId()),
      }}
    />,
  );
  const source = screen.getByRole("button", { name: "Screen 1" });
  fireEvent.click(source);
  fireEvent.keyDown(source, { key: "Enter" });
  expect(await sentThroughCancel()).toEqual([{ id: "ask", sourceId: null }]);
});
