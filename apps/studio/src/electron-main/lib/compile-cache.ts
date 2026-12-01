import { rm } from "node:fs/promises";
import path from "node:path";

/** Removes the compiled code earlier builds kept in `Compile Cache` under userData. */
export async function removeCompileCache(userData: string) {
  await rm(path.join(userData, "Compile Cache"), {
    force: true,
    recursive: true,
  });
}
