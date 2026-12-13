import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

import { FileSystemIconSpriteSheet, FileTypeIcon } from "./file-system-icons";

/**
 * A file's preview stands its type's glyph over its extension, both centered,
 * so a glyph drawn off its box's middle shows as a label that misses it. The
 * zip is drawn straight from the set and, for installers and disk images,
 * through a symbol of ours that borrows it.
 */
it.each(["archive.zip", "installer.dmg"])(
  "draws %s in the middle of its box",
  async (fileName) => {
    const screen = await renderInBrowser(
      <>
        <FileSystemIconSpriteSheet />
        <div data-testid="icon">
          <FileTypeIcon className="size-40" fileName={fileName} />
        </div>
      </>,
    );
    const box = screen.getByTestId("icon").element().querySelector("svg");
    const glyph = box?.querySelector("use");
    if (!box || !glyph) {
      throw new Error(`No glyph drawn for ${fileName}`);
    }
    const outer = box.getBoundingClientRect();
    const drawn = glyph.getBoundingClientRect();
    expect(drawn.width).toBeGreaterThan(0);
    expect(
      Math.abs(drawn.left - outer.left - (outer.right - drawn.right)),
    ).toBeLessThan(1);
  },
);
