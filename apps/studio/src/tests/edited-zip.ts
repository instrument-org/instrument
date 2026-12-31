import {
  TextReader,
  TextWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from "@zip.js/zip.js";

/** The url of a zip fixture, such as a Word document, with one of its files changed. */
export async function editedZip(
  url: string,
  name: string,
  edit: (xml: string) => string,
) {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const entries = await new ZipReader(new Uint8ArrayReader(bytes)).getEntries();
  const zip = new ZipWriter(new Uint8ArrayWriter());
  for (const entry of entries) {
    if (entry.directory) {
      continue;
    }
    if (entry.filename === name) {
      const xml = await entry.getData(new TextWriter());
      const changed = edit(xml);
      if (changed === xml) {
        throw new Error(`${name} was left as it is`);
      }
      await zip.add(name, new TextReader(changed));
    } else {
      const data = await entry.getData(new Uint8ArrayWriter());
      await zip.add(entry.filename, new Uint8ArrayReader(data));
    }
  }
  return URL.createObjectURL(new Blob([new Uint8Array(await zip.close())]));
}
