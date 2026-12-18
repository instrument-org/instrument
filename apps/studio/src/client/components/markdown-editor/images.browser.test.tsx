import {
  getComputerFileUrl,
  resolveComputerFileBase,
} from "@/client/lib/computer-file-url";
import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

/** What the watch on the picture's file says next, one event per call. */
const fileEvents: ({ modifiedAt: number } | null)[] = [];
let wake: (() => void) | undefined;

// See openMarkdownEditor; the links plugin also asks which linked files are
// missing.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      live: {
        info: {
          call: () =>
            Promise.resolve(
              (async function* () {
                for (;;) {
                  const next = fileEvents.shift();
                  if (next === undefined) {
                    await new Promise<void>((resolve) => {
                      wake = resolve;
                    });
                  } else {
                    yield next;
                  }
                }
              })(),
            ),
        },
      },
      missing: { call: () => Promise.resolve({ missing: [] }) },
    },
    utils: {
      // Same origin, where no such file is served, so the picture fails.
      computerFileBase: {
        call: () => Promise.resolve(`${location.origin}/no-such-files`),
      },
    },
  }),
}));

beforeAll(resolveComputerFileBase);
afterEach(closeMarkdownEditors);

it("loads a picture again once its file is written", async () => {
  const view = await openMarkdownEditor("![shot](shot.png)\n", {
    resolveSrc: () => getComputerFileUrl({ hostPath: "/notes/shot.png" }),
  });
  await vi.waitFor(() => {
    expect(
      view.dom
        .querySelector(".md-image")
        ?.classList.contains("md-image-broken"),
    ).toBe(true);
  });

  fileEvents.push(null, { modifiedAt: 42 });
  wake?.();
  await vi.waitFor(() => {
    expect(view.dom.querySelector(".md-image img")?.getAttribute("src")).toBe(
      getComputerFileUrl({ hostPath: "/notes/shot.png", version: 42 }),
    );
  });
});
