import { describe, expect, it } from "vitest";

import { logFindings, Masker } from "./normalize";

const masks = {
  deviceId: "dev_9KHG3G6W",
  places: [
    { path: "/tmp/run-1", token: "<root>" },
    { path: "/tmp/run-1/machine/work", token: "<work>" },
  ],
};

describe("Masker", () => {
  it("masks what a run makes up and keeps one id the same wherever it is written", () => {
    const masker = new Masker(masks);
    const line = JSON.stringify({
      at: 1_766_400_000_000,
      chat: "c1",
      device: "dev_9KHG3G6W",
      file: "/tmp/run-1/machine/work/c1/note.txt",
      id: "ses_0QCA9B1506QY5M7JDNVQK5ATQT",
      parent: { session: "ses_0QCA9B1506QY5M7JDNVQK5ATQT" },
      part: "prt_01KCZ1T9V0V1C4Q4S2F3D3W7XY",
      started: "2026-12-21T18:55:01.123Z",
      text: "Opened http://127.0.0.1:52811/button at 6:55 PM",
      tokens: 20,
      yieldMs: 10_000,
    });
    expect(masker.line(line)).toMatchInlineSnapshot(
      `"{"at":"<time>","chat":"c1","device":"<device>","file":"<work>/c1/note.txt","id":"<ses:1>","parent":{"session":"<ses:1>"},"part":"<prt:2>","started":"<time>","text":"Opened http://127.0.0.1:<port>/button at <clock>","tokens":20,"yieldMs":"<time>"}"`,
    );
  });

  it("numbers ids by first appearance, so two runs that mint different ids read the same", () => {
    const first = new Masker(masks);
    const second = new Masker(masks);
    expect(
      first.text(
        "msg_01KCZ1T9V0V1C4Q4S2F3D3W7XY then msg_01KCZ1TA00000000000000000A",
      ),
    ).toBe(
      second.text(
        "msg_01KD00000000000000000000ZZ then msg_01KD00000000000000000000ZY",
      ),
    );
  });

  it("masks the pids a background job's output lists, so two runs' jobs read the same", () => {
    const line = (pid: number) =>
      new Masker(masks).line(JSON.stringify({ output: { pids: [pid] } }));
    expect(line(87_937)).toBe(line(95_124));
  });

  it("tells two ids apart that differ", () => {
    const masker = new Masker(masks);
    expect(
      masker.text(
        "msg_01KCZ1T9V0V1C4Q4S2F3D3W7XY msg_01KCZ1TA00000000000000000A",
      ),
    ).toBe("<msg:1> <msg:2>");
  });
});

describe("logFindings", () => {
  it("finds a record appended twice, whatever its seq and time", () => {
    const record = { by: "person", t: "stop" };
    const lines = [
      JSON.stringify({ seq: 11, at: 1, ...record }),
      JSON.stringify({ seq: 12, at: 2, ...record }),
    ];
    expect(logFindings(lines, { deviceId: "dev_9KHG3G6W" }).duplicates).toEqual(
      [lines[1]],
    );
  });

  it("finds a line another device wrote into this device's log", () => {
    const lines = [
      JSON.stringify({ device: "dev_9KHG3G6W", seq: 0, t: "set" }),
      JSON.stringify({ device: "dev_AAAAAAAA", seq: 1, t: "set" }),
    ];
    expect(logFindings(lines, { deviceId: "dev_9KHG3G6W" })).toEqual({
      duplicates: [],
      foreignDevice: [lines[1]],
    });
  });

  it("passes a log of distinct records", () => {
    const lines = [
      JSON.stringify({ seq: 0, t: "part", text: "Waiting" }),
      JSON.stringify({ seq: 1, t: "part", text: "Waiting now." }),
    ];
    expect(logFindings(lines, { deviceId: "dev_9KHG3G6W" })).toEqual({
      duplicates: [],
      foreignDevice: [],
    });
  });
});
