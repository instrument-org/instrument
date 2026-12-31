import { type SpeechVoiceId } from "@instrument-org/shared/speech";
import { describe, expect, it } from "vitest";

import {
  type Delivery,
  passagesOfScript,
  passagesOfText,
} from "./speak-script";

const how: Delivery = { pace: 0, seed: 1, temperature: 0.3, voice: "harper" };
const cast = new Map<string, SpeechVoiceId>([["narrator", "miles"]]);

const script = (text: string) =>
  passagesOfScript(text, how, cast).map(({ how: { voice }, text: words }) => [
    voice,
    words,
  ]);

describe("passagesOfScript", () => {
  it("takes a name only where a line opens with one", () => {
    expect(
      script(
        "Narrator: Note: doors open at ten.\nHere is the plan: go early.\nZOEY:\nFine.",
      ),
    ).toEqual([
      ["miles", "Note: doors open at ten."],
      ["miles", "Here is the plan: go early."],
      ["zoey", "Fine."],
    ]);
  });

  it("refuses a name with no voice, and a change it does not know", () => {
    expect(() => script("Zoey: Hi.\nSpeaker 2: Hi.")).toThrow(
      'line 2: no voice called Speaker 2. Give it one with --as "Speaker 2=<voice>"',
    );
    expect(() => script("Zoey (volume 2): Hi.")).toThrow("takes pace, seed");
    expect(() => script("Zoey (pace 3): Hi.")).toThrow(
      "pace takes a number from -0.5 to 0.5, not 3",
    );
  });
});

describe("passagesOfText", () => {
  it("joins a paragraph's lines, and adds a pause to what is before it", () => {
    expect(
      passagesOfText(
        "One line\r\nand its end.\r\n\r\n[pause 2]\r\n\r\nNext.",
        how,
      ).map(({ pause, text }) => [text, pause]),
    ).toEqual([
      ["One line and its end.", 2.45],
      ["Next.", 0.45],
    ]);
  });
});
