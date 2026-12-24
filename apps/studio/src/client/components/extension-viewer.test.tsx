import { useViewersFor } from "@/client/hooks/use-viewers";
import { BUILT_IN_VIEW, type ViewerInfo } from "@/shared/viewers";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { ExtensionViewerFrame } from "./extension-viewer";

const PIXQUARE: ViewerInfo = {
  edits: true,
  extensions: ["px"],
  folder: "Skills/pixquare/viewer",
  id: "pixquare",
  name: "Pixquare",
  version: 1,
};

vi.mock("@/client/atoms/features", async () => ({
  featuresAtom: (await import("jotai")).atom({
    context_ring: false,
    guides: false,
    viewers: true,
  }),
}));
const save = vi.hoisted(() => vi.fn());
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    { viewers: { save: { call: save } } },
    {
      query: (route) =>
        route === "viewers.list"
          ? { choices: {}, viewers: [PIXQUARE] }
          : undefined,
    },
  ),
}));

function Shown({ filename }: { filename: string }) {
  const viewers = useViewersFor(filename);
  return (
    <button
      onClick={() => {
        viewers.choose(BUILT_IN_VIEW);
      }}
      type="button"
    >
      {filename}: {viewers.shown?.name ?? "default"}
    </button>
  );
}

it("shows every file of a type with what the person picked for one of them", async () => {
  renderWithProviders(
    <>
      <Shown filename="a.px" />
      <Shown filename="b.px" />
      <Shown filename="c.pdf" />
    </>,
  );
  await waitFor(() => {
    expect(screen.getByText("b.px: Pixquare")).toBeTruthy();
  });
  fireEvent.click(screen.getByText("a.px: Pixquare"));
  expect(await screen.findByText("a.px: default")).toBeTruthy();
  expect(screen.getByText("b.px: default")).toBeTruthy();
  expect(screen.getByText("c.pdf: default")).toBeTruthy();
});

/**
 * The frame shown over `Lantern.px`, and the viewer's end of the channel it
 * makes, which the test takes. Messages are handed over as they are, as a
 * frame's own realm would have them.
 */
function showFrame({ editable }: { editable: boolean }) {
  class Port extends EventTarget {
    other: Port | undefined;
    postMessage(data: unknown) {
      queueMicrotask(() => {
        this.other?.dispatchEvent(new MessageEvent("message", { data }));
      });
    }
    start() {}
  }
  const viewerEnds: Port[] = [];
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = new Port();
      port2 = new Port();
      constructor() {
        this.port1.other = this.port2;
        this.port2.other = this.port1;
        viewerEnds.push(this.port2);
      }
    },
  );
  renderWithProviders(
    <ExtensionViewerFrame
      editable={editable}
      fallback={null}
      file={{
        filename: "Lantern.px",
        hostPath: "/art/Lantern.px",
        url: "instrument-file://art/Lantern.px",
      }}
      hasOwnView={false}
      onShowWithout={() => {}}
      viewer={PIXQUARE}
    />,
  );
  fireEvent.load(screen.getByTitle("Pixquare viewer"));
  const viewerEnd = viewerEnds[0];
  if (!viewerEnd) {
    throw new Error("The frame made no channel");
  }
  const answers: unknown[] = [];
  viewerEnd.addEventListener("message", (event) => {
    answers.push((event as MessageEvent).data);
  });
  const ask = async (id: number, method: string, params: unknown) => {
    viewerEnd.postMessage({ id, jsonrpc: "2.0", method, params });
    await waitFor(() => {
      expect(answers).toHaveLength(id);
    });
    return answers.at(-1);
  };
  return { ask };
}

const EDIT = { base: "h0", bytes: new Uint8Array([1, 2]) };

afterEach(() => {
  save.mockReset();
  vi.unstubAllGlobals();
});

it("keeps a copy on the save after a refused first one", async () => {
  save
    .mockRejectedValueOnce(new Error("disk full"))
    .mockResolvedValueOnce({ hash: "h1", modified: 1 });
  const { ask } = showFrame({ editable: true });
  await ask(1, "ui/save", EDIT);
  await ask(2, "ui/save", EDIT);
  expect(save.mock.calls.map(([input]) => input.keep)).toEqual([true, true]);
});

it("lets a viewer that edits save nothing over a file open to read only", async () => {
  const { ask } = showFrame({ editable: false });
  expect(await ask(1, "ui/initialize", {})).toMatchObject({
    result: { hostCapabilities: {} },
  });
  expect(await ask(2, "ui/save", EDIT)).toMatchObject({
    error: { data: { reason: "not-allowed" } },
  });
  expect(save).not.toHaveBeenCalled();
});
