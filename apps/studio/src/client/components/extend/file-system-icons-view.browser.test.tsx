import { renderInBrowser } from "@/tests/render-browser";
import { createRef } from "react";
import { expect, test } from "vitest";

import { FileSystem } from "./file-system";
import type { FileSystemHandle } from "./file-system-types";

test("shows the whole of a name while it is typed over", async () => {
  const handle = createRef<FileSystemHandle>();
  await renderInBrowser(
    <div style={{ height: 500, width: 900 }}>
      <FileSystem
        defaultView="icons"
        items={[{ kind: "file", path: "Cookie costs.md" }]}
        onRenameCommit={() => Promise.resolve()}
        ref={handle}
      />
    </div>,
  );
  handle.current?.startRename("Cookie costs.md");

  const field = () =>
    document.querySelector<HTMLInputElement>('input[aria-label="Name"]');
  await expect.poll(() => field()?.value).toBe("Cookie costs.md");
  const { clientWidth = 0, scrollWidth = 0 } = field() ?? {};
  // Each is rounded on its own, so they can be a pixel apart.
  expect(scrollWidth - clientWidth).toBeLessThanOrEqual(1);
});
