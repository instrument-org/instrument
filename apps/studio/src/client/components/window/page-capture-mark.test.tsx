import { renderWithProviders } from "@/tests/render";
import { type GuestCapture } from "@/shared/browser";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { PageCaptureMark } from "./page-capture-mark";

const TARGET = browserTargetOf(StoreId.newTabId());

const captures = vi.hoisted(() => ({ current: [] as unknown[] }));
const mutated = vi.hoisted(() => [] as string[]);
/** What macOS refuses the app, as a page's question finds it. */
const refusal = vi.hoisted(() => ({
  current: null as "camera" | "microphone" | null,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route) =>
        route.endsWith("askSystemForCapture") ? refusal.current : [],
      mutate: (route) => {
        mutated.push(route);
        return null;
      },
      query: () => captures.current,
    },
  ),
}));

const CAMERAS = [
  { deviceId: "built-in", groupId: "a", kind: "videoinput", label: "Built-in" },
  { deviceId: "desk", groupId: "b", kind: "videoinput", label: "Desk" },
];

const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
  const { video } = constraints;
  const deviceId =
    typeof video === "object" &&
    typeof video.deviceId === "object" &&
    "exact" in video.deviceId
      ? video.deviceId.exact
      : "built-in";
  const track = {
    getSettings: () => ({ deviceId }),
    kind: "video",
    stop: () => undefined,
  };
  return { getAudioTracks: () => [], getTracks: () => [track] };
});

beforeEach(() => {
  vi.stubGlobal("MediaStream", class {});
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { enumerateDevices: async () => CAMERAS, getUserMedia },
  });
});

function ask(devices: GuestCapture["devices"]): GuestCapture {
  return {
    ask: { audio: false, video: true },
    blocked: null,
    devices,
    origin: "https://call.example",
    pausable: true,
    paused: false,
    refused: null,
    settings: { audio: "ask", video: "ask" },
    sharing: null,
    site: "call.example",
    system: null,
    targetId: TARGET,
    using: { audio: false, video: false },
  };
}

async function preview(devices: GuestCapture["devices"]) {
  captures.current = [ask(devices)];
  renderWithProviders(<PageCaptureMark targetId={TARGET} />);
  await screen.findByText(/Use your camera on call.example/);
  await waitFor(() => {
    expect(getUserMedia).toHaveBeenCalled();
  });
  // Anything the first preview sets off has gone by then.
  await new Promise((resolve) => setTimeout(resolve, 50));
  return getUserMedia.mock.calls.map(([{ video }]) => video);
}

it("opens the camera once for a site with none of its own", async () => {
  expect(await preview({})).toEqual([true]);
});

it("opens the camera once when the site's is the one the system gave", async () => {
  expect(await preview({ video: "Built-in" })).toEqual([true]);
});

it("goes to the site's own camera", async () => {
  expect(await preview({ video: "Desk" })).toEqual([
    true,
    { deviceId: { exact: "desk" } },
  ]);
});

it("marks a page sharing a window, with Stop sharing", async () => {
  captures.current = [
    { ...ask({}), ask: null, sharing: "window" } satisfies GuestCapture,
  ];
  renderWithProviders(<PageCaptureMark targetId={TARGET} />);

  const mark = await screen.findByRole("button", { name: "Sharing a window" });
  mark.click();

  await screen.findByText("call.example is sharing a window.");
  expect(screen.getByRole("button", { name: "Stop sharing" })).toBeTruthy();
});

it.each([
  [
    "asking for the camera",
    { ask: { audio: false, video: true }, system: "camera" },
  ],
  [
    "asking for the microphone",
    { ask: { audio: true, video: false }, system: "microphone" },
  ],
  ["asking for nothing", { ask: null, system: "camera" }],
] as const)(
  "restarts the app where macOS refuses it, a page %s",
  async (_case, state) => {
    mutated.length = 0;
    refusal.current = state.system;
    captures.current = [{ ...ask({}), ...state } satisfies GuestCapture];
    renderWithProviders(<PageCaptureMark targetId={TARGET} />);
    if (state.ask === null) {
      (await screen.findByRole("button")).click();
    }

    (await screen.findByRole("button", { name: "Restart" })).click();
    await waitFor(() => {
      expect(mutated).toEqual(["notices.restart"]);
    });
  },
);
