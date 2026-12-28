/**
 * A file's bytes, all of them. A read that comes back short fails, so part
 * of a file is never taken for the whole of it.
 */
export async function bytesOf(file: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength !== file.size) {
    throw new Error(
      `Read ${bytes.byteLength.toString()} of ${file.size.toString()} bytes`,
    );
  }
  return bytes;
}

/**
 * A file as a `data:` URL. One too large for a string (about 400 MB) loads
 * as an empty one with no error, which fails here.
 */
export function dataUrlOf(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string" && reader.result !== "") {
        resolve(reader.result);
      } else {
        reject(new Error("The file is too large to read"));
      }
    });
    reader.addEventListener("error", () => {
      reject(reader.error ?? new Error("Couldn’t read the file"));
    });
    reader.readAsDataURL(file);
  });
}

/** A file's bytes in base64, for a request that carries them as a string. */
export async function base64Of(file: Blob): Promise<string> {
  return (await dataUrlOf(file)).replace(/^data:[^,]*,/, "");
}
