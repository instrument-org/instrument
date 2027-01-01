import { type Dictation } from "@/client/hooks/use-dictation";
import {
  type DictationHereState,
  type DictationModelStatus,
} from "@/shared/dictation";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { DictationPopover, DictationDownloadToast } from "./dictation-download";

const mocks = vi.hoisted(() => ({
  accountOfferShown: vi.fn(),
  hasToken: true,
  openLogin: vi.fn(),
  setUsesAccount: vi.fn(),
  dismiss: vi.fn(),
  download: vi.fn(),
  error: vi.fn(),
  loading: vi.fn(),
  openSettings: vi.fn(),
  setLanguage: vi.fn(),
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
      auth: { live: { hasToken: live("token", () => mocks.hasToken) } },
      dictation: {
        here: {
          accountOfferShown: {
            call: () => {
              mocks.accountOfferShown();
              return Promise.resolve();
            },
          },
          cancelDownload: { mutationOptions: () => ({}) },
          download: {
            mutationOptions: () => ({
              mutationFn: (input: unknown) => {
                mocks.download(input);
                return Promise.resolve();
              },
            }),
          },
          live: { state: live("state", () => mocks.state) },
        },
        setLanguage: {
          mutationOptions: () => ({
            mutationFn: (input: unknown) => {
              mocks.setLanguage(input);
              return Promise.resolve();
            },
          }),
        },
        setUsesAccount: {
          mutationOptions: () => ({
            mutationFn: (input: unknown) => {
              mocks.setUsesAccount(input);
              return Promise.resolve();
            },
          }),
        },
      },
      preferences: {
        live: { get: live("preferences", () => mocks.preferences) },
      },
    }),
  };
});
vi.mock(import("@/client/lib/toast"), () => ({
  // `as`: only the calls the component makes.
  toast: {
    dismiss: mocks.dismiss,
    error: mocks.error,
    loading: mocks.loading,
    success: mocks.success,
  } as never,
}));
vi.mock(import("@/client/atoms/login-modal"), () => ({
  openLogin: mocks.openLogin,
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
  mocks.hasToken = true;
  for (const mock of [
    mocks.accountOfferShown,
    mocks.openLogin,
    mocks.setLanguage,
    mocks.setUsesAccount,
    mocks.dismiss,
    mocks.download,
    mocks.error,
    mocks.loading,
    mocks.success,
  ]) {
    mock.mockReset();
  }
});

it("names the language that is ready, picked by the download or not, and opens its setting", async () => {
  mocks.state = german({ kind: "downloading", receivedMb: 700 });
  const { queryClient } = renderWithProviders(<DictationDownloadToast />);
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
    accountOffer: {},
    download: { close, isOpen: true },
  } as unknown as Dictation;
  const { queryClient } = renderWithProviders(
    <DictationPopover dictation={dictation}>
      <button type="button">Dictate</button>
    </DictationPopover>,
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
    accountOffer: {},
    download: { close: vi.fn(), isOpen: true },
  } as unknown as Dictation;
  renderWithProviders(
    <DictationPopover dictation={dictation}>
      <button type="button">Dictate</button>
    </DictationPopover>,
  );
  await screen.findByText("Download didn’t finish");
  expect(
    screen.getByText("Try again to pick up where it left off."),
  ).toBeDefined();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
});

it.each([
  {
    has: [],
    kept: [],
    lacks: ["Auto-detect", "Japanese"],
    multilingual: { kind: "unavailable" },
  },
  // With nothing kept, Auto-detect would come back as the computer's German.
  { has: ["Japanese"], kept: [], lacks: ["Auto-detect"], multilingual: absent },
  {
    has: ["Auto-detect", "Japanese"],
    kept: ["hindi"],
    lacks: [],
    multilingual: absent,
  },
] satisfies {
  has: string[];
  kept: DictationHereState["kept"];
  lacks: string[];
  multilingual: DictationModelStatus;
}[])(
  "picks the language in the offer, from those this computer can read: $has",
  async ({ has, kept, lacks, multilingual }) => {
    const state = german(absent);
    mocks.state = { ...state, kept, models: { ...state.models, multilingual } };
    mocks.preferences = { dictationLanguage: "de" };
    // `as`: the popover reads the offer alone.
    const dictation = {
      accountOffer: {},
      download: { close: vi.fn(), isOpen: true },
    } as unknown as Dictation;
    const { queryClient } = renderWithProviders(
      <DictationPopover dictation={dictation}>
        <button type="button">Dictate</button>
      </DictationPopover>,
    );
    const menu = await screen.findByRole("combobox", { name: "Language" });
    expect(menu.textContent).toBe("German");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    const names = screen.getAllByRole("option").map((each) => each.textContent);
    expect(names).toEqual(expect.arrayContaining(["French", ...has]));
    for (const name of lacks) {
      expect(names).not.toContain(name);
    }
    fireEvent.keyDown(screen.getByRole("option", { name: "English" }), {
      key: "Enter",
    });
    await waitFor(() => {
      expect(mocks.setLanguage).toHaveBeenCalledWith({ language: "en" });
    });
    act(() => {
      queryClient.setQueryData(["preferences"], { dictationLanguage: "en" });
    });
    await screen.findByRole("button", { name: "Download (731 MB)" });
  },
);

/** Presses Download at the microphone, with nothing here yet. */
async function pressDownload() {
  mocks.state = german(absent);
  const close = vi.fn();
  // `as`: the popover reads the offer alone.
  const dictation = {
    accountOffer: {},
    download: { close, isOpen: true, onDownload: vi.fn() },
  } as unknown as Dictation;
  const { queryClient } = renderWithProviders(
    <>
      <DictationPopover dictation={dictation}>
        <button type="button">Dictate</button>
      </DictationPopover>
      <DictationDownloadToast />
    </>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /^Download \(/ }));
  expect(close).toHaveBeenCalled();
  return {
    become: (status: DictationModelStatus) => {
      act(() => {
        queryClient.setQueryData(["state"], german(status));
      });
    },
  };
}

it("follows a download pressed at the microphone in one toast, to its end", async () => {
  const { become } = await pressDownload();
  become({ kind: "downloading", receivedMb: 100, speed: 5_000_000 });
  await waitFor(() => {
    expect(mocks.loading).toHaveBeenCalledOnce();
  });
  const [title, { id, line }] = mocks.loading.mock.calls[0] ?? [];
  expect(title).toBe("Downloading dictation");
  expect(line).toContain("5.0 MB/s");
  become({ kind: "downloading", receivedMb: 100, waiting: true });
  await waitFor(() => {
    expect(mocks.loading.mock.lastCall?.[1].line).toBe("Waiting for network");
  });
  become({ kind: "ready" });
  await waitFor(() => {
    expect(mocks.success).toHaveBeenCalledOnce();
  });
  expect(mocks.success.mock.lastCall?.[1].id).toBe(id);
});

it("says why a download stopped before any of it showed, and follows the next try", async () => {
  const { become } = await pressDownload();
  become({ kind: "stopped", needsMb: 300, reason: "space" });
  await waitFor(() => {
    expect(mocks.error).toHaveBeenCalledOnce();
  });
  mocks.download.mockReset();
  const [, options] = mocks.error.mock.calls[0] ?? [];
  act(() => {
    options.action.onClick({ preventDefault: vi.fn() });
  });
  await waitFor(() => {
    expect(mocks.download).toHaveBeenCalledWith({ model: "european" });
  });
  become({ kind: "downloading", receivedMb: 1 });
  await waitFor(() => {
    expect(mocks.loading).toHaveBeenCalled();
  });
  become(absent);
  await waitFor(() => {
    expect(mocks.dismiss).toHaveBeenCalled();
  });
});

it("leaves a download started elsewhere to where it was started", async () => {
  mocks.state = german(absent);
  const { queryClient } = renderWithProviders(<DictationDownloadToast />);
  await waitFor(() => {
    expect(queryClient.getQueryData(["state"])).toBeDefined();
  });
  await act(async () => {
    queryClient.setQueryData(
      ["state"],
      german({ kind: "downloading", receivedMb: 1 }),
    );
    // The query tells its readers on a later tick.
    await new Promise((resolve) => setTimeout(resolve));
  });
  act(() => {
    queryClient.setQueryData(["state"], german({ kind: "ready" }));
  });
  await waitFor(() => {
    expect(mocks.success).toHaveBeenCalled();
  });
  expect(mocks.loading).not.toHaveBeenCalled();
});

/** The offer of the account, over a box the person is typing in. */
async function renderAccountOffer() {
  mocks.state = german(absent);
  const close = vi.fn();
  // `as`: the popover reads the offers alone.
  const dictation = {
    accountOffer: { close, trouble: "slow" },
    download: { close: vi.fn(), isOpen: false },
  } as unknown as Dictation;
  const box = document.body.appendChild(document.createElement("textarea"));
  box.focus();
  const { queryClient } = renderWithProviders(
    <DictationPopover dictation={dictation}>
      <button type="button">Dictate</button>
    </DictationPopover>,
  );
  await screen.findByText("Dictation is slow on this computer");
  await waitFor(() => {
    expect(queryClient.getQueryData(["token"])).toBeDefined();
  });
  return { box, close };
}

it("leaves the keyboard in the box when the account's offer comes up, and stays while the box takes it again", async () => {
  const { box, close } = await renderAccountOffer();
  expect(document.activeElement).toBe(box);
  act(() => {
    box.blur();
    box.focus();
  });
  expect(close).not.toHaveBeenCalled();
  box.remove();
});

it("uses the account only once the person has signed in", async () => {
  mocks.hasToken = false;
  const { box, close } = await renderAccountOffer();
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  expect(close).toHaveBeenCalled();
  expect(mocks.openLogin).toHaveBeenCalledOnce();
  expect(mocks.setUsesAccount).not.toHaveBeenCalled();
  act(() => {
    mocks.openLogin.mock.calls[0]?.[1]();
  });
  await waitFor(() => {
    expect(mocks.setUsesAccount).toHaveBeenCalledWith({ on: true });
  });
  box.remove();
});

it("stores Not now as staying on this computer", async () => {
  const { box, close } = await renderAccountOffer();
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(close).toHaveBeenCalled();
  await waitFor(() => {
    expect(mocks.setUsesAccount).toHaveBeenCalledWith({ on: false });
  });
  box.remove();
});
