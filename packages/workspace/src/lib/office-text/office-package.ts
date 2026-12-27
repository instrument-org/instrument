import path from "node:path";

import { ZipPackage } from "../office/zip.ts";
import { all, attr, type El, parseXml } from "./xml.ts";

/** The most one part inflates to here: a sheet of several million cells. */
const MAX_PART_BYTES = 256 * 1024 * 1024;

export type OfficeKind = "excel" | "powerpoint" | "word";

export type Relation = {
  external: boolean;
  id: string;
  /** The part it names, or an address outside the file. */
  target: string;
  /** The last word of its type, as `image` or `notesSlide`. */
  type: string;
};

/** An Office file's parts, and how they name one another. */
export class OfficePackage {
  private readonly relationsOf = new Map<string, Relation[]>();
  /** Parts that could not be read, in words for the agent. */
  readonly problems: string[] = [];

  private readonly zip: ZipPackage;
  readonly names: ReadonlySet<string>;

  private constructor(zip: ZipPackage, names: ReadonlySet<string>) {
    this.zip = zip;
    this.names = names;
  }

  static open(bytes: Uint8Array): OfficePackage {
    const zip = ZipPackage.read(bytes);
    return new OfficePackage(zip, new Set(zip.names()));
  }

  has(name: string): boolean {
    return this.names.has(name);
  }

  /** A part's XML. Undefined where the file has no such part. */
  xml(name: string, each?: Parameters<typeof parseXml>[1]): El | undefined {
    const bytes = this.zip.get(name, MAX_PART_BYTES);
    return bytes && parseXml(bytes, each);
  }

  /**
   * A part beside the main one, such as its comments: one that cannot be read
   * is named in `problems` and the rest of the file still shown.
   */
  extra(name: string | undefined, what: string): El | undefined {
    if (name === undefined) {
      return undefined;
    }
    try {
      return this.xml(name);
    } catch {
      this.problems.push(what);
      return undefined;
    }
  }

  relations(part: string): Relation[] {
    const known = this.relationsOf.get(part);
    if (known) {
      return known;
    }
    const folder = path.posix.dirname(part);
    const rels = this.extra(
      path.posix.join(folder, "_rels", `${path.posix.basename(part)}.rels`),
      "links between its parts",
    );
    const found = all(rels, "Relationship").map((rel) => {
      const target = attr(rel, "Target") ?? "";
      const external = attr(rel, "TargetMode") === "External";
      return {
        external,
        id: attr(rel, "Id") ?? "",
        target: external
          ? target
          : target.startsWith("/")
            ? target.slice(1)
            : path.posix.join(folder, target),
        type: (attr(rel, "Type") ?? "").split("/").pop() ?? "",
      };
    });
    this.relationsOf.set(part, found);
    return found;
  }

  related(part: string, id: string | undefined): Relation | undefined {
    return this.relations(part).find((rel) => rel.id === id);
  }

  /** The first part `part` names of a type, as its styles. */
  partOf(part: string, type: string): string | undefined {
    return this.relations(part).find(
      (rel) => rel.type === type && !rel.external,
    )?.target;
  }

  /** What kind of OpenDocument file it is, as `application/vnd.oasis.opendocument.text`. */
  openDocumentType(): string {
    return this.zip.text("mimetype") ?? "";
  }

  /**
   * What the file is and the part it starts from, by what it holds and never
   * by its name. `opendocument` is OpenOffice's and LibreOffice's own format.
   */
  main(): { kind: OfficeKind; part: string } | "opendocument" | undefined {
    const part = this.partOf("", "officeDocument");
    const root = part && this.has(part) ? part.split("/")[0] : undefined;
    const kind = (
      [
        ["word", "word", "word/document.xml"],
        ["ppt", "powerpoint", "ppt/presentation.xml"],
        ["xl", "excel", "xl/workbook.xml"],
      ] as const
    ).find(([folder, , usual]) => root === folder || this.has(usual));
    if (kind) {
      return { kind: kind[1], part: root === kind[0] && part ? part : kind[2] };
    }
    return this.has("content.xml") && this.has("mimetype")
      ? "opendocument"
      : undefined;
  }
}
