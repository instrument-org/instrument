import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { ProjectDialog } from "./project-dialog";

vi.mock("@/client/rpc/client", async () => {
  const { skipToken } = await import("@tanstack/react-query");
  const query = (name: string) => ({
    queryOptions: () => ({ queryFn: skipToken, queryKey: [name] }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      workspace: {
        computer: { iCloudApp: query("iCloudApp"), places: query("places") },
        storage: { location: query("location") },
      },
    }),
  };
});
vi.mock("./emoji-set", () => ({ useEmojiSet: () => [] }));
vi.mock("./emoji-suggestions", () => ({
  useEmojiSuggestions: () => ({ suggestions: [] }),
}));
vi.mock("@/client/components/window/folder-mark", () => ({
  FolderMark: () => null,
}));

it("stays open, with nothing made, while a word of its name is being composed", () => {
  const onCreate = vi.fn(() => Promise.resolve());
  const onOpenChange = vi.fn();
  renderWithProviders(
    <ProjectDialog
      mode="create"
      onCreate={onCreate}
      onOpenChange={onOpenChange}
      open
      otherNames={[]}
    />,
  );
  const field = screen.getByPlaceholderText("Project name");
  fireEvent.keyDown(field, { isComposing: true, key: "Escape", keyCode: 229 });
  expect(onOpenChange).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "にわ" } });
  fireEvent.keyDown(field, { isComposing: true, key: "Enter", keyCode: 229 });
  expect(onCreate).not.toHaveBeenCalled();
});
