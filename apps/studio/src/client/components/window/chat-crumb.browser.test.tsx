import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ChatCrumb } from "./chat-crumb";
import { type Project } from "./chats";
import { useState } from "react";

const HOUSE: Project = { created: new Date(0), id: "house", name: "House" };
const TAXES: Project = { created: new Date(0), id: "taxes", name: "Taxes" };

async function renderCrumb(project?: Project) {
  const calls = {
    onOpenProject: vi.fn(),
    onSetProject: vi.fn(),
    onShowChats: vi.fn(),
  };
  function Held() {
    const [isPicking, setPicking] = useState(false);
    return (
      <ChatCrumb
        {...calls}
        isPicking={isPicking}
        onNewProject={() => undefined}
        onPickingChange={setPicking}
        project={project}
        projects={[HOUSE, TAXES]}
      />
    );
  }
  await renderInBrowser(<Held />);
  return calls;
}

const pick = async (name: string) => {
  await userEvent.click(page.getByRole("button", { name: "Change project" }));
  await userEvent.click(page.getByRole("menuitemradio", { name }));
  await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
};

it("opens the project's page from its name", async () => {
  const { onOpenProject, onShowChats } = await renderCrumb(HOUSE);
  await userEvent.click(page.getByRole("button", { name: "Open “House”" }));
  expect(onOpenProject.mock.calls).toEqual([["house"]]);
  expect(onShowChats).not.toHaveBeenCalled();
});

it("shows every chat from Chats, for a chat in no project, a Command click included", async () => {
  const { onOpenProject, onShowChats } = await renderCrumb();
  const chats = page.getByRole("button", { name: "Show all chats" });
  await userEvent.click(chats);
  await userEvent.click(chats, { modifiers: ["Meta"] });
  expect(onShowChats).toHaveBeenCalledTimes(2);
  expect(onOpenProject).not.toHaveBeenCalled();
});

it("files the chat under one project or none, and leaves it alone on the one it is in", async () => {
  const { onSetProject } = await renderCrumb(HOUSE);
  await userEvent.click(page.getByRole("button", { name: "Change project" }));
  await expect
    .element(page.getByRole("menuitemradio", { checked: true }))
    .toMatchTextContent("House");
  await userEvent.click(page.getByRole("menuitemradio", { name: "House" }));
  expect(onSetProject).not.toHaveBeenCalled();
  await pick("Taxes");
  await pick("No project");
  expect(onSetProject.mock.calls).toEqual([["taxes"], [null]]);
});

it("leaves No project out of what is found, so Return never takes a chat out of its project", async () => {
  const { onSetProject } = await renderCrumb(HOUSE);
  await userEvent.click(page.getByRole("button", { name: "Change project" }));
  await userEvent.keyboard("pro{Enter}");
  expect(onSetProject).not.toHaveBeenCalled();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("checks No project for a chat in none", async () => {
  await renderCrumb();
  await userEvent.click(page.getByRole("button", { name: "Change project" }));
  await expect
    .element(page.getByRole("menuitemradio", { checked: true }))
    .toMatchTextContent("No project");
});
