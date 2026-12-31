import { projectDetailsModalAtom } from "@/client/atoms/project-details-modal";
import { rpcClient } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { ProjectDetailsModal } from "./project-details-modal";

/** The project's name as the workspace has it now, and what its answer waits for. */
const workspace = vi.hoisted(
  (): { isReady: Promise<undefined> | undefined; name: string } => ({
    isReady: undefined,
    name: "Garden",
  }),
);

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: async (route) => {
        if (route !== "workspace.projects.get") {
          return undefined;
        }
        await workspace.isReady;
        return { created: new Date(1), id: "garden", name: workspace.name };
      },
    },
  ),
}));

beforeEach(() => {
  workspace.isReady = undefined;
  workspace.name = "Garden";
});

const PROJECT_READS = rpcClient.workspace.projects.get.key();

function nameField() {
  return screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
}

it("opens with a project's name as it is now, after a rename in another window", async () => {
  const { queryClient, store } = renderWithProviders(<ProjectDetailsModal />);
  // Read once before the rename, and stale since, as nothing shows it.
  await queryClient.fetchQuery(
    rpcClient.workspace.projects.get.queryOptions({
      input: { projectId: "garden" },
    }),
  );
  workspace.name = "Vegetable garden";
  await queryClient.invalidateQueries({ queryKey: PROJECT_READS });

  act(() => {
    store.set(projectDetailsModalAtom, { projectId: "garden" });
  });
  expect((await nameField()).value).toBe("Vegetable garden");
});

it("leaves the name being typed as another window renames the project", async () => {
  const { queryClient, store } = renderWithProviders(<ProjectDetailsModal />);
  act(() => {
    store.set(projectDetailsModalAtom, { projectId: "garden" });
  });
  const field = await nameField();
  fireEvent.change(field, { target: { value: "Roses" } });

  workspace.name = "Vegetable garden";
  let answer: (value: undefined) => void = () => undefined;
  workspace.isReady = new Promise((resolve) => {
    answer = resolve;
  });
  await act(async () => {
    void queryClient.invalidateQueries({ queryKey: PROJECT_READS });
    // The query tells the sheet it is reading a turn later.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(queryClient.isFetching({ queryKey: PROJECT_READS })).toBe(1);
  expect(field.isConnected).toBe(true);

  answer(undefined);
  await waitFor(() => {
    expect(queryClient.isFetching({ queryKey: PROJECT_READS })).toBe(0);
  });
  expect(field.isConnected).toBe(true);
  expect(field.value).toBe("Roses");
});
