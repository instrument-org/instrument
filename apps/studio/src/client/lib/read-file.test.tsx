import { afterEach, expect, it, vi } from "vitest";

import { base64Of, bytesOf } from "./read-file";

afterEach(() => {
  vi.restoreAllMocks();
});

it("reads a file as base64, an empty one too", async () => {
  await expect(base64Of(new Blob(["hi"]))).resolves.toBe("aGk=");
  await expect(base64Of(new Blob([]))).resolves.toBe("");
});

it("fails where a file is too large for a string, which loads as an empty one", async () => {
  vi.spyOn(FileReader.prototype, "result", "get").mockReturnValue("");
  await expect(base64Of(new Blob(["hi"]))).rejects.toThrow("too large");
});

it("fails where fewer bytes are read than the file has", async () => {
  const file = new Blob(["hi"]);
  file.arrayBuffer = () => Promise.resolve(new ArrayBuffer(0));
  await expect(bytesOf(file)).rejects.toThrow("Read 0 of 2 bytes");
});
