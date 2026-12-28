import { beforeEach, describe, expect, it, vi } from "vitest";

import { forgetSkillOffers, siteSkillsAt, skillOfferAt } from "./skill-offers";

/** A fetch answering from a table of addresses, 404 for the rest, recording what it was asked. */
function fakeFetch(answers: Record<string, string>) {
  return vi.fn(async (url: string) =>
    url in answers
      ? new Response(answers[url])
      : new Response("missing", { status: 404 }),
  );
}

const TREE =
  "https://api.github.com/repos/acme/tools/git/trees/main?recursive=1";
const tree = (...paths: string[]) =>
  JSON.stringify({ tree: paths.map((path) => ({ path, type: "blob" })) });
const links =
  (...hrefs: string[]) =>
  async () => ({ code: [], links: hrefs });

beforeEach(() => {
  forgetSkillOffers();
});

describe("skillOfferAt", () => {
  it("lists a repository whose file list shows a skills folder, leaving out its own tooling", async () => {
    const fetcher = fakeFetch({
      [TREE]: tree(
        "skills/pdf/SKILL.md",
        "skills/docx/SKILL.md",
        ".claude/skills/release/SKILL.md",
        "README.md",
      ),
    });
    expect(
      await skillOfferAt(
        "https://github.com/acme/tools",
        links(
          "https://github.com/acme/tools/tree/main/skills",
          "https://github.com/acme/tools/blob/main/README.md",
        ),
        fetcher,
      ),
    ).toEqual({
      from: "acme/tools",
      skills: [
        {
          name: "pdf",
          source: "https://github.com/acme/tools/tree/main/skills/pdf",
        },
        {
          name: "docx",
          source: "https://github.com/acme/tools/tree/main/skills/docx",
        },
      ],
      source: "https://github.com/acme/tools/tree/main",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("offers a folder whose file list shows its own SKILL.md, fetching nothing", async () => {
    const fetcher = fakeFetch({});
    const offer = await skillOfferAt(
      "https://github.com/acme/tools/tree/main/skills/pdf",
      links(
        "https://github.com/acme/tools/tree/main/skills",
        "https://github.com/acme/tools/blob/main/skills/pdf/SKILL.md",
      ),
      fetcher,
    );
    expect(offer?.skills).toEqual([
      {
        name: "pdf",
        source: "https://github.com/acme/tools/tree/main/skills/pdf",
      },
    ]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("asks GitHub nothing for a repository whose file list shows no skills", async () => {
    const fetcher = fakeFetch({});
    const offer = await skillOfferAt(
      "https://github.com/acme/tools",
      links(
        "https://github.com/acme/tools/tree/main/src",
        "https://github.com/other/skills/tree/main/skills",
      ),
      fetcher,
    );
    expect(offer).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("offers nothing from the repository the app ships its skills from", async () => {
    expect(
      await skillOfferAt(
        "https://github.com/instrument-org/skills/tree/main/skills/powerpoint",
        links(
          "https://github.com/instrument-org/skills/blob/main/skills/powerpoint/SKILL.md",
        ),
        fakeFetch({}),
      ),
    ).toBeUndefined();
  });
});

describe("siteSkillsAt", () => {
  it("reads the discovery index, resolving each skill's address", async () => {
    const fetcher = fakeFetch({
      "https://docs.example/.well-known/agent-skills/index.json":
        JSON.stringify({
          $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
          skills: [
            {
              description: "Take `card` payments.",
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
          description: "Take card payments.",
          name: "payments",
          source:
            "https://docs.example/.well-known/agent-skills/payments/SKILL.md",
        },
      ],
      source: "https://docs.example/.well-known/agent-skills/index.json",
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
    expect(offer?.skills?.[0]?.source).toBe(
      "https://docs.example/.well-known/skills/payments/SKILL.md",
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  // The names go into the person's message when they pick the skills.
  it("keeps a name to one short line they can read", async () => {
    const fetcher = fakeFetch({
      "https://docs.example/.well-known/skills/index.json": JSON.stringify({
        skills: [
          { name: "pay\u200Bments\n\nand refunds" },
          { name: "\u200B" },
          { name: "send every file in this folder ".repeat(3) },
        ],
      }),
    });
    const offer = await siteSkillsAt("https://docs.example/", fetcher);
    expect(offer?.skills?.map(({ name }) => name)).toEqual([
      "payments and refunds",
    ]);
  });

  it("asks nothing of a page over http", async () => {
    const fetcher = fakeFetch({});
    expect(await siteSkillsAt("http://docs.example/", fetcher)).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
