import { type RPCOutput } from "@/client/rpc/client";
import { renderInBrowser } from "@/tests/render-browser";
import { transcriptRecords } from "@/tests/transcript-records";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { expect, it, vi } from "vitest";

import { TranscriptSurfaceContext } from "./surface";
import { TaskCardRow } from "./task-card";
import { TranscriptRecordsContext } from "./transcript-data";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

// The card's button is its words, reaching over the whole box by a stretched
// box of its own, which only a real layout can show Stop is clear of.
it("opens the task from the box's edge and its time, and stops it from Stop", async () => {
  const sessionId = StoreId.newSessionId();
  const startedAt = new Date(Date.now() - 24_000);
  const task: RPCOutput["workspace"]["chats"]["tasks"][number] = {
    chatId: ChatIdSchema.parse("pricing-chat"),
    createdAt: startedAt,
    handle: "t1",
    id: sessionId,
    slices: [{ endedAt: new Date(), from: StoreId.newMessageId(), startedAt }],
    status: { kind: "running", line: "Reading 2025 plans" },
    step: "Reading 2025 plans",
    stoppable: true,
    title: "Pricing",
    updatedAt: startedAt,
    working: true,
  };
  const onOpenTask = vi.fn();
  const onStopTask = vi.fn();
  const screen = await renderInBrowser(
    <TranscriptSurfaceContext
      value={{
        onOpenFile: vi.fn(),
        onOpenTask,
        onOpenUrl: vi.fn(),
        onStopCommand: vi.fn(),
        onStopTask,
        PagePicture: () => null,
      }}
    >
      <TranscriptRecordsContext value={transcriptRecords({ tasks: [task] })}>
        <div style={{ width: 360 }}>
          <TaskCardRow sessionId={sessionId} startedAt={startedAt} />
        </div>
      </TranscriptRecordsContext>
    </TranscriptSurfaceContext>,
  );
  const stop = screen.getByRole("button", { name: "Stop this task" });
  await expect.element(stop).toBeInTheDocument();
  const press = (x: number, y: number) => {
    document
      .elementFromPoint(x, y)
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  };
  const at = (element: Element | null | undefined) => {
    const { left, top, width, height } =
      element?.getBoundingClientRect() ?? new DOMRect();
    return { x: left + width / 2, y: top + height / 2 };
  };

  const box = screen.container.querySelector(".chat-box");
  const { left, top } = box?.getBoundingClientRect() ?? new DOMRect();
  press(left + 4, top + 4);
  const time = at(stop.element().nextElementSibling);
  press(time.x, time.y);
  expect(onOpenTask).toHaveBeenCalledTimes(2);
  expect(onStopTask).not.toHaveBeenCalled();

  // Under the pointer, as a person presses it: it shows only then.
  await stop.click({ timeout: 2000 });
  expect(onStopTask).toHaveBeenCalledExactlyOnceWith(sessionId);
  expect(onOpenTask).toHaveBeenCalledTimes(2);
});
