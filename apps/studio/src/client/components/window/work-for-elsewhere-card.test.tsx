import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { WorkForElsewhereCard } from "./work-for-elsewhere-card";

const served = vi.hoisted(() => ({ work: [] as object[] }));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.devices.workHere" ? served.work : undefined,
    },
  ),
}));
vi.mock("@/client/hooks/use-screen-link", () => ({
  useScreenLink: () => ({}),
}));

const sent = (n: number, from: string, kind = "task") => ({
  chatId: `chat-${n}`,
  from,
  kind,
  sessionId: `ses_${n}`,
  title: `Task number ${n}`,
});

it("folds three into one row that counts each kind and names every sender and unfolds to them", async () => {
  served.work = [
    sent(1, "iPhone", "turn"),
    sent(2, "Mac mini"),
    sent(3, "Mac Studio"),
  ];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkForElsewhereCard />
    </QueryClientProvider>,
  );

  const folded = await screen.findByRole("button", {
    name: /1 chat and 2 tasks/,
  });
  expect(folded.textContent).toContain(
    "Sent from iPhone, Mac mini and Mac Studio",
  );
  expect(screen.queryByText("Task number 2")).toBeNull();

  fireEvent.click(folded);
  expect(screen.getByText("Task number 2")).toBeTruthy();
});
