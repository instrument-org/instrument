import { describe, expect, it } from "vitest";

import {
  parseJobs,
  parseJobStates,
  parseLpoptions,
  parseLpstat,
  parseOptionList,
  parsePpd,
  parseRequestId,
} from "./cups";
import { fitToPrintableArea, pageSizes } from "./fit-printable-area";

describe("CUPS output", () => {
  it("reads each queue's state and the default from lpstat", () => {
    expect(
      parseLpstat(
        [
          "printer Office_Laser is idle.  enabled since Tue Dec  8 11:07:09 2026",
          "printer Front_Desk disabled since Mon Dec  7 09:00:00 2026 -",
          "\tPaused",
          "system default destination: Office_Laser",
        ].join("\n"),
      ),
    ).toEqual({
      defaultName: "Office_Laser",
      queues: [
        { name: "Office_Laser", state: "idle" },
        { detail: "Paused", name: "Front_Desk", state: "stopped" },
      ],
    });
  });

  it("reads quoted attributes from lpoptions", () => {
    expect(
      parseLpoptions(
        "copies=1 printer-info='Office Laser' printer-location='Room 2 (via Front Mac)' printer-state=3 printer-is-accepting-jobs=true",
      ),
    ).toMatchObject({
      "printer-info": "Office Laser",
      "printer-is-accepting-jobs": "true",
      "printer-location": "Room 2 (via Front Mac)",
      "printer-state": "3",
    });
  });

  it("reads each option's choices and its starred default", () => {
    expect(
      parseOptionList(
        "ColorModel/Color Mode: *Gray\nDuplex/2-Sided Printing: None *DuplexNoTumble DuplexTumble\n",
      ),
    ).toEqual({
      ColorModel: { choices: ["Gray"], current: "Gray", label: "Color Mode" },
      Duplex: {
        choices: ["None", "DuplexNoTumble", "DuplexTumble"],
        current: "DuplexNoTumble",
        label: "2-Sided Printing",
      },
    });
  });

  it("reads paper sizes and printable areas from a PPD", () => {
    expect(
      parsePpd(
        [
          "*ColorDevice: False",
          "*DefaultPageSize: Letter",
          "*DefaultDuplex: DuplexNoTumble",
          '*PaperDimension Letter/US Letter: "612.0000 792.0000"',
          '*ImageableArea Letter/US Letter: "12.0189 12.0189 599.9811 779.9811"',
          '*PaperDimension A4: "595.2800 841.8900"',
        ].join("\n"),
      ),
    ).toEqual({
      colorDevice: false,
      defaults: { Duplex: "DuplexNoTumble", PageSize: "Letter" },
      papers: [
        {
          height: 792,
          name: "Letter",
          printable: {
            bottom: 12.0189,
            left: 12.0189,
            right: 599.9811,
            top: 779.9811,
          },
          width: 612,
        },
        { height: 841.89, name: "A4", width: 595.28 },
      ],
    });
  });

  it("reads jobs and the job lp made", () => {
    expect(
      parseJobs(
        "Office_Laser-3 mac-user        415744   Tue Dec  8 10:40:16 2026\n",
        "completed",
      ),
    ).toEqual([
      {
        at: "Tue Dec  8 10:40:16 2026",
        bytes: 415_744,
        id: "Office_Laser-3",
        state: "completed",
      },
    ]);
    expect(parseRequestId("request id is Office_Laser-4 (1 file(s))\n")).toBe(
      "Office_Laser-4",
    );
  });
});

/** A one-page PDF laid out as Chromium writes one: plain page objects and a classic xref. */
function letterPdf(): Uint8Array {
  const objects = [
    "<</Type /Catalog\n/Pages 2 0 R>>",
    "<</Type /Pages\n/Count 1\n/Kids [3 0 R]>>",
    "<</Type /Page\n/Resources <<>>\n/MediaBox [0 0 612 792]\n/Contents 4 0 R\n/Parent 2 0 R>>",
    "<</Length 0>>\nstream\n\nendstream",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<</Size ${objects.length + 1}\n/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

describe("ipptool's finished jobs", () => {
  it("reads how each job ended, by the id lp gave it", () => {
    expect(
      parseJobStates(
        [
          "        job-id (integer) = 13",
          "        job-state (enum) = aborted",
          "        job-name (nameWithoutLanguage) = labels",
          "        job-id (integer) = 12",
          "        job-state (enum) = completed",
        ].join("\n"),
        "Office_Laser",
      ),
    ).toEqual(
      new Map([
        ["Office_Laser-13", "aborted"],
        ["Office_Laser-12", "completed"],
      ]),
    );
  });
});

describe("fitToPrintableArea", () => {
  const area = {
    bottom: 12.0189,
    left: 12.0189,
    right: 599.9811,
    top: 779.9811,
  };

  it("adds a page whose MediaBox is the printable area, found where the new xref says", () => {
    const original = letterPdf();
    const fitted = Buffer.from(fitToPrintableArea(original, area)).toString(
      "latin1",
    );
    expect(fitted.startsWith(Buffer.from(original).toString("latin1"))).toBe(
      true,
    );
    const xrefAt = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(fitted)?.[1]);
    const section = fitted.slice(xrefAt);
    const [, id, offset] = /xref\n(\d+) 1\n(\d{10})/.exec(section) ?? [];
    expect(id).toBe("3");
    expect(fitted.slice(Number(offset))).toMatch(
      /^3 0 obj\n<<\/Type \/Page[\s\S]*\/MediaBox \[12\.0189 12\.0189 599\.9811 779\.9811\]/,
    );
    expect(section).toMatch(/\/Prev \d+/);
    expect(section).toContain("/Root 1 0 R");
  });

  it("refuses a PDF saved again by adding to its end, whose pages are there twice", () => {
    const original = Buffer.from(letterPdf()).toString("latin1");
    const page = /3 0 obj[\s\S]*?endobj/.exec(original)?.[0] ?? "";
    const signed = Buffer.from(
      `${original}${page.replace("/Type /Page", "/Type /Page /Annots [9 0 R]")}\nxref\n3 1\n${String(original.length).padStart(10, "0")} 00000 n \ntrailer\n<</Size 10 /Root 1 0 R /Prev 9>>\nstartxref\n${original.length + page.length}\n%%EOF\n`,
      "latin1",
    );
    expect(() => fitToPrintableArea(signed, area)).toThrow(/saved again/);
    expect(pageSizes(signed)).toEqual([{ height: 792, width: 612 }]);
  });

  it("refuses an encrypted PDF, whose contents it would leave without their key", () => {
    const locked = Buffer.from(
      Buffer.from(letterPdf())
        .toString("latin1")
        .replace("/Root 1 0 R", "/Root 1 0 R /Encrypt 8 0 R"),
      "latin1",
    );
    expect(() => fitToPrintableArea(locked, area)).toThrow(/encrypted/);
  });

  it("refuses a PDF without a classic xref rather than writing a broken one", () => {
    expect(() =>
      fitToPrintableArea(Buffer.from("%PDF-1.7\nstartxref\n10\n%%EOF\n"), area),
    ).toThrow(/stream/);
  });
});
