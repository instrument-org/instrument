import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  renderHook,
  waitFor as waitForTesting,
} from "@testing-library/react";
import { ActiveTabProvider } from "@/client/hooks/use-active-tab";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type DictationHereEvent,
  type DictationPress,
  type DictationStreamEvent,
} from "@/shared/dictation";

import {
  canCancelDictation,
  type DictationPhase,
  sendDuringDictation,
  useDictation,
} from "./use-dictation";

const mocks = vi.hoisted(() => ({
  accountOffer: vi.fn(),
  access: "granted" as string,
  askAccess: vi.fn(),
  billingStatus: {} as Record<string, unknown>,
  feed: vi.fn(),
  finish: vi.fn(),
  listen: vi.fn(),
  recording: vi.fn(),
  runs: vi.fn(),
  isMacOS: true,
  hasToken: true,
  here: { feed: vi.fn(), finish: vi.fn(), listen: vi.fn(), open: vi.fn() },
  declineOffer: vi.fn(),
  offer: {} as Record<string, unknown>,
  open: vi.fn(),
  openLink: vi.fn(),
  MicrophoneError: class extends Error {
    kind = "no-microphone";
  },
  openLogin: vi.fn(),
  openPlans: vi.fn(),
  playCue: vi.fn(),
  press: {} as DictationPress,
  preferences: {} as Record<string, unknown>,
  toast: { dismiss: vi.fn(), error: vi.fn(), info: vi.fn() },
  transcribe: vi.fn(),
}));

vi.mock(import("@/client/rpc/client"), async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    auth: {
      live: {
        hasToken: {
          experimental_liveOptions: () => ({
            queryFn: () => Promise.resolve(mocks.hasToken),
            queryKey: ["hasToken"],
          }),
        },
      },
    },
    billing: {
      offer: {
        queryOptions: () => ({
          queryFn: () => Promise.resolve(mocks.offer),
          queryKey: ["offer"],
        }),
      },
      status: {
        queryOptions: () => ({
          queryFn: () => Promise.resolve(mocks.billingStatus),
          queryKey: ["status"],
        }),
      },
    },
    dictation: {
      access: {
        openSettings: { call: vi.fn() },
        reopen: { call: vi.fn() },
        request: { call: mocks.askAccess },
        status: { call: () => Promise.resolve(mocks.access) },
      },
      feed: { call: mocks.feed },
      finish: { call: mocks.finish },
      here: {
        accountOffer: { call: mocks.accountOffer },
        declineOffer: { call: mocks.declineOffer },
        feed: { call: mocks.here.feed },
        finish: { call: mocks.here.finish },
        listen: { call: mocks.here.listen },
        runs: { call: mocks.runs },
      },
      press: { call: () => Promise.resolve(mocks.press) },
      listen: { call: mocks.listen },
      recording: { call: mocks.recording },
      transcribe: { call: mocks.transcribe },
    },
    preferences: {
      live: {
        get: {
          experimental_liveOptions: () => ({
            queryFn: () =>
              new Promise((r) => setTimeout(() => r(mocks.preferences), 20)),
            queryKey: ["preferences"],
          }),
        },
      },
    },
  }),
}));
vi.mock(import("@/client/lib/utils"), async (original) => ({
  ...(await original()),
  isMacOS: () => mocks.isMacOS,
}));
vi.mock(import("@/client/lib/toast"), () => ({
  // `as`: only the calls the hook makes.
  toast: mocks.toast as never,
}));
vi.mock(import("@/client/lib/dictation-sounds"), () => ({
  playDictationCue: mocks.playCue,
}));
vi.mock(import("@/client/atoms/login-modal"), () => ({
  openLogin: mocks.openLogin,
}));
vi.mock(import("@/client/lib/billing-website"), () => ({
  openAccount: vi.fn(),
  openPlans: mocks.openPlans,
}));
vi.mock(import("@/client/hooks/use-open-external-link"), () => ({
  useOpenExternalLink: () => mocks.openLink,
}));
vi.mock(import("@/client/lib/dictation-capture"), () => ({
  MicCapture: { open: mocks.open } as never,
  SampleCapture: { open: mocks.here.open } as never,
  // `as`: the hook only checks `instanceof`.
  MicrophoneError: mocks.MicrophoneError as never,
}));

/**
 * Polls every millisecond: a hook's state changes touch no DOM, so the default
 * 50ms interval is the only thing that wakes a wait, and each one costs that.
 */
function waitFor(check: () => void) {
  return waitForTesting(check, { interval: 1 });
}

/** A toast call's options, which carry the action the test presses. */
function toastOptions(call: unknown[] | undefined) {
  // `as`: mock calls are untyped; these are the options the hook passes.
  return call?.[1] as {
    action: {
      label: string;
      onClick: (event?: { preventDefault: () => void }) => void;
    };
    cancel?: { label: string; onClick: () => void };
    description?: string;
  };
}

const UPGRADE = {
  action: "upgrade",
  label: "Upgrade",
  page: "/welcome",
  plan: "max",
};
const CHOOSE_PLAN = {
  action: "choose-plan",
  label: "Choose a plan",
  page: "/welcome",
};

/** A paid account with a bigger plan on offer and its usage window spent. */
const SPENT_PLAN = {
  billingStatus: {
    account: { next: UPGRADE, state: "limit-reached", tier: "paid" },
    canSubscribe: false,
    features: {
      dictation: {
        available: false,
        code: "usage-limit-exceeded",
        next: UPGRADE,
        outcome: "limit-reached",
      },
    },
    plan: "pro",
    subscription: { cancelAtPeriodEnd: false, plan: "pro", status: "active" },
    trial: { state: "ended" },
    windows: [{ key: "5h", percentUsed: 100 }],
  },
};

/** A free account billing refuses dictation for until it has a plan. */
const NEEDS_PLAN = {
  billingStatus: {
    account: { next: CHOOSE_PLAN, state: "plan-required", tier: "free" },
    canSubscribe: true,
    features: {
      dictation: {
        available: false,
        code: "subscription-required",
        next: CHOOSE_PLAN,
        outcome: "plan-required",
        reason: "no-plan",
      },
    },
    plan: "free",
    trial: { state: "ended" },
    windows: [],
  },
};

/** A recording whose length and stop are the test's to decide. */
function fakeCapture(lengthMs = 3000) {
  let ended: (() => void) | undefined;
  let chunk: ((chunk: Blob) => void) | undefined;
  return {
    cancel: vi.fn(),
    /** Writes a chunk of the take, as the recorder does every quarter second. */
    chunk: (data = "audio") => chunk?.(new Blob([data])),
    elapsedMs: () => lengthMs,
    end: () => ended?.(),
    onChunk: (listener: (chunk: Blob) => void) => {
      chunk = listener;
    },
    onEnded: (callback: () => void) => {
      ended = callback;
    },
    stop: vi.fn(() => Promise.resolve(new Blob(["take"]))),
  };
}

/** A live stream whose events the test sends, one at a time. */
function fakeStream() {
  const queue: DictationStreamEvent[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  async function* events() {
    while (!closed || queue.length > 0) {
      const event = queue.shift();
      if (event) {
        yield event;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
  mocks.listen.mockResolvedValue(events());
  return {
    close: () => {
      closed = true;
      wake?.();
    },
    send: (event: DictationStreamEvent) => {
      queue.push(event);
      wake?.();
    },
  };
}

/** The latest `setup`'s client, whose queries a press waits for. */
let queries: QueryClient | undefined;

function setup({
  finishOnUnmount = false,
  isActiveTab = true,
  phases,
}: {
  finishOnUnmount?: boolean;
  isActiveTab?: boolean;
  phases?: DictationPhase["kind"][];
} = {}) {
  const onText = vi.fn();
  const client = new QueryClient();
  queries = client;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ActiveTabProvider isActive={isActiveTab}>{children}</ActiveTabProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(
    () => {
      const dictation = useDictation({
        finishOnUnmount,
        onText,
        surface: "composer",
      });
      phases?.push(dictation.phase.kind);
      return dictation;
    },
    { wrapper },
  );
  return { ...hook, client, onText };
}

async function startRecording(result: {
  current: ReturnType<typeof useDictation>;
}) {
  // Lets the signed-in and preference queries settle before the press reads
  // them. The query client hands a result to React a timer after the fetch
  // ends, so the tick is taken once nothing is fetching, never before.
  await waitFor(() => {
    expect(queries?.isFetching()).toBe(0);
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  act(() => {
    result.current.start();
  });
  await waitFor(() => {
    expect(result.current.phase.kind).toBe("recording");
  });
}

beforeEach(() => {
  mocks.accountOffer.mockResolvedValue(undefined);
  mocks.isMacOS = true;
  mocks.runs.mockResolvedValue(true);
  mocks.access = "granted";
  mocks.billingStatus = {};
  mocks.offer = {};
  mocks.hasToken = true;
  mocks.press = { place: "account" };
  mocks.here.feed.mockResolvedValue(undefined);
  mocks.here.finish.mockResolvedValue(undefined);
  mocks.preferences = {};
  // No live stream unless a test opens one, so the take is uploaded at Stop.
  mocks.listen.mockImplementation(async function* () {
    yield { failure: { kind: "server" }, type: "unavailable" };
  });
  mocks.feed.mockResolvedValue(undefined);
  // Held open until the hook lets go, as the app's own call is.
  mocks.recording.mockImplementation(async function* (
    _input: unknown,
    { signal }: { signal: AbortSignal },
  ) {
    await new Promise((resolve) => {
      signal.addEventListener("abort", resolve, { once: true });
    });
    yield* [];
  });
  mocks.finish.mockResolvedValue(undefined);
  mocks.transcribe.mockResolvedValue({
    ok: true,
    text: "Hello there.",
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { enumerateDevices: () => Promise.resolve([]) },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("useDictation", () => {
  it("tells the app it is recording until the words land, so quitting can ask", async () => {
    let transcribed: (value: unknown) => void = () => undefined;
    mocks.transcribe.mockReturnValueOnce(
      new Promise((resolve) => {
        transcribed = resolve;
      }),
    );
    mocks.open.mockResolvedValue(fakeCapture());
    const { onText, result } = setup();
    await startRecording(result);
    const signal = (
      mocks.recording.mock.calls[0]?.[1] as { signal: AbortSignal } | undefined
    )?.signal;
    expect(signal?.aborted).toBe(false);

    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.transcribe).toHaveBeenCalled();
    });
    expect(result.current.phase.kind).toBe("transcribing");
    expect(signal?.aborted).toBe(false);

    await act(async () => {
      transcribed({ ok: true, text: "Hello there." });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(onText).toHaveBeenCalledWith("Hello there.");
    expect(signal?.aborted).toBe(true);
  });

  it("lets quitting go ahead as soon as Cancel throws the take away", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    const { result } = setup();
    await startRecording(result);
    const signal = (
      mocks.recording.mock.calls[0]?.[1] as { signal: AbortSignal } | undefined
    )?.signal;

    act(() => {
      result.current.cancel();
    });

    expect(signal?.aborted).toBe(true);
  });

  it("plays a sound as it starts listening and as it stops", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    const { result } = setup();
    await startRecording(result);
    act(() => {
      result.current.stop();
    });
    expect(mocks.playCue.mock.calls).toEqual([["start"], ["stop"]]);
  });

  it("plays no sounds when they are turned off", async () => {
    mocks.preferences = { dictationSounds: false };
    mocks.open.mockResolvedValue(fakeCapture());
    const { result } = setup();
    await startRecording(result);
    act(() => {
      result.current.stop();
    });
    expect(mocks.playCue).not.toHaveBeenCalled();
  });

  it("transcribes on Stop and hands over the words", async () => {
    const capture = fakeCapture();
    mocks.open.mockResolvedValue(capture);
    const { onText, result } = setup();
    await startRecording(result);

    act(() => {
      result.current.stop();
    });
    expect(result.current.phase).toEqual({ kind: "transcribing" });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
    expect(result.current.phase.kind).toBe("idle");
    expect(mocks.transcribe).toHaveBeenCalledTimes(1);
  });

  it("sends after the words land when Send stopped it, and only then", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    const order: string[] = [];
    const { onText, result } = setup();
    onText.mockImplementation(() => order.push("words"));
    await startRecording(result);

    act(() => {
      result.current.stop({ onLanded: () => order.push("send") });
    });
    expect(result.current.phase).toEqual({ kind: "transcribing", sends: true });
    await waitFor(() => {
      expect(order).toEqual(["words", "send"]);
    });
  });

  it("sends once when Send is pressed twice while the words are on their way", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    let transcribedAs: (value: { ok: true; text: string }) => void = () =>
      undefined;
    const transcribed = new Promise<{ ok: true; text: string }>((resolve) => {
      transcribedAs = resolve;
    });
    mocks.transcribe.mockReturnValue(transcribed);
    const order: string[] = [];
    const { onText, result } = setup();
    onText.mockImplementation(() => order.push("words"));
    await startRecording(result);

    act(() => {
      result.current.stop();
    });
    expect(result.current.phase).toEqual({ kind: "transcribing" });
    act(() => {
      result.current.stop({ onLanded: () => order.push("send") });
      result.current.stop({ onLanded: () => order.push("send") });
    });
    expect(result.current.phase).toEqual({ kind: "transcribing", sends: true });
    expect(order).toEqual([]);
    await act(async () => {
      transcribedAs({ ok: true, text: "Hello there." });
      await transcribed;
    });
    await waitFor(() => {
      expect(order).toEqual(["words", "send"]);
    });
    expect(mocks.transcribe).toHaveBeenCalledTimes(1);
  });

  it("does not send a later take for a Send pressed on one with no words", async () => {
    mocks.open.mockImplementation(() => Promise.resolve(fakeCapture()));
    let nothingAs: (value: { ok: true; text: string }) => void = () =>
      undefined;
    const nothing = new Promise<{ ok: true; text: string }>((resolve) => {
      nothingAs = resolve;
    });
    mocks.transcribe.mockReturnValueOnce(nothing);
    const onLanded = vi.fn();
    const { onText, result } = setup();
    await startRecording(result);
    act(() => {
      result.current.stop();
    });
    act(() => {
      result.current.stop({ onLanded });
    });
    await act(async () => {
      nothingAs({ ok: true, text: " " });
      await nothing;
    });
    await waitFor(() => {
      expect(result.current.phase.kind).toBe("idle");
    });

    await startRecording(result);
    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalled();
    });
    expect(onLanded).not.toHaveBeenCalled();
  });

  it("does not send when nothing was heard", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    mocks.transcribe.mockResolvedValue({
      ok: true,
      text: "  ",
    });
    const onLanded = vi.fn();
    const { onText, result } = setup();
    await startRecording(result);

    act(() => {
      result.current.stop({ onLanded });
    });
    await waitFor(() => {
      expect(mocks.toast.info).toHaveBeenCalled();
    });
    expect(onText).not.toHaveBeenCalled();
    expect(onLanded).not.toHaveBeenCalled();
  });

  it("transcribes once when Stop and Send land together", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    const { result } = setup();
    await startRecording(result);

    act(() => {
      result.current.stop();
      result.current.stop({ onLanded: vi.fn() });
    });
    await waitFor(() => {
      expect(result.current.phase.kind).toBe("idle");
    });
    expect(mocks.transcribe).toHaveBeenCalledTimes(1);
  });

  it("throws the take away on Cancel", async () => {
    const capture = fakeCapture();
    mocks.open.mockResolvedValue(capture);
    const { onText, result } = setup();
    await startRecording(result);

    act(() => {
      result.current.cancel();
    });
    expect(result.current.phase.kind).toBe("idle");
    expect(capture.cancel).toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
    expect(onText).not.toHaveBeenCalled();
  });

  it("lets the mic go when Cancel comes while it is still opening", async () => {
    const capture = fakeCapture();
    let opened: (value: typeof capture) => void = () => undefined;
    mocks.open.mockReturnValue(
      new Promise((resolve) => {
        opened = resolve;
      }),
    );
    const { result } = setup();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => {
      result.current.start();
    });
    await waitFor(() => {
      expect(mocks.open).toHaveBeenCalled();
    });

    act(() => {
      result.current.cancel();
    });
    await act(async () => {
      opened(capture);
      await Promise.resolve();
    });
    expect(capture.cancel).toHaveBeenCalled();
    expect(result.current.phase.kind).toBe("idle");
  });

  it.each([undefined, { deviceId: "desk", label: "Desk mic" }])(
    "opens %o without listing the microphones",
    async (dictationMicrophone) => {
      mocks.preferences = { dictationMicrophone };
      const enumerateDevices = vi.fn(() => Promise.resolve([]));
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { enumerateDevices },
      });
      mocks.open.mockResolvedValue(fakeCapture());
      const { result } = setup();
      await startRecording(result);
      expect(mocks.open.mock.calls).toEqual([[dictationMicrophone?.deviceId]]);
      expect(enumerateDevices).not.toHaveBeenCalled();
    },
  );

  it.each([
    { listed: "Desk mic", opens: "new-id", says: 0 },
    { listed: "Another mic", opens: undefined, says: 1 },
  ])(
    "looks for a microphone whose id is gone by its name, with $listed plugged in",
    async ({ listed, opens, says }) => {
      mocks.preferences = {
        dictationMicrophone: { deviceId: "gone", label: "Desk mic" },
      };
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          enumerateDevices: () =>
            Promise.resolve([
              { deviceId: "speaker", kind: "audiooutput", label: "Desk mic" },
              { deviceId: "new-id", kind: "audioinput", label: listed },
            ]),
        },
      });
      mocks.open
        .mockRejectedValueOnce(new mocks.MicrophoneError())
        .mockResolvedValue(fakeCapture());
      const { result } = setup();
      await startRecording(result);
      expect(mocks.open.mock.calls).toEqual([["gone"], [opens]]);
      expect(mocks.toast.info).toHaveBeenCalledTimes(says);
    },
  );

  it("opens no other microphone for a start canceled while they were listed", async () => {
    mocks.preferences = {
      dictationMicrophone: { deviceId: "gone", label: "Desk mic" },
    };
    mocks.open.mockRejectedValue(new mocks.MicrophoneError());
    let listed: ((value: MediaDeviceInfo[]) => void) | undefined;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: () =>
          new Promise((resolve) => {
            listed = resolve;
          }),
      },
    });
    const { result } = setup();
    await waitFor(() => {
      expect(queries?.isFetching()).toBe(0);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => {
      result.current.start();
    });
    await waitFor(() => {
      expect(listed).toBeDefined();
    });

    act(() => {
      result.current.cancel();
    });
    await act(async () => {
      listed?.([]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.open.mock.calls).toEqual([["gone"]]);
    expect(mocks.toast.info).not.toHaveBeenCalled();
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(result.current.phase.kind).toBe("idle");
  });

  it.each([
    ["denied", "microphone in System Settings"],
    ["reopen", "Reopen Instrument to use the microphone."],
  ])(
    "says a %s microphone at once, without starting",
    async (access, words) => {
      mocks.access = access;
      const phases: DictationPhase["kind"][] = [];
      const { result } = setup({ phases });
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      act(() => {
        result.current.start();
      });
      await waitFor(() => {
        expect(mocks.toast.error).toHaveBeenCalledWith(
          "Couldn’t use the microphone",
          expect.objectContaining({
            description: expect.stringContaining(words),
          }),
        );
      });
      // Reopen stays until it is answered; the refusal goes on its timer.
      expect(mocks.toast.error).toHaveBeenLastCalledWith(
        expect.any(String),
        access === "reopen"
          ? expect.objectContaining({ duration: Number.POSITIVE_INFINITY })
          : expect.not.objectContaining({ duration: expect.anything() }),
      );
      expect(new Set(phases)).toEqual(new Set(["idle"]));
      expect(mocks.open).not.toHaveBeenCalled();
      expect(mocks.listen).not.toHaveBeenCalled();
    },
  );

  it("says it waits on the system's prompt until it is answered", async () => {
    mocks.access = "not-determined";
    let answer: (value: string) => void = () => undefined;
    mocks.askAccess.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    mocks.open.mockResolvedValue(fakeCapture());
    const { result } = setup();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => {
      result.current.start();
    });
    await waitFor(() => {
      expect(result.current.phase).toEqual({ asking: true, kind: "starting" });
    });
    expect(mocks.listen).not.toHaveBeenCalled();

    await act(async () => {
      answer("granted");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.phase.kind).toBe("recording");
    });
  });

  it("drops a take under a second without sending it", async () => {
    mocks.open.mockResolvedValue(fakeCapture(400));
    const { result } = setup();
    await startRecording(result);

    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.toast.info).toHaveBeenCalledWith(
        "Didn’t quite catch that",
        expect.anything(),
      );
    });
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("keeps a take whose upload failed, and Try Again sends it", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    mocks.transcribe.mockResolvedValueOnce({
      failure: { kind: "connection" },
      ok: false,
    });
    const { onText, result } = setup();
    await startRecording(result);

    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalled();
    });
    act(() => {
      toastOptions(mocks.toast.error.mock.calls[0]).action.onClick();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
    const audio = (call: unknown[]) => (call[0] as { audio: Blob }).audio;
    expect(audio(mocks.transcribe.mock.calls[1] ?? [])).toBe(
      audio(mocks.transcribe.mock.calls[0] ?? []),
    );
  });

  it("lands without sending after Try Again when Send ended the take", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    mocks.transcribe.mockResolvedValueOnce({
      failure: { kind: "connection" },
      ok: false,
    });
    const sent = vi.fn();
    const { onText, result } = setup();
    await startRecording(result);

    act(() => {
      result.current.stop({ onLanded: sent });
    });
    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalled();
    });
    act(() => {
      toastOptions(mocks.toast.error.mock.calls[0]).action.onClick();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
    expect(sent).not.toHaveBeenCalled();
  });

  it("keeps a take billing refused, offers its upgrade, and Try Again sends it", async () => {
    Object.assign(mocks, SPENT_PLAN);
    mocks.open.mockResolvedValue(fakeCapture());
    mocks.transcribe.mockResolvedValueOnce({
      failure: {
        kind: "billing-refused",
        refusal: {
          code: "usage-limit-exceeded",
          next: UPGRADE,
          outcome: "limit-reached",
        },
      },
      ok: false,
    });
    const { onText, result } = setup();
    await startRecording(result);

    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.toast.info).toHaveBeenCalled();
    });
    const [title] = mocks.toast.info.mock.calls[0] ?? [];
    const options = toastOptions(mocks.toast.info.mock.calls[0]);
    expect(title).toBe("You’ve reached your plan’s limit for now.");
    expect(options.description).toBe(
      "It resets soon. Your recording is safe, so you can send it later.",
    );
    expect(options.action.label).toBe("Upgrade");
    expect(options.cancel?.label).toBe("Try again");

    // Upgrading leaves the toast up, so the take can still be sent.
    const preventDefault = vi.fn();
    act(() => {
      options.action.onClick({ preventDefault });
    });
    expect(mocks.openPlans).toHaveBeenCalledWith("max", { isTrial: false });
    expect(preventDefault).toHaveBeenCalled();

    act(() => {
      options.cancel?.onClick();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
  });

  it("offers a plan for a take billing refused for having none", async () => {
    Object.assign(mocks, NEEDS_PLAN);
    mocks.open.mockResolvedValue(fakeCapture());
    mocks.transcribe.mockResolvedValueOnce({
      failure: {
        kind: "billing-refused",
        refusal: {
          code: "subscription-required",
          next: CHOOSE_PLAN,
          outcome: "plan-required",
          reason: "no-plan",
        },
      },
      ok: false,
    });
    const { result } = setup();
    await startRecording(result);

    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.toast.info).toHaveBeenCalled();
    });
    const options = toastOptions(mocks.toast.info.mock.calls[0]);
    expect(mocks.toast.info.mock.calls[0]?.[0]).toBe(
      "Choose a plan to use dictation.",
    );
    expect(options.action.label).toBe("Choose a plan");
    act(() => {
      options.action.onClick({ preventDefault: vi.fn() });
    });
    expect(mocks.openPlans).toHaveBeenCalledWith(undefined, {
      isTrial: false,
    });
  });

  it("asks a signed-out person to sign in instead of recording", async () => {
    mocks.hasToken = false;
    const { client, result } = setup();
    // The press reads whether someone is signed in, so that has to be known.
    await waitFor(() => {
      expect(client.getQueryData(["hasToken"])).toBe(false);
    });
    act(() => {
      result.current.start();
    });
    await waitFor(() => {
      expect(mocks.openLogin).toHaveBeenCalledWith({
        instrumentOnly: true,
        reason: "dictation",
      });
    });
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it("says why and opens no microphone when billing already refuses dictation", async () => {
    Object.assign(mocks, NEEDS_PLAN);
    const { client, result } = setup();
    await waitFor(() => {
      expect(client.getQueryData(["hasToken"])).toBe(true);
    });
    // The window has read billing's status, as the composer does on mount.
    await client.fetchQuery({
      queryFn: () => Promise.resolve(mocks.billingStatus),
      queryKey: ["status"],
    });
    act(() => {
      result.current.start();
    });
    await waitFor(() => {
      expect(mocks.toast.info.mock.calls.at(-1)?.[0]).toBe(
        "Choose a plan to use dictation.",
      );
    });
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.listen).not.toHaveBeenCalled();
    expect(result.current.phase.kind).toBe("idle");
  });

  it("finishes a take on unmount when its words have somewhere to go", async () => {
    mocks.open.mockResolvedValue(fakeCapture());
    const { onText, result, unmount } = setup({ finishOnUnmount: true });
    await startRecording(result);

    unmount();
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
  });

  it("throws the take away on unmount otherwise", async () => {
    const capture = fakeCapture();
    mocks.open.mockResolvedValue(capture);
    const { result, unmount } = setup();
    await startRecording(result);

    unmount();
    expect(capture.cancel).toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("keeps what it heard when the mic goes away mid-take", async () => {
    const capture = fakeCapture();
    mocks.open.mockResolvedValue(capture);
    const { onText, result } = setup();
    await startRecording(result);

    act(() => {
      capture.end();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
  });

  it("gives each box its own toast, so one never clears another's", async () => {
    mocks.open.mockResolvedValue(fakeCapture(400));
    const first = setup();
    const second = setup();
    for (const { result } of [first, second]) {
      await startRecording(result);
      act(() => {
        result.current.stop();
      });
    }
    await waitFor(() => {
      expect(mocks.toast.info).toHaveBeenCalledTimes(2);
    });
    const ids = mocks.toast.info.mock.calls.map(
      ([, options]) => (options as { id: string }).id,
    );
    expect(new Set(ids).size).toBe(2);
  });

  it("ends a take in one box when another box starts one, and lands its words", async () => {
    mocks.open.mockImplementation(() => Promise.resolve(fakeCapture()));
    const first = setup();
    const second = setup();
    await startRecording(first.result);
    await startRecording(second.result);

    expect(first.result.current.phase.kind).not.toBe("recording");
    await waitFor(() => {
      expect(first.onText).toHaveBeenCalledWith("Hello there.");
    });
    expect(second.result.current.phase.kind).toBe("recording");
  });
});

describe("useDictation with a live stream", () => {
  /** Starts a take whose stream opens and has heard `words` settle. */
  async function startLive(words = ["Book a table", "for four."]) {
    const capture = fakeCapture();
    mocks.open.mockResolvedValue(capture);
    const stream = fakeStream();
    const hook = setup();
    await startRecording(hook.result);
    act(() => {
      capture.chunk("header");
      stream.send({ id: "s1", type: "open" });
    });
    await waitFor(() => {
      expect(hook.result.current.live?.status).toBe("live");
    });
    for (const text of words) {
      act(() => {
        stream.send({ final: false, text: text.slice(0, 4), type: "text" });
        stream.send({ final: true, text, type: "text" });
      });
    }
    await waitFor(() => {
      expect(hook.result.current.live?.settled).toBe(words.join(" "));
    });
    return { ...hook, capture, stream };
  }

  it("shows the words as they settle, and lands them at Stop without an upload", async () => {
    const { capture, onText, result, stream } = await startLive();
    act(() => {
      stream.send({ final: false, text: "at seven", type: "text" });
    });
    await waitFor(() => {
      expect(result.current.live).toEqual({
        interim: "at seven",
        settled: "Book a table for four.",
        status: "live",
      });
    });
    // What was recorded before the stream opened reaches it first.
    act(() => {
      capture.chunk("more");
    });
    await waitFor(() => {
      expect(mocks.feed).toHaveBeenCalledTimes(2);
    });

    act(() => {
      result.current.stop();
    });
    expect(result.current.phase).toEqual({
      kind: "transcribing",
      live: true,
    });
    await waitFor(() => {
      expect(mocks.finish).toHaveBeenCalledWith({ id: "s1" });
    });
    act(() => {
      stream.send({ final: true, text: "At seven.", type: "text" });
      stream.send({ complete: true, reason: "stopped", type: "end" });
      stream.close();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Book a table for four. At seven.");
    });
    expect(mocks.transcribe).not.toHaveBeenCalled();
    expect(result.current.phase.kind).toBe("idle");
    expect(result.current.live).toBeUndefined();
  });

  // The stream's `complete` says it heard the take's length, not that its
  // last words settled: words still showing as heard at Stop must land.
  it("uploads the whole take when it ends on words that never settled", async () => {
    const { onText, result, stream } = await startLive();
    act(() => {
      stream.send({ final: false, text: "into a pattern", type: "text" });
    });
    await waitFor(() => {
      expect(result.current.live?.interim).toBe("into a pattern");
    });

    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.finish).toHaveBeenCalled();
    });
    act(() => {
      stream.send({ complete: true, reason: "stopped", type: "end" });
      stream.close();
    });

    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
    expect(mocks.transcribe).toHaveBeenCalledTimes(1);
  });

  it("uploads the whole take when the stream missed some of it", async () => {
    const { onText, result, stream } = await startLive();

    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.finish).toHaveBeenCalled();
    });
    act(() => {
      stream.send({ complete: false, reason: "stopped", type: "end" });
      stream.close();
    });

    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
    expect(mocks.transcribe).toHaveBeenCalledTimes(1);
  });

  it("keeps recording when the stream goes away, and uploads at Stop", async () => {
    const { onText, result, stream } = await startLive();

    act(() => {
      stream.send({ type: "lost" });
      stream.close();
    });
    await waitFor(() => {
      expect(result.current.live?.status).toBe("lost");
    });
    expect(result.current.phase.kind).toBe("recording");

    act(() => {
      result.current.stop();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
    expect(mocks.finish).not.toHaveBeenCalled();
  });

  it("lands what was heard when billing ends the take, and says why from billing's status", async () => {
    Object.assign(mocks, NEEDS_PLAN);
    const { onText, result, stream } = await startLive(["Book a table."]);

    // Words still being heard at the limit land as heard, since an upload
    // would be refused too.
    act(() => {
      stream.send({ final: false, text: "for four", type: "text" });
      stream.send({ complete: true, reason: "limit", type: "end" });
      stream.close();
    });

    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Book a table. for four");
    });
    expect(result.current.phase.kind).toBe("idle");
    expect(mocks.transcribe).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(mocks.toast.info.mock.calls.at(-1)?.[0]).toBe(
        "Choose a plan to use dictation.",
      );
    });
    const options = toastOptions(mocks.toast.info.mock.calls.at(-1));
    expect(options.action.label).toBe("Choose a plan");
    expect(options.cancel).toBeUndefined();
  });

  it("throws the take away when billing refuses the stream, and says why", async () => {
    Object.assign(mocks, NEEDS_PLAN);
    const capture = fakeCapture();
    mocks.open.mockResolvedValue(capture);
    const stream = fakeStream();
    const { result } = setup();
    await startRecording(result);

    act(() => {
      stream.send({
        failure: {
          kind: "billing-refused",
          refusal: {
            code: "subscription-required",
            next: CHOOSE_PLAN,
            outcome: "plan-required",
            reason: "no-plan",
          },
        },
        type: "unavailable",
      });
      stream.close();
    });

    await waitFor(() => {
      expect(result.current.phase.kind).toBe("idle");
    });
    expect(capture.cancel).toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(mocks.toast.info.mock.calls.at(-1)?.[0]).toBe(
        "Choose a plan to use dictation.",
      );
    });
  });
});

describe("sendDuringDictation", () => {
  it.each<[DictationPhase, ReturnType<typeof sendDuringDictation>]>([
    [{ kind: "idle" }, "send"],
    [{ kind: "recording" }, "land-then-send"],
    [{ kind: "starting" }, "wait"],
    [{ kind: "transcribing" }, "land-then-send"],
  ])("Enter or Send while %j does %s", (phase, action) => {
    expect(sendDuringDictation(phase)).toBe(action);
  });
});

/**
 * Dictation on this computer: a microphone whose samples the test says, and
 * an engine that answers each take's Stop with the next of `answers`.
 */
function hereMocks(answers: DictationHereEvent[]) {
  let say: (samples: Float32Array) => void = () => undefined;
  mocks.press = { language: "fr", place: "here" };
  mocks.here.open.mockImplementation(
    (_device: string | undefined, onSamples: typeof say) => {
      say = onSamples;
      const { onChunk: _, ...capture } = fakeCapture();
      return Promise.resolve(capture);
    },
  );
  let takes = 0;
  const stops = new Map<string, () => void>();
  mocks.here.finish.mockImplementation(({ id }: { id: string }) => {
    stops.get(id)?.();
    return Promise.resolve();
  });
  mocks.here.listen.mockImplementation(async () => {
    const id = `take-${(takes += 1)}`;
    const stopped = new Promise<void>((resolve) => {
      stops.set(id, resolve);
    });
    return (async function* (): AsyncGenerator<DictationHereEvent> {
      yield { id, type: "open" };
      // The engine's first, before anything was said.
      yield { interim: "", settled: "", type: "words" };
      await stopped;
      yield answers.shift() ?? { type: "failed" };
    })();
  });
  return { say: (samples: Float32Array) => say(samples) };
}

describe("dictation on this computer", () => {
  /** What the engine was given for `id`, in order. */
  const heardBy = async (id: string) =>
    Promise.all(
      mocks.here.feed.mock.calls
        .map(([input]) => input as { id: string; samples: Blob })
        .filter((input) => input.id === id)
        .map(async ({ samples }) => [
          ...new Float32Array(await samples.arrayBuffer()),
        ]),
    );

  it("lands the words signed out, without the account or an upload", async () => {
    mocks.hasToken = false;
    const { say } = hereMocks([{ text: "Hello there.", type: "text" }]);
    const { onText, result } = setup();
    await startRecording(result);
    act(() => {
      say(new Float32Array([1, 2]));
      say(new Float32Array([3]));
      result.current.stop();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
    expect(await heardBy("take-1")).toEqual([[1, 2], [3]]);
    expect(mocks.openLogin).not.toHaveBeenCalled();
    expect(mocks.listen).not.toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("can be canceled while it is read after Stop, landing nothing", async () => {
    const { say } = hereMocks([]);
    let answer: () => void = () => undefined;
    mocks.here.finish.mockImplementation(
      () => new Promise<void>((resolve) => (answer = resolve)),
    );
    const { onText, result } = setup();
    await startRecording(result);
    act(() => {
      say(new Float32Array([1]));
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.here.finish).toHaveBeenCalled();
    });
    expect(canCancelDictation(result.current.phase)).toBe(true);
    act(() => {
      result.current.cancel();
    });
    expect(result.current.phase.kind).toBe("idle");
    expect(mocks.here.listen.mock.calls[0]?.[1].signal.aborted).toBe(true);
    answer();
    await act(settled);
    expect(onText).not.toHaveBeenCalled();
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("can be canceled right after Stop, while the last of it is recorded", async () => {
    const { say } = hereMocks([{ text: "Hello there.", type: "text" }]);
    const { onText, result } = setup();
    await startRecording(result);
    act(() => {
      say(new Float32Array([1]));
      result.current.stop();
      result.current.cancel();
    });
    expect(result.current.phase.kind).toBe("idle");
    expect(mocks.here.listen.mock.calls[0]?.[1].signal.aborted).toBe(true);
    await act(settled);
    expect(result.current.phase.kind).toBe("idle");
    expect(onText).not.toHaveBeenCalled();
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("sends the words once they land when Send is pressed while they are read", async () => {
    const { say } = hereMocks([{ text: "Hello there.", type: "text" }]);
    const order: string[] = [];
    const { onText, result } = setup();
    onText.mockImplementation(() => order.push("words"));
    await startRecording(result);
    act(() => {
      say(new Float32Array([1]));
      result.current.stop();
    });
    expect(result.current.phase).toEqual({ here: true, kind: "transcribing" });
    act(() => {
      result.current.stop({ onLanded: () => order.push("send") });
    });
    expect(result.current.phase).toEqual({
      here: true,
      kind: "transcribing",
      sends: true,
    });
    await waitFor(() => {
      expect(order).toEqual(["words", "send"]);
    });
  });

  it("keeps a recording that failed and reads it again here, never by uploading it", async () => {
    const { say } = hereMocks([
      { type: "failed" },
      { text: "Second time lucky.", type: "text" },
    ]);
    const { onText, result } = setup();
    await startRecording(result);
    act(() => {
      say(new Float32Array([1, 2]));
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalled();
    });
    act(() => {
      toastOptions(mocks.toast.error.mock.calls[0]).action.onClick();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Second time lucky.");
    });
    expect(await heardBy("take-2")).toEqual([[1, 2]]);
    expect(mocks.here.listen.mock.calls.map(([input]) => input)).toEqual([
      { language: "fr" },
      { language: "fr" },
    ]);
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("offers the account once the words have landed, until the next press", async () => {
    mocks.accountOffer.mockResolvedValue("slow");
    const { say } = hereMocks([{ text: "Hello there.", type: "text" }]);
    const { onText, result } = setup();
    await startRecording(result);
    expect(mocks.accountOffer).not.toHaveBeenCalled();
    act(() => {
      say(new Float32Array([1]));
      result.current.stop();
    });
    await waitFor(() => {
      expect(result.current.accountOffer.trouble).toBe("slow");
    });
    expect(onText).toHaveBeenCalledWith("Hello there.");
    act(() => {
      result.current.start();
    });
    expect(result.current.accountOffer.trouble).toBeUndefined();
  });

  it("does not offer the account over the tab in front of it", async () => {
    mocks.accountOffer.mockResolvedValue("slow");
    const { say } = hereMocks([{ text: "Hello there.", type: "text" }]);
    const { onText, result } = setup({ isActiveTab: false });
    await startRecording(result);
    act(() => {
      say(new Float32Array([1]));
      result.current.stop();
    });
    await waitFor(() => {
      expect(mocks.accountOffer).toHaveBeenCalled();
    });
    await act(settled);
    expect(onText).toHaveBeenCalledWith("Hello there.");
    expect(result.current.accountOffer.trouble).toBeUndefined();
  });

  it("does not offer an account whose plan has no dictation left", async () => {
    mocks.billingStatus = SPENT_PLAN.billingStatus;
    const { say } = hereMocks([{ text: "Hello there.", type: "text" }]);
    const { client, onText, result } = setup();
    client.setQueryData(["status"], SPENT_PLAN.billingStatus);
    await startRecording(result);
    act(() => {
      say(new Float32Array([1]));
      result.current.stop();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalled();
    });
    await act(settled);
    expect(mocks.accountOffer).not.toHaveBeenCalled();
  });

  it("reads a recording here while the account that was picked is out of dictation", async () => {
    const { say } = hereMocks([{ text: "Hello there.", type: "text" }]);
    mocks.press = { canReadHere: true, language: "en", place: "account" };
    const { client, onText, result } = setup();
    client.setQueryData(["status"], SPENT_PLAN.billingStatus);
    await startRecording(result);
    act(() => {
      say(new Float32Array([1]));
      result.current.stop();
    });
    await waitFor(() => {
      expect(onText).toHaveBeenCalledWith("Hello there.");
    });
    expect(mocks.listen).not.toHaveBeenCalled();
  });

  it("offers the download on every press signed out", async () => {
    mocks.hasToken = false;
    mocks.press = { offer: { isDue: true }, place: "account" };
    const { result } = setup();
    await waitFor(() => {
      expect(queries?.isFetching()).toBe(0);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => {
      result.current.start();
    });
    await waitFor(() => {
      expect(result.current.download.isOpen).toBe(true);
    });
    expect(mocks.openLogin).not.toHaveBeenCalled();
    expect(result.current.phase.kind).toBe("idle");
  });

  it("offers it once signed in, and Not now records online", async () => {
    mocks.press = { offer: { isDue: true }, place: "account" };
    mocks.open.mockResolvedValue(fakeCapture());
    const { result } = setup();
    act(() => {
      result.current.start();
    });
    await waitFor(() => {
      expect(result.current.download.isOpen).toBe(true);
    });
    expect(mocks.open).not.toHaveBeenCalled();
    act(() => {
      result.current.download.notNow();
    });
    await waitFor(() => {
      expect(result.current.phase.kind).toBe("recording");
    });
    expect(mocks.declineOffer).toHaveBeenCalledOnce();
    expect(result.current.download.isOpen).toBe(false);
  });
});

describe("the start tone of a take on this computer", () => {
  const SILENCE = new Float32Array(4);
  const SOUND = new Float32Array([0, 0, 0.0001, 0]);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  /** Presses the microphone and lets it open, with no time passing after. */
  async function record() {
    const { result } = setup();
    await pass(50);
    act(() => {
      result.current.start();
    });
    await pass(0);
    expect(result.current.phase.kind).toBe("recording");
    return result;
  }

  it("waits for the first sample that isn't zero, and plays once", async () => {
    const { say } = hereMocks([]);
    await record();
    say(SILENCE);
    await pass(400);
    expect(mocks.playCue).not.toHaveBeenCalled();
    say(SOUND);
    expect(mocks.playCue.mock.calls).toEqual([["start"]]);
    say(SOUND);
    await pass(800);
    expect(mocks.playCue).toHaveBeenCalledOnce();
  });

  it("plays after 800 ms of silence, and not again at the first sound", async () => {
    const { say } = hereMocks([]);
    await record();
    say(SILENCE);
    await pass(799);
    expect(mocks.playCue).not.toHaveBeenCalled();
    await pass(1);
    expect(mocks.playCue.mock.calls).toEqual([["start"]]);
    say(SOUND);
    expect(mocks.playCue).toHaveBeenCalledOnce();
  });

  it("plays at once when sound came while the microphone opened", async () => {
    hereMocks([]);
    const open = mocks.here.open.getMockImplementation();
    mocks.here.open.mockImplementation(
      (device: unknown, onSamples: (samples: Float32Array) => void) => {
        onSamples(SOUND);
        return open?.(device, onSamples);
      },
    );
    await record();
    expect(mocks.playCue.mock.calls).toEqual([["start"]]);
  });

  it.each(["stop", "cancel"] as const)(
    "never plays after a %s while it waits",
    async (end) => {
      const { say } = hereMocks([]);
      const result = await record();
      await pass(400);
      act(() => {
        result.current[end]();
      });
      mocks.playCue.mockClear();
      // What the microphone hands on after Stop is still part of the take.
      say(SOUND);
      await pass(800);
      expect(mocks.playCue).not.toHaveBeenCalled();
    },
  );

  it("leaves the next take its own wait", async () => {
    hereMocks([]);
    const result = await record();
    await pass(400);
    act(() => {
      result.current.cancel();
    });
    act(() => {
      result.current.start();
    });
    await pass(0);
    expect(result.current.phase.kind).toBe("recording");
    await pass(799);
    expect(mocks.playCue).not.toHaveBeenCalled();
    await pass(1);
    expect(mocks.playCue.mock.calls).toEqual([["start"]]);
  });
});

it("records at once for someone signed in when the offer isn't due", async () => {
  mocks.press = { offer: { isDue: false }, place: "account" };
  mocks.open.mockResolvedValue(fakeCapture());
  const { result } = setup();
  await startRecording(result);
  expect(result.current.download.isOpen).toBe(false);
});

/** Lets what is under way without a wait of its own finish. */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("a press before it is known whether the engine runs here", () => {
  /** A check of the engine that answers when the test says. */
  function pendingCheck() {
    let answer: (runs: boolean) => void = () => undefined;
    mocks.runs.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    return (runs: boolean) => {
      answer(runs);
    };
  }

  /** Presses a microphone that has the download to offer. */
  async function press({
    isMacOS,
    signedIn = false,
  }: {
    isMacOS: boolean;
    signedIn?: boolean;
  }) {
    mocks.isMacOS = isMacOS;
    mocks.hasToken = signedIn;
    mocks.press = { offer: { isDue: true }, place: "account" };
    const hook = setup();
    await waitFor(() => {
      expect(queries?.isFetching()).toBe(0);
    });
    await act(settled);
    act(() => {
      hook.result.current.start();
    });
    return hook.result;
  }

  it("offers the download on a Mac without waiting for the answer", async () => {
    pendingCheck();
    const result = await press({ isMacOS: true });
    await waitFor(() => {
      expect(result.current.download.isOpen).toBe(true);
    });
    expect(result.current.phase.kind).toBe("idle");
  });

  it("takes the offer back when the answer is no, and asks to sign in", async () => {
    const answer = pendingCheck();
    const result = await press({ isMacOS: true });
    await waitFor(() => {
      expect(result.current.download.isOpen).toBe(true);
    });
    mocks.runs.mockResolvedValue(false);
    act(() => {
      answer(false);
    });
    await waitFor(() => {
      expect(mocks.openLogin).toHaveBeenCalledTimes(1);
    });
    expect(result.current.download.isOpen).toBe(false);
    expect(result.current.phase.kind).toBe("idle");
  });

  it.each<
    [string, (download: ReturnType<typeof useDictation>["download"]) => void]
  >([
    [
      "closed",
      (download) => {
        download.close();
      },
    ],
    [
      "answered with Download",
      (download) => {
        download.onDownload();
      },
    ],
  ])("only closes an offer %s before the answer is no", async (_, act_) => {
    const answer = pendingCheck();
    const result = await press({ isMacOS: true });
    await waitFor(() => {
      expect(result.current.download.isOpen).toBe(true);
    });
    act(() => {
      act_(result.current.download);
    });
    mocks.runs.mockResolvedValue(false);
    await act(async () => {
      answer(false);
      await settled();
    });
    expect(result.current.download.isOpen).toBe(false);
    expect(mocks.openLogin).not.toHaveBeenCalled();
  });

  it("never opens the microphone by itself when the answer is no", async () => {
    const answer = pendingCheck();
    const result = await press({ isMacOS: true, signedIn: true });
    await waitFor(() => {
      expect(result.current.download.isOpen).toBe(true);
    });
    mocks.runs.mockResolvedValue(false);
    await act(async () => {
      answer(false);
      await settled();
    });
    expect(result.current.download.isOpen).toBe(false);
    expect(result.current.phase.kind).toBe("idle");
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it("shows the microphone starting elsewhere until the answer", async () => {
    const answer = pendingCheck();
    const result = await press({ isMacOS: false });
    await waitFor(() => {
      expect(result.current.phase.kind).toBe("starting");
    });
    expect(result.current.download.isOpen).toBe(false);
    act(() => {
      result.current.start();
      answer(true);
    });
    await waitFor(() => {
      expect(result.current.download.isOpen).toBe(true);
    });
    expect(result.current.phase.kind).toBe("idle");
    // The second press started nothing of its own.
    expect(mocks.runs).toHaveBeenCalledTimes(1);
  });

  it("offers the download elsewhere after a while without an answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      pendingCheck();
      const result = await press({ isMacOS: false });
      await waitFor(() => {
        expect(result.current.phase.kind).toBe("starting");
      });
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(result.current.download.isOpen).toBe(true);
      expect(result.current.phase.kind).toBe("idle");
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes on without the offer elsewhere when the answer is no", async () => {
    const answer = pendingCheck();
    const result = await press({ isMacOS: false });
    await waitFor(() => {
      expect(result.current.phase.kind).toBe("starting");
    });
    act(() => {
      answer(false);
    });
    await waitFor(() => {
      expect(mocks.openLogin).toHaveBeenCalledTimes(1);
    });
    expect(result.current.download.isOpen).toBe(false);
    expect(result.current.phase.kind).toBe("idle");
  });

  it("offers nothing once canceled during the wait", async () => {
    const answer = pendingCheck();
    const result = await press({ isMacOS: false });
    await waitFor(() => {
      expect(result.current.phase.kind).toBe("starting");
    });
    act(() => {
      result.current.cancel();
    });
    expect(result.current.phase.kind).toBe("idle");
    await act(async () => {
      answer(true);
      await settled();
    });
    expect(result.current.download.isOpen).toBe(false);
  });
});
