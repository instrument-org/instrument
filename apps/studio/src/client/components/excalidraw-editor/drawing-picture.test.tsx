import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The main process's store of kept pictures, by digest and theme.
const kept = vi.hoisted(() => new Map<string, string>());
const files = vi.hoisted(() => ({
  drawingPicture: {
    call: vi.fn(({ digest, theme }: { digest: string; theme: string }) =>
      Promise.resolve(kept.get(`${digest} ${theme}`) ?? null),
    ),
  },
  keepDrawingPicture: {
    call: vi.fn(
      ({
        digest,
        svg,
        theme,
      }: {
        digest: string;
        svg: string;
        theme: string;
      }) => {
        kept.set(`${digest} ${theme}`, svg);
        return Promise.resolve();
      },
    ),
  },
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({ files }),
}));

const theme = vi.hoisted(() => ({ resolvedTheme: "light" }));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => theme,
}));

const exportToSvg = vi.hoisted(() =>
  vi.fn(() => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("data-exported", "yes");
    return Promise.resolve(svg);
  }),
);
vi.mock("./load-excalidraw", () => ({
  loadExcalidraw: () =>
    Promise.resolve({
      exportToSvg,
      restoreElements: (elements: unknown[]) => elements,
    }),
}));

import { DrawingPicture } from "./drawing-picture";

let scene = { elements: [] as unknown[] };

beforeEach(() => {
  kept.clear();
  exportToSvg.mockClear();
  theme.resolvedTheme = "light";
  scene = { elements: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(scene)))),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function drawn() {
  const view = render(
    <DrawingPicture
      fallback={<span>loading</span>}
      url="file:///a.excalidraw"
    />,
  );
  await waitFor(() => {
    expect(screen.queryByText("loading")).toBeNull();
  });
  const svg = view.container.querySelector("svg");
  view.unmount();
  return svg;
}

describe("DrawingPicture", () => {
  it("draws a drawing drawn before from the kept picture, without exporting it again", async () => {
    expect((await drawn())?.getAttribute("data-exported")).toBe("yes");
    expect(exportToSvg).toHaveBeenCalledTimes(1);

    expect((await drawn())?.getAttribute("data-exported")).toBe("yes");
    expect(exportToSvg).toHaveBeenCalledTimes(1);
  });

  it("exports again for another theme or a drawing written since", async () => {
    await drawn();
    theme.resolvedTheme = "dark";
    await drawn();
    expect(exportToSvg).toHaveBeenCalledTimes(2);

    scene = { elements: [{ id: "r", type: "rectangle" }] };
    await drawn();
    expect(exportToSvg).toHaveBeenCalledTimes(3);
  });
});
