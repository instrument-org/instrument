import { describe, expect, it } from "vitest";

import { formatDuration, formatElapsed } from "./format-time";

const S = 1000;
const M = 60 * S;
const H = 60 * M;

describe("formatDuration", () => {
  it.each([
    [340, "340ms"],
    [12 * S, "12s"],
    [4 * M, "4m"],
    [3 * M + 12 * S, "3m 12s"],
    [72 * M + 5 * S, "1h 12m"],
    [2 * H, "2h"],
  ])("%i ms reads %s", (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe("formatElapsed", () => {
  it.each([
    [-5 * S, "0s"],
    [999, "0s"],
    [3 * M, "3m 0s"],
    [3 * M + 12_900, "3m 12s"],
    [H, "1h 0m"],
  ])("%i ms reads %s", (ms, text) => {
    expect(formatElapsed(ms)).toBe(text);
  });
});
