import { renderInBrowser } from "@/tests/render-browser";
import { expect, test } from "vitest";

import { FittedFileVisual } from "./file-system-file-visual";

test("shows a photo's type when the picture can't be loaded", async () => {
  await renderInBrowser(
    <FittedFileVisual
      box={{ height: 4, width: 4 }}
      file={{
        contentType: "image/jpeg",
        key: "Loaf.jpg",
        kind: "file",
        name: "Loaf.jpg",
        parentPath: "",
        path: "Loaf.jpg",
        previewImageUrl: "data:image/jpeg;base64,bm90IGEgcGljdHVyZQ==",
      }}
      generic={<span data-testid="type">JPG</span>}
      pageClassName="w-8"
    />,
  );

  await expect
    .poll(() =>
      document
        .querySelector("[data-testid=type]")
        ?.checkVisibility({ opacityProperty: true }),
    )
    .toBe(true);
});
