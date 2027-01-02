import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { StorageWorkspaces } from "./storage-workspaces";

vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => true,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}),
}));

it("keeps the caret in a new workspace's name when a color is clicked", async () => {
  await renderInBrowser(<StorageWorkspaces />);
  await userEvent.click(page.getByRole("button", { name: "New workspace" }));
  const name = page.getByRole("textbox", { name: "Name" });
  await expect.element(name).toHaveFocus();
  await userEvent.click(page.getByRole("button", { name: "green" }));
  await userEvent.keyboard("Test bench");
  await expect.element(name).toHaveValue("Test bench");
});
