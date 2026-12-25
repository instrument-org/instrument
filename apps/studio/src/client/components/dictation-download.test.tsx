import { type Dictation } from "@/client/hooks/use-dictation";
import {
  type DictationHereState,
  type DictationModelStatus,
} from "@/shared/dictation";
import { renderWithProviders } from "@/tests/render";
import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  DictationDownloadPopover,
  DictationReadyToast,
} from "./dictation-download";

const mocks = vi.hoisted(() => ({
  openSettings: vi.fn(),
  preferences: {} as Record<string, unknown>,
  state: {} as DictationHereState,
  success: vi.fn(),
}));

vi.mock(import("@/client/rpc/client"), async () => {
  const live = (key: string, read: () => unknown) => ({
    experimental_liveOptions: () => ({
      queryFn: () => Promise.resolve(read()),
      queryKey: [key],
    }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      auth: { live: { hasToken: live("token", () => true) } },
      dictation: {
        here: {
          cancelDownload: { mutationOptions: () => ({}) },
          download: { mutationOptions: () => ({}) },
          live: { state: live("state", () => mocks.state) },
        },
      },
      preferences: {
        live: { get: live("preferences", () => mocks.preferences) },
      },
    }),
  };
});
vi.mock(import("@/client/lib/toast"), () => ({
  // `as`: only the call the component makes.
  toast: { success: mocks.success } as never,
}));
vi.mock(import("@/client/atoms/settings-modal"), () => ({
  openSettings: mocks.openSettings,
}));

const absent: DictationModelStatus = { kind: "absent" };
/** Nothing here but the European model, as `european`, on a German computer. */
const german = (european: DictationModelStatus): DictationHereState => ({
  kept: european.kind === "ready" ? ["european"] : [],
  models: { english: absent, european, hindi: absent, multilingual: absent },
  systemLanguage: "de",
});

beforeEach(() => {
  mocks.preferences = {};
  mocks.success.mockReset();
});

it("names the language that is ready, picked by the download or not, and opens its setting", async () => {
  mocks.state = german({ kind: "downloading", receivedMb: 700 });
  const { queryClient } = renderWithProviders(<DictationReadyToast />);
  await waitFor(() => {
    expect(queryClient.getQueryData(["preferences"])).toBeDefined();
    expect(queryClient.getQueryData(["state"])).toBeDefined();
  });
  act(() => {
    queryClient.setQueryData(["state"], german({ kind: "ready" }));
  });
  await waitFor(() => {
    expect(mocks.success).toHaveBeenCalledOnce();
  });
  const [title, options] = mocks.success.mock.calls[0] ?? [];
  expect(title).toBe("Dictation in German is ready");
  options.action.onClick();
  expect(mocks.openSettings).toHaveBeenCalledWith({
    setting: "dictation-language",
    tab: "General",
  });
});

it("closes the offer once the download is ready, so it can't come up by itself later", async () => {
  mocks.state = german({ kind: "downloading", receivedMb: 700 });
  const close = vi.fn();
  // `as`: the popover reads the offer alone.
  const dictation = {
    download: { close, isOpen: true },
  } as unknown as Dictation;
  const { queryClient } = renderWithProviders(
    <DictationDownloadPopover dictation={dictation}>
      <button type="button">Dictate</button>
    </DictationDownloadPopover>,
  );
  await screen.findByText("Downloading dictation");
  expect(close).not.toHaveBeenCalled();
  act(() => {
    queryClient.setQueryData(["state"], german({ kind: "ready" }));
    // A finished download picks its language.
    queryClient.setQueryData(["preferences"], { dictationLanguage: "de" });
  });
  await waitFor(() => {
    expect(close).toHaveBeenCalled();
  });
});

it("says a download a quit cut short can be picked up, without blaming the connection", async () => {
  mocks.state = german({ kind: "stopped", reason: "unfinished" });
  // `as`: the popover reads the offer alone.
  const dictation = {
    download: { close: vi.fn(), isOpen: true },
  } as unknown as Dictation;
  renderWithProviders(
    <DictationDownloadPopover dictation={dictation}>
      <button type="button">Dictate</button>
    </DictationDownloadPopover>,
  );
  await screen.findByText("Download didn’t finish");
  expect(
    screen.getByText("Try again to pick up where it left off."),
  ).toBeDefined();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
});
