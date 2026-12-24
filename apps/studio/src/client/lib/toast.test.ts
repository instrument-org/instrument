import { beforeEach, expect, it, vi } from "vitest";

import type { ToastKind, ToastOptions } from "./toast-list";

const calls: { kind: ToastKind; data: ToastOptions | undefined }[] = [];

vi.mock("./toast-list", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toastList: {
    dismiss: vi.fn(),
    show: (kind: ToastKind, _: unknown, data?: ToastOptions) => {
      calls.push({ data, kind });
      return 1;
    },
  },
}));

const logged: unknown[][] = [];
vi.mock("./logger", () => ({
  logger: { error: (...args: unknown[]) => logged.push(args) },
}));

const recorded: unknown[] = [];
vi.mock("./actions", () => ({
  recordWindowAction: (action: unknown) => recorded.push(action),
}));

const { setToastDeveloperMode, spokenMessage, toast } = await import("./toast");
const { ORPCError } = await import("@orpc/client");

const action = { label: "Show", onClick: () => {} };

it("picks how long a toast stays from what it carries", () => {
  const cases: [string, () => unknown][] = [
    ["title only", () => toast.success("Saved the log")],
    [
      "description",
      () => toast.message("Merged", { description: "Both kept." }),
    ],
    ["action", () => toast.success("Downloaded", { action })],
    ["error", () => toast.error("Couldn't save the log")],
    ["error with action", () => toast.error("Couldn't install", { action })],
    ["plain call", () => toast("Copied the question")],
    [
      "caller's own duration",
      () => toast.error("Signed out", { duration: 3000 }),
    ],
  ];
  const rows = cases.map(([name, show]) => {
    calls.length = 0;
    show();
    return `${name}: ${calls.map((c) => `${c.kind} ${String(c.data?.duration)}`).join()}`;
  });
  expect(rows).toMatchInlineSnapshot(`
    [
      "title only: success 4000",
      "description: default 6000",
      "action: success 8000",
      "error: error 8000",
      "error with action: error 8000",
      "plain call: default 4000",
      "caller's own duration: error 3000",
    ]
  `);
});

beforeEach(() => {
  calls.length = 0;
  logged.length = 0;
  setToastDeveloperMode(false);
});

it("replaces an error showing with the same title rather than stacking it", () => {
  toast.error("Couldn't save your changes");
  toast.error("Couldn't save your changes");
  toast.error("Couldn't save the log", { id: "log" });
  expect(calls.map((c) => c.data?.id)).toEqual([
    "Couldn't save your changes",
    "Couldn't save your changes",
    "log",
  ]);
});

it("keeps the same error about two files apart, each recorded by name", () => {
  recorded.length = 0;
  toast.error("Couldn’t copy the file", { line: { text: "a.pdf" } });
  toast.error("Couldn’t copy the file", {
    description: "The disk is full.",
    line: { after: "and 2 more", text: "b.pdf" },
  });
  expect(new Set(calls.map((c) => c.data?.id)).size).toBe(2);
  expect(recorded).toEqual([
    { kind: "error", message: "Couldn’t copy the file: a.pdf" },
    {
      kind: "error",
      message: "Couldn’t copy the file: b.pdf and 2 more. The disk is full.",
    },
  ]);
});

it("keeps an error's cause off the toast and in the log", () => {
  const cause = new Error("ENOENT: no such file or directory");
  toast.error("Couldn't open the file", { cause });
  expect(calls[0]?.data?.description).toBeUndefined();
  expect(calls[0]?.data).not.toHaveProperty("cause");
  expect(logged).toEqual([["Couldn't open the file", cause]]);
});

it("shows an error's cause in developer mode, after the caller's words", () => {
  setToastDeveloperMode(true);
  toast.error("Couldn't delete the chat", {
    cause: new Error("EBUSY"),
    description: "Close anything using its folders.",
  });
  expect(JSON.stringify(calls[0]?.data?.description)).toContain("EBUSY");
  expect(JSON.stringify(calls[0]?.data?.description)).toContain(
    "Close anything using its folders.",
  );
});

it("says a spoken reason once in developer mode, not again as the cause", () => {
  setToastDeveloperMode(true);
  const refused = new ORPCError("CANNOT_UNDO", {
    message: "Something named “report.txt” is already there.",
  });
  toast.error("Couldn't undo that", {
    cause: refused,
    description: spokenMessage(refused, ["CANNOT_UNDO"]),
  });
  expect(calls[0]?.data?.description).toBe(
    "Something named “report.txt” is already there.",
  );
});

it("shows developer toasts only in developer mode, marked", () => {
  toast.dev("Switch canceled");
  expect(calls).toEqual([]);
  setToastDeveloperMode(true);
  toast.dev("Switch canceled");
  expect(calls[0]?.data?.icon).toBeDefined();
  expect(calls[0]?.data?.classNames?.toast).toContain("ring-dev");
});

it("passes an error's message through only for the codes named", () => {
  const inUse = new ORPCError("NAME_IN_USE", {
    message: "Something with that name is already there",
  });
  expect(spokenMessage(inUse, ["NAME_IN_USE"])).toBe(
    "Something with that name is already there",
  );
  expect(spokenMessage(inUse, ["NAME_INVALID"])).toBeUndefined();
  expect(spokenMessage(new Error("raw"), ["NAME_IN_USE"])).toBeUndefined();
});
