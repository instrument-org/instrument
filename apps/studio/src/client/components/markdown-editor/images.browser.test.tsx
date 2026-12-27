import {
  getComputerFileAddress,
  getComputerFileUrl,
  resolveComputerFileBase,
} from "@/client/lib/computer-file-url";
import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { ICLOUD_FILE_HEADER } from "@/shared/icloud-file";
import { withResolvers } from "radashi";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

/** Each watch of a picture's file still open, by the function that tells it what the file is now. */
const watches = new Set<(info: { modifiedAt: number } | null) => void>();

/** Tells every open watch what the file is now. */
function fileIs(info: { modifiedAt: number } | null) {
  for (const tell of watches) {
    tell(info);
  }
}

// See openMarkdownEditor; the links plugin also asks which linked files are
// missing.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      live: {
        info: {
          call: (_input: unknown, { signal }: { signal: AbortSignal }) => {
            const queue: ({ modifiedAt: number } | null)[] = [];
            let wake: (() => void) | undefined;
            const tell = (info: { modifiedAt: number } | null) => {
              queue.push(info);
              wake?.();
            };
            watches.add(tell);
            signal.addEventListener("abort", () => {
              watches.delete(tell);
              wake?.();
            });
            return Promise.resolve(
              (async function* () {
                while (!signal.aborted) {
                  const next = queue.shift();
                  if (next === undefined) {
                    await new Promise<void>((resolve) => {
                      wake = resolve;
                    });
                  } else {
                    yield next;
                  }
                }
              })(),
            );
          },
        },
      },
      missing: { call: () => Promise.resolve({ missing: [] }) },
    },
    utils: {
      // The test server, which serves the package's own files by their path in it.
      computerFileBase: { call: () => Promise.resolve(location.origin) },
    },
  }),
}));

beforeAll(resolveComputerFileBase);
afterEach(async () => {
  await closeMarkdownEditors();
  vi.restoreAllMocks();
});

/** A picture the test server has. */
const ICON = "/src/client/assets/app-icon-stylized.png";

/** The picture shown in the editor, by its address. */
const shown = (view: { dom: HTMLElement }) =>
  view.dom.querySelector(".md-image img")?.getAttribute("src");

it("loads a picture once its file is written", async () => {
  const view = await openMarkdownEditor("![shot](shot.png)\n", {
    resolveSrc: () => getComputerFileAddress("/no-such/shot.png"),
  });
  await vi.waitFor(() => {
    expect(
      view.dom
        .querySelector(".md-image")
        ?.classList.contains("md-image-broken"),
    ).toBe(true);
  });

  fileIs(null);
  fileIs({ modifiedAt: 42 });
  await vi.waitFor(() => {
    expect(shown(view)).toBe(
      getComputerFileUrl({ hostPath: "/no-such/shot.png", version: 42 }),
    );
  });
});

it("loads a picture again when its file is written over", async () => {
  const view = await openMarkdownEditor("![icon](icon.png)\n", {
    resolveSrc: () => getComputerFileAddress(ICON),
  });
  fileIs({ modifiedAt: 42 });
  await vi.waitFor(() => {
    expect(
      view.dom.querySelector<HTMLImageElement>(".md-image img")?.naturalWidth,
    ).toBeGreaterThan(0);
  });

  fileIs({ modifiedAt: 43 });
  await vi.waitFor(() => {
    expect(shown(view)).toBe(
      getComputerFileUrl({ hostPath: ICON, version: 43 }),
    );
  });
});

it("says which file an <img> in HTML is missing, and loads it once written", async () => {
  const view = await openMarkdownEditor(
    '<p align="center"><img src="shot.png" alt="A shot"></p>\n',
    { resolveSrc: () => getComputerFileAddress("/no-such/shot.png") },
  );
  await vi.waitFor(() => {
    expect(view.dom.querySelector(".md-html-image-missing")?.textContent).toBe(
      "Couldn’t find “shot.png”",
    );
  });

  fileIs({ modifiedAt: 42 });
  await vi.waitFor(() => {
    expect(
      view.dom.querySelector(".md-html-rendered img")?.getAttribute("src"),
    ).toBe(getComputerFileUrl({ hostPath: "/no-such/shot.png", version: 42 }));
  });
});

it("says a picture held until its file is downloaded is on its way, and draws it on arrival", async () => {
  let isHere = false;
  vi.spyOn(window, "fetch").mockImplementation(() =>
    Promise.resolve(
      new Response(null, {
        headers: isHere ? {} : { [ICLOUD_FILE_HEADER]: "downloading" },
      }),
    ),
  );
  // Stands in for the app holding the load: the picture asks for nothing,
  // and says it is loading, until the test lets it.
  const loads: (() => void)[] = [];
  const setSrc = vi
    .spyOn(HTMLImageElement.prototype, "src", "set")
    .mockImplementation(function (this: HTMLImageElement, src: string) {
      loads.push(() => {
        this.setAttribute("src", src);
      });
    });
  const isComplete = vi
    .spyOn(HTMLImageElement.prototype, "complete", "get")
    .mockReturnValue(false);
  const view = await openMarkdownEditor("![icon](icon.png)\n", {
    resolveSrc: () => getComputerFileAddress(ICON),
  });
  const frame = () => view.dom.querySelector(".md-image");
  await vi.waitFor(() => {
    expect(frame()?.classList.contains("md-image-broken")).toBe(true);
    expect(frame()?.querySelector(".md-image-missing")?.textContent).toBe(
      "Downloading…",
    );
  });

  isHere = true;
  setSrc.mockRestore();
  isComplete.mockRestore();
  for (const start of loads) {
    start();
  }
  await vi.waitFor(() => {
    expect(
      frame()?.querySelector<HTMLImageElement>("img")?.naturalWidth,
    ).toBeGreaterThan(0);
    expect(frame()?.classList.contains("md-image-broken")).toBe(false);
  });
});

it("says a picture whose file iCloud Drive hasn't delivered is waiting for it", async () => {
  const fetch = window.fetch.bind(window);
  vi.spyOn(window, "fetch").mockImplementation((input, init) =>
    init?.method === "HEAD"
      ? Promise.resolve(
          new Response(null, {
            headers: { [ICLOUD_FILE_HEADER]: "waiting" },
            status: 404,
          }),
        )
      : fetch(input, init),
  );
  const view = await openMarkdownEditor("![shot](shot.png)\n", {
    resolveSrc: () => getComputerFileAddress("/no-such/shot.png"),
  });
  await vi.waitFor(() => {
    expect(view.dom.querySelector(".md-image-missing")?.textContent).toBe(
      "Waiting for iCloud Drive",
    );
  });
});

it("never follows a picture whose address is found after its document closed", async () => {
  const found = withResolvers<string>();
  await openMarkdownEditor("![icon](icon.png)\n", {
    findImageSrc: () => found.promise,
  });
  await closeMarkdownEditors();

  found.resolve(getComputerFileAddress(ICON));
  await found.promise;
  await Promise.resolve();
  expect(watches.size).toBe(0);
});
