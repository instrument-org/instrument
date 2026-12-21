import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SkillList } from "./skill-list";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.skill.list"
          ? [
              {
                aliases: [],
                description: "",
                editable: true,
                id: "workspace:tidy-notes",
                modelInvocable: true,
                name: "tidy-notes",
                notDownloaded: true,
                path: "/w/Skills/tidy-notes",
                qualifiedName: "workspace:tidy-notes",
                source: "workspace",
                title: "tidy-notes",
                userInvocable: true,
              },
            ]
          : null,
    },
  ),
}));

describe("SkillList", () => {
  it("says a skill whose SKILL.md is still downloading is downloading", async () => {
    renderWithProviders(
      <SkillList empty={null} menu={() => null} onOpen={() => {}} />,
    );
    expect(await screen.findByText("Downloading…")).toBeTruthy();
  });
});
