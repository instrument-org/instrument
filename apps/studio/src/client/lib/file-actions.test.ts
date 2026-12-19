import { beforeEach, describe, expect, it, vi } from "vitest";

const copiedContents = vi.fn();
const copiedFiles = vi.fn();

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: { copyToClipboard: { call: copiedFiles } },
    utils: { copyFileToClipboard: { call: copiedContents } },
  }),
}));
vi.mock("@/client/lib/toast", () => ({ toast: { error: vi.fn() } }));

const { ORPCError } = await import("@orpc/client");
const { copyFile } = await import("./file-actions");

const fileAt = (hostPath: string) => ({
  filename: hostPath.split("/").at(-1) ?? hostPath,
  hostPath,
  url: "",
});

// The clipboard holds an image's pixels and a text file's text; anything else
// goes as the file itself, for another app to paste.
describe("copyFile", () => {
  beforeEach(() => {
    copiedContents.mockReset().mockResolvedValue(undefined);
    copiedFiles.mockReset().mockResolvedValue(undefined);
  });

  it.each([
    ["/clips/sunset.mp4", "file"],
    ["/notes/plan.md", "contents"],
  ])("copies %s as its %s", async (hostPath, copied) => {
    await copyFile(fileAt(hostPath));
    expect({
      contents: copiedContents.mock.calls.length,
      file: copiedFiles.mock.calls.map(([input]) => input),
    }).toEqual(
      copied === "file"
        ? { contents: 0, file: [{ paths: [hostPath] }] }
        : { contents: 1, file: [] },
    );
  });

  it("copies a text file whose bytes are not text as the file", async () => {
    copiedContents.mockRejectedValue(
      new ORPCError("UNSUPPORTED_TYPE", { defined: true }),
    );
    await copyFile(fileAt("/notes/odd.txt"));
    expect(copiedFiles.mock.calls).toEqual([[{ paths: ["/notes/odd.txt"] }]]);
  });
});
