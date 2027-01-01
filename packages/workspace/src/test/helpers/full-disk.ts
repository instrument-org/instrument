import fs, { type FileHandle } from "node:fs/promises";
import { vi } from "vitest";

/**
 * A disk with room for `room` more bytes: a write past them puts in what
 * fits, then finds none left, and a whole file is refused once there is none.
 * Answers how to give the space back. `dir` is any folder that is there.
 */
export async function fillDisk(dir: string, room = 0) {
  const probe = await fs.open(dir, "r");
  const proto = Object.getPrototypeOf(probe) as FileHandle;
  await probe.close();
  // oxlint-disable-next-line typescript/unbound-method -- applied to the handle each write is of
  const write = proto.write;
  let left = room;
  const noSpace = () =>
    Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
  const writes = vi.spyOn(proto, "write").mockImplementation(async function (
    this: FileHandle,
    bytes: string | Uint8Array,
  ) {
    const fits = Buffer.from(bytes).subarray(0, left);
    if (fits.length === 0) {
      throw noSpace();
    }
    left -= fits.length;
    // oxlint-disable-next-line typescript/no-unsafe-return -- what the write it stands in for answers
    return Reflect.apply(write, this, [fits]);
  });
  const files = [
    vi.spyOn(fs, "writeFile").mockRejectedValue(noSpace()),
    vi.spyOn(proto, "writeFile").mockRejectedValue(noSpace()),
  ];
  return () => {
    writes.mockRestore();
    for (const each of files) {
      each.mockRestore();
    }
  };
}
