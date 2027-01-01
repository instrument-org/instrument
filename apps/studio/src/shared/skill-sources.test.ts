import { describe, expect, it } from "vitest";

import { addSkillsAsk, offerOfAddress, offerOnPage } from "./skill-sources";

describe("offerOfAddress", () => {
  it.each([
    [
      "https://github.com/anthropics/skills/blob/main/skills/pdf/SKILL.md",
      {
        from: "anthropics/skills",
        skills: [
          {
            name: "pdf",
            source: "https://github.com/anthropics/skills/tree/main/skills/pdf",
          },
        ],
        source: "https://github.com/anthropics/skills/tree/main/skills/pdf",
      },
    ],
    [
      "https://raw.githubusercontent.com/acme/tools/v2/SKILL.md",
      {
        from: "acme/tools",
        skills: [
          { name: "tools", source: "https://github.com/acme/tools/tree/v2" },
        ],
        source: "https://github.com/acme/tools/tree/v2",
      },
    ],
    [
      "https://skills.sh/acme/tools/pdf",
      {
        from: "acme/tools",
        skills: [{ name: "pdf", source: "https://github.com/acme/tools" }],
        source: "https://github.com/acme/tools",
      },
    ],
    [
      "https://skills.sh/acme/tools",
      { from: "acme/tools", source: "https://github.com/acme/tools" },
    ],
    [
      "https://example.com/docs/skill.md",
      {
        from: "example.com",
        skills: [{ name: "docs", source: "https://example.com/docs/skill.md" }],
        source: "https://example.com/docs/skill.md",
      },
    ],
  ])("reads %s", (address, offer) => {
    expect(offerOfAddress(address)).toEqual(offer);
  });

  it.each([
    "https://github.com/anthropics/skills",
    "https://github.com/anthropics/skills/blob/main/README.md",
    "https://github.com/settings/profile",
    "https://github.com/acme/tools/blob/main/caf%E9.md",
    "https://www.example.com/caf%E9.html",
    "file:///tmp/SKILL.md",
    "https://skills.sh/site/tools.example.com/pdf",
    "https://skills.sh/tools.example.com/pdf",
  ])("makes no offer at %s", (address) => {
    expect(offerOfAddress(address)).toBeUndefined();
  });
});

describe("offerOnPage", () => {
  it("takes the first install command, with the skill it names", () => {
    expect(
      offerOnPage({
        code: [
          "skills are great, add them",
          "npx skills add vercel-labs/agent-skills --skill react-best-practices\npnpm dlx skills@latest add acme/tools",
        ],
        links: ["https://github.com/acme/tools/blob/main/pdf/SKILL.md"],
      }),
    ).toEqual({
      from: "vercel-labs/agent-skills",
      skills: [
        {
          name: "react-best-practices",
          source: "https://github.com/vercel-labs/agent-skills",
        },
      ],
      source: "https://github.com/vercel-labs/agent-skills",
    });
  });

  it("names a skills folder a link points at, without its skills", () => {
    expect(
      offerOnPage({
        code: ["npm install skills"],
        links: [
          "https://github.com/acme/tools/blob/main/README.md",
          "https://github.com/acme/tools/tree/main/skills",
        ],
      }),
    ).toEqual({
      from: "acme/tools",
      source: "https://github.com/acme/tools/tree/main/skills",
    });
  });
});

describe("addSkillsAsk", () => {
  const offer = { from: "a/b", source: "https://github.com/a/b" };
  const skill = (name: string) => ({
    name,
    source: `https://github.com/a/b/tree/main/${name}`,
  });
  it("asks for one skill by name and address", () => {
    expect(
      addSkillsAsk({ ...offer, skills: [skill("pdf")] }),
    ).toMatchInlineSnapshot(
      `"Add the "pdf" skill from https://github.com/a/b/tree/main/pdf to my skills."`,
    );
  });
  it("asks for several known skills by name", () => {
    expect(
      addSkillsAsk({ ...offer, skills: [skill("pdf"), skill("docx")] }),
    ).toMatchInlineSnapshot(
      `"Add these skills from https://github.com/a/b to my skills: "pdf", "docx"."`,
    );
  });
  it("asks for skills by where they are when their names are not known, for the chat to ask which", () => {
    expect(addSkillsAsk(offer)).toMatchInlineSnapshot(
      `"Add skills from https://github.com/a/b to my skills. Ask me which ones first."`,
    );
  });
});
