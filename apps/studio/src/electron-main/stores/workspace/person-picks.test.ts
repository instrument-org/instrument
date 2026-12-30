import { expect, it } from "vitest";

import { notePersonPick, wasPickedSince } from "./person-picks";

const noneUp = () => [];

it("counts a tab brought up in its strip, from the turn it was picked in on", () => {
  notePersonPick({ args: ["strip"], op: "pickTab" }, undefined, noneUp, 100);

  expect(wasPickedSince("strip", 100)).toBe(true);
  expect(wasPickedSince("strip", 101)).toBe(false);
});

it("counts the tab a link brought up beside its chat, not one it opened behind", () => {
  const open = { args: [{}], op: "openPageBesideChat" };
  notePersonPick(open, { front: true, id: "linked" }, noneUp, 100);
  notePersonPick(open, { front: false, id: "behind" }, noneUp, 100);
  notePersonPick(open, { unopened: true }, noneUp, 100);

  expect(wasPickedSince("linked", 100)).toBe(true);
  expect(wasPickedSince("behind", 100)).toBe(false);
});

it("counts a tab the person arrived at with the keyboard, not one raised where it is", () => {
  const op = "arriveAt";
  notePersonPick({ args: ["arrived", {}], op }, undefined, noneUp, 100);
  notePersonPick(
    { args: ["kept", { keepsKeyboard: true }], op },
    undefined,
    noneUp,
    100,
  );

  expect(wasPickedSince("arrived", 100)).toBe(true);
  expect(wasPickedSince("kept", 100)).toBe(false);
});

it("counts no change the person did not pick a tab with", () => {
  notePersonPick({ args: ["raised"], op: "raiseTab" }, undefined, noneUp, 100);

  expect(wasPickedSince("raised", 0)).toBe(false);
});

it("counts the tabs up on both sides as the keyboard moves between them, as a press on the tab already up does", () => {
  notePersonPick(
    { args: ["group:one", 1], op: "focusSide" },
    undefined,
    (group) => (group === "group:one" ? ["chat", "pressed"] : []),
    100,
  );

  expect(wasPickedSince("pressed", 100)).toBe(true);
  expect(wasPickedSince("chat", 100)).toBe(true);
});
