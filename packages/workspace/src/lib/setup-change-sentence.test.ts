import { describe, expect, it } from "vitest";

import {
  setupChangeSentence,
  setupChangesHeading,
} from "./setup-change-sentence";

describe("setupChangesHeading", () => {
  it.each([
    ["memory", ["added"]],
    ["memory", ["added", "added"]],
    ["memory", ["removed"]],
    ["memory", ["added", "changed", "removed"]],
    ["skill", ["added", "changed"]],
    ["skill", ["changed"]],
  ] as const)("%s %j", (kind, done) => {
    expect(
      setupChangesHeading(
        kind,
        done.map((change) => ({ change })),
      ),
    ).toMatchSnapshot();
  });
});

describe("setupChangeSentence", () => {
  const project = {
    change: "changed",
    instructions: true,
    kind: "project",
    name: "Garden",
  } as const;

  it("names a project's instructions where only they changed", () => {
    expect(setupChangeSentence(project).after).toBe(" project’s instructions.");
  });

  it("names the project where its folders changed too", () => {
    const folders = { added: ["/seeds"], removed: [] };
    expect(setupChangeSentence({ ...project, folders }).after).toBe(
      " project.",
    );
  });
});
