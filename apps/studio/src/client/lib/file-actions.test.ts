import { beforeEach, expect, it, vi } from "vitest";

const copiedFiles = vi.fn();
const flush = vi.fn();

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: { copyToClipboard: { call: copiedFiles } },
  }),
}));
vi.mock("@/client/lib/toast", () => ({ toast: { error: vi.fn() } }));

const { copyFile } = await import("./file-actions");
const { registerFileFlush } = await import("./file-flush");

beforeEach(() => {
  copiedFiles.mockReset().mockResolvedValue(undefined);
  flush.mockReset();
});

it("copies a file once what its open editor holds is on disk", async () => {
  const withdraw = registerFileFlush("/notes/plan.md", async () => {
    flush(copiedFiles.mock.calls.length);
  });
  await copyFile({ filename: "plan.md", hostPath: "/notes/plan.md", url: "" });
  withdraw();
  expect(flush).toHaveBeenCalledExactlyOnceWith(0);
  expect(copiedFiles.mock.calls).toEqual([[{ paths: ["/notes/plan.md"] }]]);
});

it("copies an older version under the file's own name", async () => {
  await copyFile({
    filename: "plan.pdf",
    hostPath: "/work/Versions/plan.pdf/v3.pdf",
    url: "instrument://computer-x/work/Versions/plan.pdf/v3.pdf?version=kept",
  });
  expect(copiedFiles.mock.calls).toEqual([
    [{ name: "plan.pdf", paths: ["/work/Versions/plan.pdf/v3.pdf"] }],
  ]);
});
