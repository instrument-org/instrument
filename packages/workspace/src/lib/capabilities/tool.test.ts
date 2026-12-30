import { describe, expect, it } from "vitest";

import { ReadFile } from "../../tools/read-file";
import { MISSING_FILE_BYTES_TEXT } from "./tool";
import { spyOnReports } from "../../test/helpers/report-spy";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const input = { activity: "Looking", explanation: "", filePath: "/a.png" };
const image = {
  filePath: "/a.png",
  mimeType: "image/png",
  modifiedAt: 0,
  state: "image",
};

async function sent(output: object) {
  const captured = spyOnReports();
  const result = await ReadFile.staticAISDKTool().toModelOutput?.({
    input,
    // A recorded part's output is cast on the way out of the store, as
    // here: the stored shape is not the one the tool declares.
    output: output as never,
    toolCallId: "call-1",
  });
  return { captured, result };
}

describe("a tool's output as the model reads it", () => {
  // A part read from its log without its blob read back has a blob's name
  // where its bytes were; sent as it is, the request fails, and so does
  // every later one that carries it.
  it("says a file whose bytes were not read back is not shown, and reports it", async () => {
    const { captured, result } = await sent({
      ...image,
      blob: "sha256-abc.png",
      bytes: 70,
      mediaType: "image/png",
    });
    expect(result).toMatchObject({
      type: "content",
      value: [
        { type: "text" },
        { text: MISSING_FILE_BYTES_TEXT, type: "text" },
      ],
    });
    expect(captured).toHaveBeenCalledOnce();
  });

  it("sends a file with its bytes as it is", async () => {
    const { captured, result } = await sent({ ...image, base64Data: PNG });
    expect(result).toMatchObject({
      type: "content",
      value: [
        { type: "text" },
        { data: { data: PNG, type: "data" }, type: "file" },
      ],
    });
    expect(captured).not.toHaveBeenCalled();
  });
});
