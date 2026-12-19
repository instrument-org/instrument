import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

// See openMarkdownEditor; the links plugin also asks which linked files are
// missing.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: { missing: { call: () => Promise.resolve({ missing: [] }) } },
  }),
}));

afterEach(closeMarkdownEditors);

const WEB = "https://images.example.test/shot.png";

// A downloaded file's web images resolve to nothing, as `resolveImageSrc`
// leaves every address it does not draw.
const refuseWeb = (src: string) => (src.startsWith("http") ? "" : src);

describe("a web image the file does not draw", () => {
  it("stands as a chip naming it, which opens it as a link opens a page", async () => {
    const onOpenLink = vi.fn();
    const view = await openMarkdownEditor(`Before\n\n![a shot](${WEB})\n`, {
      onOpenLink,
      resolveSrc: refuseWeb,
    });

    const chip = view.dom.querySelector<HTMLElement>(".md-image-chip");
    if (!chip) {
      throw new Error("no chip drawn");
    }
    expect(chip.tagName).toBe("BUTTON");
    expect(chip.textContent).toBe("a shotimages.example.test");
    expect(chip.title).toContain("downloaded files");
    expect(
      view.dom.querySelector<HTMLElement>(".md-image img")?.offsetWidth,
    ).toBe(0);

    await userEvent.click(chip);
    expect(onOpenLink).toHaveBeenCalledWith({ kind: "page", url: WEB }, "open");
  });

  it("names plain http as not secure", async () => {
    const view = await openMarkdownEditor(
      "![](http://images.example.test/shot.png)\n",
      { resolveSrc: refuseWeb },
    );

    const chip = view.dom.querySelector<HTMLElement>(".md-image-chip");
    expect(chip?.textContent).toBe("Imageimages.example.test");
    expect(chip?.title).toContain("aren’t secure");
  });

  it("stands as a chip inside raw HTML too", async () => {
    const view = await openMarkdownEditor(
      `<p align="center"><img src="${WEB}" alt="logo"> <b>Title</b></p>\n`,
      { resolveSrc: refuseWeb },
    );

    expect(view.dom.querySelector(`img[src="${WEB}"]`)).toBeNull();
    const rendered = view.dom.querySelector(".md-html-rendered");
    expect(rendered?.textContent).toContain("logoimages.example.test");
  });

  it("draws one the file may show, with no chip", async () => {
    const fetched = "instrument://computer-test/notes.md?remote-image=x";
    const view = await openMarkdownEditor(`![a shot](${WEB})\n`, {
      resolveSrc: (src) => (src === WEB ? fetched : src),
    });

    expect(view.dom.querySelector(".md-image img")?.getAttribute("src")).toBe(
      fetched,
    );
    expect(view.dom.querySelector(".md-image-chip")).toBeNull();
  });
});
