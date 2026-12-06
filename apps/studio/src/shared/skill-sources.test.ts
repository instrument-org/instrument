import { describe, expect, it } from "vitest";

import {
  addSkillsAsk,
  placesInInstallCommands,
  skillPlaceOfAddress,
} from "./skill-sources";

describe("skillPlaceOfAddress", () => {
  it.each([
    [
      "https://github.com/anthropics/skills/blob/main/skills/pdf/SKILL.md",
      {
        kind: "github",
        owner: "anthropics",
        path: "skills/pdf",
        ref: "main",
        repo: "skills",
      },
    ],
    [
      "https://github.com/anthropics/skills/tree/main/skills",
      {
        kind: "github",
        owner: "anthropics",
        path: "skills",
        ref: "main",
        repo: "skills",
      },
    ],
    [
      "https://github.com/anthropics/skills",
      {
        kind: "github",
        owner: "anthropics",
        path: "",
        ref: "HEAD",
        repo: "skills",
      },
    ],
    [
      "https://raw.githubusercontent.com/acme/tools/v2/pdf/SKILL.md",
      { kind: "github", owner: "acme", path: "pdf", ref: "v2", repo: "tools" },
    ],
    [
      "https://skills.sh/acme/tools/pdf",
      {
        kind: "github",
        owner: "acme",
        path: "",
        ref: "HEAD",
        repo: "tools",
        skill: "pdf",
      },
    ],
    [
      "https://example.com/docs/skill.md",
      { kind: "file", url: "https://example.com/docs/skill.md" },
    ],
  ])("reads %s", (address, place) => {
    expect(skillPlaceOfAddress(address)).toEqual(place);
  });

  it.each([
    "https://github.com/anthropics/skills/issues/12",
    "https://github.com/anthropics/skills/blob/main/README.md",
    "https://github.com/settings/profile",
    "https://example.com/blog/skills",
    "file:///tmp/SKILL.md",
  ])("names no place at %s", (address) => {
    expect(skillPlaceOfAddress(address)).toBeUndefined();
  });
});

describe("placesInInstallCommands", () => {
  it("reads each command's repository and named skill once", () => {
    expect(
      placesInInstallCommands([
        "npx skills add vercel-labs/agent-skills --skill react-best-practices",
        "$ npx skills add vercel-labs/agent-skills --skill react-best-practices",
        "/plugin marketplace add anthropics/skills",
        "pnpm dlx skills@latest add https://github.com/acme/tools",
        "skills are great, add them",
      ]),
    ).toEqual([
      {
        kind: "github",
        owner: "vercel-labs",
        path: "",
        ref: "HEAD",
        repo: "agent-skills",
        skill: "react-best-practices",
      },
      {
        kind: "github",
        owner: "anthropics",
        path: "",
        ref: "HEAD",
        repo: "skills",
      },
      { kind: "github", owner: "acme", path: "", ref: "HEAD", repo: "tools" },
    ]);
  });
});

describe("addSkillsAsk", () => {
  const pdf = {
    description: "PDFs",
    name: "pdf",
    source: "https://github.com/a/b/tree/main/pdf",
  };
  it("asks for one skill by its address", () => {
    expect(addSkillsAsk([pdf])).toMatchInlineSnapshot(
      `"Add the skill at https://github.com/a/b/tree/main/pdf to my skills."`,
    );
  });
  it("lists several by name, with a digest where there is one", () => {
    expect(
      addSkillsAsk([
        pdf,
        {
          description: "Docs",
          digest: "abc",
          name: "docx",
          source: "https://site.dev/docx/SKILL.md",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "Add these skills to my skills:
      - pdf: https://github.com/a/b/tree/main/pdf
      - docx: https://site.dev/docx/SKILL.md (sha256 abc)"
    `);
  });
});
