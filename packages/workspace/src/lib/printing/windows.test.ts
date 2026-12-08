import { describe, expect, it } from "vitest";

import {
  parseWindowsJobs,
  parseWindowsPrinter,
  parseWindowsPrinters,
  windowsStatus,
} from "./windows";

// Recorded from the list and show scripts on a Windows 11 PC with a laser
// printer added over IPP (Windows' own IPP class driver) beside the
// printers Windows ships.
const LISTED = JSON.stringify([
  {
    isDefault: true,
    location: "Office",
    name: "Office Laser",
    port: "WSD-05eb6158-d020-4a64-9a59-2b71245cb50c",
    status: "Normal",
  },
  {
    isDefault: false,
    location: "",
    name: "OneNote for Windows 10",
    port: "Microsoft.Office.OneNote_16001.14326.22594.0_x64__8wekyb3d8bbwe_microsoft.onenoteim_S-1-5-21",
    status: "Normal",
  },
  {
    isDefault: false,
    location: "",
    name: "Microsoft Print to PDF",
    port: "PORTPROMPT:",
    status: "Normal",
  },
  {
    isDefault: false,
    location: "",
    name: "Fax",
    port: "SHRFAX:",
    status: "Normal",
  },
]);

const SHOWN = JSON.stringify({
  canDuplex: true,
  defaultPaper: "Letter",
  duplex: "OneSided",
  papers: [
    {
      h: 1066.666_63,
      height: 1100,
      name: "Letter",
      w: 816.6667,
      width: 850,
      x: 16.666_666,
      y: 16.666_666,
    },
  ],
  supportsColor: true,
});

describe("parseWindowsPrinters", () => {
  it("lists only printers that put pages on paper", () => {
    expect(parseWindowsPrinters(LISTED)).toMatchInlineSnapshot(`
      [
        {
          "accepting": true,
          "isDefault": true,
          "label": "Office Laser",
          "location": "Office",
          "name": "Office Laser",
          "reasons": [],
          "state": "idle",
        },
      ]
    `);
  });

  it("reads a lone printer, which ConvertTo-Json writes as an object", () => {
    const [only] = JSON.parse(LISTED) as unknown[];
    expect(parseWindowsPrinters(JSON.stringify(only))).toHaveLength(1);
  });
});

describe("windowsStatus", () => {
  it.each([
    ["Normal", "idle", []],
    ["Offline", "stopped", ["offline-report"]],
    ["Error, PaperOut", "idle", ["media-empty"]],
    ["Printing", "printing", []],
  ])("reads %s", (status, state, reasons) => {
    expect(windowsStatus(status)).toEqual({ reasons, state });
  });
});

describe("parseWindowsPrinter", () => {
  it("gives each paper in points with its printable box from the lower left", () => {
    const printer = parseWindowsPrinter(SHOWN);
    expect(printer.papers[0]?.width).toBeCloseTo(612);
    expect(printer.papers[0]?.height).toBeCloseTo(792);
    const area = printer.papers[0]?.printable;
    expect(area?.left).toBeCloseTo(12);
    expect(area?.bottom).toBeCloseTo(12);
    expect(area?.right).toBeCloseTo(600);
    expect(area?.top).toBeCloseTo(780);
    expect(printer.defaultSides).toBe("one");
    expect(printer.sides).toEqual(["one", "long", "short"]);
  });
});

describe("parseWindowsJobs", () => {
  it("names each job by its printer and says which ended and how", () => {
    expect(
      parseWindowsJobs(
        JSON.stringify([
          {
            id: 6,
            printer: "Office Laser",
            status: "Complete, Retained",
            submitted: "2026-12-08T21:07:14.0000000Z",
          },
          {
            id: 7,
            printer: "Office Laser",
            status: "Printing",
            submitted: "2026-12-08T21:09:00.0000000Z",
          },
          {
            id: 8,
            printer: "Office Laser",
            status: "Deleting, Printing",
            submitted: "2026-12-08T21:10:00.0000000Z",
          },
        ]),
      ).map(({ ended, id, state }) => ({ ended, id, state })),
    ).toEqual([
      { ended: "completed", id: "Office Laser-6", state: "completed" },
      { ended: undefined, id: "Office Laser-7", state: "waiting" },
      { ended: "canceled", id: "Office Laser-8", state: "completed" },
    ]);
  });

  it("reads no jobs from empty output", () => {
    expect(parseWindowsJobs("")).toEqual([]);
  });
});
