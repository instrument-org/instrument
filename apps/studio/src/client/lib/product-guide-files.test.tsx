// turn end, regenerating: apps/studio/src/shared/get-file-type.ts, apps/studio/src/shared/open-with.ts, apps/studio/src/client/components/file-viewer.tsx, apps/studio/src/client/components/document-viewers/*, apps/studio/src/client/components/code-editor/text-sync.ts, packages/workspace/system-skills/instrument-guide/files.md
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { productGuideFiles } from "./product-guide-files";

const FILES_MD = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../packages/workspace/system-skills/instrument-guide/files.md",
);

describe("the product guide skill", () => {
  it("carries which files open and edit as the app has them, so a new file type reaches the agent with the change that adds it", async () => {
    await expect(productGuideFiles()).toMatchFileSnapshot(FILES_MD);
  });
});
