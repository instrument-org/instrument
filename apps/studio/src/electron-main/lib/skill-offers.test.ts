import { beforeEach, describe, expect, it, vi } from "vitest";

import { forgetSkillOffers, siteSkillsAt, skillOfferAt } from "./skill-offers";

const skillFile = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

/** A fetch answering from a table of addresses, 404 for the rest, recording what it was asked. */
function fakeFetch(answers: Record<string, string>) {
  return vi.fn(async (url: string) =>
    url in answers
      ? new Response(answers[url])
      : new Response("missing", { status: 404 }),
  );
}

const TREE =
  "https://api.github.com/repos/acme/tools/git/trees/HEAD?recursive=1";
const tree = (...paths: string[]) =>
  JSON.stringify({ tree: paths.map((path) => ({ path, type: "blob" })) });
const raw = (path: string) =>
  `https://raw.githubusercontent.com/acme/tools/HEAD/${path}`;
const noHints = async () => undefined;

beforeEach(() => {
  forgetSkillOffers();
});

describe("skillOfferAt", () => {
  it("offers a repository's published skills, leaving out its own tooling", async () => {
    const fetcher = fakeFetch({
      [TREE]: tree(
        "pdf/SKILL.md",
        "docx/SKILL.md",
        ".claude/skills/release/SKILL.md",
        "README.md",
      ),
      [raw("pdf/SKILL.md")]: skillFile("pdf", "Fill PDF forms."),
      [raw("docx/SKILL.md")]: skillFile("docx", "Edit Word documents."),
    });
    expect(
      await skillOfferAt("https://github.com/acme/tools", noHints, fetcher),
    ).toEqual({
      from: "acme/tools",
      skills: [
        {
          description: "Fill PDF forms.",
          name: "pdf",
          source: "https://github.com/acme/tools/tree/HEAD/pdf",
        },
        {
          description: "Edit Word documents.",
          name: "docx",
          source: "https://github.com/acme/tools/tree/HEAD/docx",
        },
      ],
    });
  });

  it("reads a skill's own folder without listing the repository", async () => {
    const fetcher = fakeFetch({
      "https://raw.githubusercontent.com/acme/tools/main/pdf/SKILL.md":
        skillFile("pdf", "Fill PDF forms."),
    });
    const offer = await skillOfferAt(
      "https://github.com/acme/tools/blob/main/pdf/SKILL.md",
      noHints,
      fetcher,
    );
    expect(offer?.skills.map((skill) => skill.name)).toEqual(["pdf"]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("offers nothing where no SKILL.md reads", async () => {
    const fetcher = fakeFetch({ [TREE]: tree("README.md") });
    expect(
      await skillOfferAt("https://github.com/acme/tools", noHints, fetcher),
    ).toBeUndefined();
  });

  it("follows an install command on a page to the skill it names", async () => {
    const fetcher = fakeFetch({
      [TREE]: tree("skills/pdf/SKILL.md", "skills/docx/SKILL.md"),
      [raw("skills/pdf/SKILL.md")]: skillFile("pdf", "Fill PDF forms."),
    });
    const offer = await skillOfferAt(
      "https://blog.example/five-skills",
      async () => ({
        code: ["npx skills add acme/tools --skill pdf"],
        links: [],
      }),
      fetcher,
    );
    expect(offer).toEqual({
      from: "acme/tools",
      skills: [
        {
          description: "Fill PDF forms.",
          name: "pdf",
          source: "https://github.com/acme/tools/tree/HEAD/skills/pdf",
        },
      ],
    });
  });

  it("offers nothing for a page that only talks about skills", async () => {
    const fetcher = fakeFetch({});
    const offer = await skillOfferAt(
      "https://blog.example/what-are-skills",
      async () => ({ code: ["skills add value"], links: [] }),
      fetcher,
    );
    expect(offer).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("siteSkillsAt", () => {
  it("reads the discovery index, resolving each skill's address and digest", async () => {
    const fetcher = fakeFetch({
      "https://docs.example/.well-known/agent-skills/index.json":
        JSON.stringify({
          $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
          skills: [
            {
              description: "Take payments.",
              digest: "sha256:abc",
              name: "payments",
              type: "skill-md",
              url: "payments/SKILL.md",
            },
          ],
        }),
    });
    expect(await siteSkillsAt("https://docs.example/guide", fetcher)).toEqual({
      from: "docs.example",
      skills: [
        {
          description: "Take payments.",
          digest: "abc",
          name: "payments",
          source:
            "https://docs.example/.well-known/agent-skills/payments/SKILL.md",
        },
      ],
    });
  });

  it("falls back to the first draft's path and asks a site once", async () => {
    const fetcher = fakeFetch({
      "https://docs.example/.well-known/skills/index.json": JSON.stringify({
        skills: [{ description: "Take payments.", name: "payments" }],
      }),
    });
    const offer = await siteSkillsAt("https://docs.example/", fetcher);
    await siteSkillsAt("https://docs.example/other", fetcher);
    expect(offer?.skills[0]?.source).toBe(
      "https://docs.example/.well-known/skills/payments/SKILL.md",
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("asks nothing of a page over http", async () => {
    const fetcher = fakeFetch({});
    expect(await siteSkillsAt("http://docs.example/", fetcher)).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
