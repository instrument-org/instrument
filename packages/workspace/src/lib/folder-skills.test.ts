import { describe, expect, it } from "vitest";

import { AbsolutePathSchema } from "../schemas/paths";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { folderSkillsData } from "./folder-skills";
import { type SkillInfo } from "./skills";
import { stateNotes } from "./state-notes";

function folderSkill(
  folder: string,
  name: string,
  description = "Does a thing.",
): SkillInfo {
  return {
    aliases: [`${folder}:${name}`],
    compatibility: undefined,
    content: "",
    description,
    id: `${folder}:${name}`,
    modelInvocable: true,
    name,
    qualifiedName: name,
    skillDir: AbsolutePathSchema.parse(
      `/code/${folder}/.agents/skills/${name}`,
    ),
    source: "folder",
    sourceId: folder,
    title: name,
    userInvocable: true,
  };
}

function part(
  data: ReturnType<typeof folderSkillsData>,
): SessionMessagePart.DataPart {
  return {
    data,
    metadata: {
      createdAt: new Date(0),
      id: StoreId.newPartId(),
      messageId: StoreId.newMessageId(),
      sessionId: StoreId.newSessionId(),
    },
    type: "data-folderSkills",
  };
}

describe("folderSkillsData", () => {
  it("keeps a folder with many skills within the budget and says where the rest are", () => {
    const many = Array.from({ length: 300 }, (_, index) =>
      folderSkill(
        "big",
        `skill-${String(index).padStart(3, "0")}`,
        "x".repeat(200),
      ),
    );
    const data = folderSkillsData([
      folderSkill("app", "friend-invite"),
      ...many,
    ]);
    const note = stateNotes()(part(data)) ?? "";

    expect(note.length).toBeLessThan(9000);
    expect(data.skills.length).toBeLessThan(301);
    expect(data.more).toEqual([
      { count: 301 - data.skills.length, folder: "/code/big/.agents/skills" },
    ]);
    expect(note).toContain("`/code/big/.agents/skills/`");
  });

  it("leaves out a skill its author kept from the model", () => {
    expect(
      folderSkillsData([
        folderSkill("app", "friend-invite"),
        { ...folderSkill("app", "manual"), modelInvocable: false },
      ]),
    ).toEqual({
      skills: [{ description: "Does a thing.", name: "app:friend-invite" }],
    });
  });
});

describe("the folder skills note", () => {
  // A snapshot so review shows a change to what the model reads.
  it("lists the skills in the catalog's markup, and is told again only when they change", () => {
    const say = stateNotes();
    const one = folderSkillsData([
      folderSkill("app", "friend-invite", "Invites a friend <by email>."),
    ]);

    expect(say(part(one))).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Skills in this chat's folders (its project's and the ones attached), beside the ones listed at its start. Load one with \`load_skill\` by the exact name shown.

      <available_skills>
        <skill name="app:friend-invite">Invites a friend &lt;by email&gt;.</skill>
      </available_skills>
      </instrument-system-note>"
    `);
    expect(say(part(one))).toBeUndefined();
    expect(say(part(folderSkillsData([])))).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      This chat's folders have no skills now.
      </instrument-system-note>"
    `);
  });
});
