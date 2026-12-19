import {
  getComputerFileUrl,
  resolveComputerFileBase,
} from "@/client/lib/computer-file-url";
import { UNTRUSTED_TASK_FILE_IMAGE_KINDS } from "@/client/lib/image-policy";
import { renderWithProviders } from "@/tests/render";
import { waitFor } from "@testing-library/react";
import { beforeAll, expect, it, vi } from "vitest";

import { Markdown } from "./markdown";

const FILE_BASE = "instrument://computer-test";

// The watch on a picture's file says it was last written at 7.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {
      utils: {
        computerFileBase: { call: () => Promise.resolve(FILE_BASE) },
      },
    },
    {
      query: (route) =>
        route === "files.live.info" ? { modifiedAt: 7 } : undefined,
    },
  ),
}));

beforeAll(resolveComputerFileBase);

it("shows a document's picture at its file's version", async () => {
  const { container } = renderWithProviders(
    <Markdown
      documentUrl={getComputerFileUrl({ hostPath: "/notes/report.md" })}
      imageKinds={UNTRUSTED_TASK_FILE_IMAGE_KINDS}
      markdown="![chart](chart.png)"
    />,
  );
  await waitFor(() => {
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      getComputerFileUrl({ hostPath: "/notes/chart.png", version: 7 }),
    );
  });
});
