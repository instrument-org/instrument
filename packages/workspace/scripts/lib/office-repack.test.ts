import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { unpackRepack } from "../../src/lib/office/unpack";
import { withTempDir } from "../../src/test/helpers/temp-dir";
import {
  buildEntries,
  differences,
  hyphenationFiles,
  isLeftOut,
  pack,
} from "./office-repack";

const dir = withTempDir("office-repack");

async function write(file: string, content: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

/** A build with a program, a link over the folder of its libraries, and a path too long for a `tar` name alone. */
async function smallBuild() {
  const root = path.join(dir.path, "build");
  const contents = path.join(root, "LibreOffice", "Contents");
  await write(path.join(contents, "MacOS", "soffice"), "#!/bin/sh\n");
  await fs.chmod(path.join(contents, "MacOS", "soffice"), 0o755);
  await write(path.join(contents, "Frameworks", "libsclo.dylib"), "calc");
  await write(
    path.join(contents, "Resources", "a".repeat(60), `${"b".repeat(60)}.xcd`),
    "settings",
  );
  if (process.platform !== "win32") {
    await fs.symlink("../Frameworks", path.join(contents, "MacOS", "urelibs"));
  }
  return root;
}

describe("the repack", () => {
  it("unpacks to the files that went in, and has the same bytes made again", async () => {
    const root = await smallBuild();
    const entries = await buildEntries(root);
    const archive = path.join(dir.path, "one.tar.zst");
    const first = await pack(root, entries, archive);
    const again = await pack(root, entries, path.join(dir.path, "two.tar.zst"));
    expect(again).toEqual(first);

    const unpacked = path.join(dir.path, "unpacked");
    await unpackRepack(archive, unpacked);
    expect(await differences(root, entries, unpacked)).toEqual([]);
  });

  // tar can exit before Node has closed the pipe to it, a few times in a hundred.
  it("unpacks every time, whichever of tar and the pipe to it ends first", async () => {
    const root = path.join(dir.path, "build");
    await write(path.join(root, "readme"), "calm");
    const archive = path.join(dir.path, "one.tar.zst");
    await pack(root, await buildEntries(root), archive);
    for (let round = 0; round < 200; round++) {
      await expect(
        unpackRepack(archive, path.join(dir.path, "unpacked")),
      ).resolves.toBeUndefined();
    }
  }, 60_000);

  it("names a file that changed, went missing or was added", async () => {
    const root = await smallBuild();
    const entries = await buildEntries(root);
    const copy = path.join(dir.path, "copy");
    await fs.cp(root, copy, { recursive: true, verbatimSymlinks: true });
    const contents = path.join(copy, "LibreOffice", "Contents");
    await fs.writeFile(
      path.join(contents, "Frameworks", "libsclo.dylib"),
      "calm",
    );
    await fs.rm(path.join(contents, "MacOS", "soffice"));
    await write(path.join(contents, "extra"), "");
    expect(await differences(root, entries, copy)).toEqual([
      "LibreOffice/Contents/Frameworks/libsclo.dylib differs",
      "LibreOffice/Contents/MacOS/soffice is missing",
      "LibreOffice/Contents/extra was not in the original",
    ]);
  });

  it("finds the hyphenation files a dictionary names", async () => {
    const root = path.join(dir.path, "build");
    const dict = path.join(root, "share", "extensions", "dict-de");
    await write(
      path.join(dict, "dictionaries.xcu"),
      `<node oor:name="Dictionaries">
        <node oor:name="HunSpellDic_de" oor:op="fuse">
          <prop oor:name="Locations"><value>%origin%/de_DE.aff %origin%/de_DE.dic</value></prop>
          <prop oor:name="Format"><value>DICT_SPELL</value></prop>
        </node>
        <node oor:name="HyphDic_de" oor:op="fuse">
          <prop oor:name="Locations"><value>%origin%/hyph_de_DE.dic</value></prop>
          <prop oor:name="Format"><value>DICT_HYPH</value></prop>
        </node>
      </node>`,
    );
    const files = await hyphenationFiles(root, await buildEntries(root));
    expect(files).toEqual(["share/extensions/dict-de/hyph_de_DE.dic"]);
    expect(files.filter((file) => isLeftOut(file))).toEqual([]);
  });

  // The same part sits at the top on Windows and further in elsewhere.
  it.each([
    ["program/python-core-3.12.16/lib/os.py", true],
    ["opt/libreoffice26.2/program/python-core-3.12.16/lib/os.py", true],
    ["LibreOffice/Contents/Resources/java/hsqldb.jar", true],
    ["program/classes/hsqldb.jar", true],
    ["share/extensions/dict-de/de_DE_frami.dic", true],
    ["share/template/common/layout/Lights.otp", true],
    ["share/template/common/internal/html.oth", false],
    ["share/config/images_colibre_dark.zip", true],
    ["share/config/images_colibre.zip", false],
    ["program/resource/de/LC_MESSAGES/cui.mo", true],
    ["program/resource/de/LC_MESSAGES/sc.mo", false],
    ["share/registry/Langpack-de.xcd", false],
    ["share/registry/res/registry_de.xcd", true],
    ["program/resource/common/fonts/opens___.ttf", false],
    ["LICENSE.html", false],
  ])("%s is left out: %s", (file, expected) => {
    expect(isLeftOut(file)).toBe(expected);
  });
});
