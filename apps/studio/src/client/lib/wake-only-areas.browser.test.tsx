import { beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { measureWakeOnlyAreas, wakeOnly } from "./wake-only-areas";

const told = vi.hoisted(() => ({
  areas: [] as { width: number; x: number }[][],
}));

vi.mock("@/client/lib/utils", async (original) => ({
  ...(await original<object>()),
  isMacOS: () => true,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: {
      noteWakeOnlyAreas: {
        call: ({ areas }: { areas: { width: number; x: number }[] }) => {
          told.areas.push(areas);
          return Promise.resolve();
        },
      },
    },
  }),
}));

const last = () => told.areas.at(-1);

beforeEach(() => {
  told.areas = [];
});

function Side({ left, visibility }: { left: number; visibility?: "hidden" }) {
  return (
    <div
      ref={wakeOnly}
      style={{
        height: 50,
        left,
        position: "fixed",
        top: 10,
        visibility,
        width: 100,
      }}
    />
  );
}

it("follows an element that moves or hides without resizing, and lets it go", async () => {
  const { rerender, unmount } = await render(<Side left={20} />);
  await vi.waitFor(() => {
    expect(last()).toEqual([{ height: 50, width: 100, x: 20, y: 10 }]);
  });

  await rerender(<Side left={220} />);
  measureWakeOnlyAreas();
  await Promise.resolve();
  expect(last()?.[0]?.x).toBe(220);

  await rerender(<Side left={220} visibility="hidden" />);
  measureWakeOnlyAreas();
  await Promise.resolve();
  expect(last()).toEqual([]);

  await rerender(<Side left={20} />);
  measureWakeOnlyAreas();
  await unmount();
  await Promise.resolve();
  expect(last()).toEqual([]);
});

it("covers the whole window while a dialog is open", async () => {
  const dialog = (open: boolean) => (
    <Dialog open={open}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Add a provider</DialogTitle>
      </DialogContent>
    </Dialog>
  );
  const { rerender } = await render(dialog(true));
  await vi.waitFor(() => {
    expect(last()?.[0]?.width).toBeGreaterThanOrEqual(innerWidth);
  });

  await rerender(dialog(false));
  await vi.waitFor(() => {
    expect(last()).toEqual([]);
  });
});
