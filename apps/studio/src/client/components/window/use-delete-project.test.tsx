import type { ToastKind, ToastOptions } from "@/client/lib/toast-list";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const { answers, shown } = vi.hoisted(() => ({
  answers: new Map<string, (input: unknown) => unknown>(),
  shown: [] as { data: ToastOptions | undefined; title: unknown }[],
}));

vi.mock("@/client/lib/toast-list", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/toast-list")>()),
  toastList: {
    dismiss: vi.fn(),
    show: (_kind: ToastKind, title: unknown, data?: ToastOptions) => {
      shown.push({ data, title });
      return shown.length;
    },
  },
}));

vi.mock("@/client/rpc/client", async () => {
  const answer = (route: string, input: unknown) => answers.get(route)?.(input);
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
      {},
      { call: answer, mutate: answer },
    ),
  };
});

const { lineText } = await import("@/client/lib/toast-list");
const { useDeleteProjectNow } = await import("./use-delete-project");

const CHATS = ["Lisbon", "Tokyo", "Oslo"].map((title) => ({
  id: ChatIdSchema.parse(`2026-12-03-${title.toLowerCase()}`),
  title,
}));

const refuse = () => {
  throw new Error("in use");
};

/** The toast whose title is `title`, once it shows, with its line as text. */
async function toastSaying(title: string) {
  const found = await waitFor(() => {
    const each = shown.find((one) => one.title === title);
    expect(shown.map((one) => one.title)).toContain(title);
    return each;
  });
  const line = found?.data?.line;
  return {
    action: found?.data?.action,
    description: found?.data?.description,
    line: line && lineText(line),
  };
}

function deleteTravel({ folderName }: { folderName?: string } = {}) {
  const client = new QueryClient();
  const { result } = renderHook(() => useDeleteProjectNow(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  result.current(
    { id: "travel", name: "Travel" },
    { chats: CHATS, folderName },
  );
}

beforeEach(() => {
  shown.length = 0;
  answers.clear();
  answers.set("workspace.projects.retire", () => null);
  answers.set("workspace.projects.restore", () => null);
});

it("names the first chat that would not delete, and how many more", async () => {
  answers.set("workspace.chats.delete", refuse);
  deleteTravel();
  expect(await toastSaying("Couldn’t delete 3 chats")).toMatchObject({
    line: "Lisbon and 2 more",
  });
});

it("says only what went, where the folder and a chat did not", async () => {
  answers.set("files.trashProjectFolder", refuse);
  answers.set("workspace.chats.delete", (input) =>
    JSON.stringify(input).includes("oslo") ? refuse() : null,
  );
  deleteTravel({ folderName: "Travel" });
  expect(
    (await toastSaying("Deleted “Travel” and 2 chats")).description,
  ).toBeUndefined();
});

it("says once which chats Undo could not put back", async () => {
  answers.set("workspace.chats.delete", () => null);
  answers.set("workspace.chats.putBack", (input) =>
    JSON.stringify(input).includes("lisbon") ? null : refuse(),
  );
  deleteTravel();
  const { action } = await toastSaying("Deleted “Travel” and 3 chats");
  if (typeof action !== "object" || action === null || !("onClick" in action)) {
    throw new Error("The toast has no Undo");
  }
  Reflect.apply(action.onClick, undefined, []);
  expect(await toastSaying("Couldn’t put 2 chats back")).toMatchObject({
    line: "Tokyo and 1 more",
  });
});
