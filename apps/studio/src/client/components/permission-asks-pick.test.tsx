import { noop } from "radashi";
import { renderWithProviders } from "@/tests/render";
import {
  ChatIdSchema,
  DeviceIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ReactNode } from "react";

import { installWindowStubs } from "../../tests/window-stubs";
import { PermissionAsksFoot } from "./permission-asks";

const calls = vi.hoisted(() => ({
  answer: vi.fn(),
  askSystem: vi.fn(),
  asks: [] as Record<string, unknown>[],
  choosePhotos: vi.fn(),
  declineAll: vi.fn(),
  dismiss: vi.fn(),
  showFilesPicker: vi.fn(),
}));

/** The calls the cards make, recorded rather than sent, and the pickers' answers. */
vi.mock("@/client/rpc/client", async () => {
  const mutation = (mutationFn: (input: unknown) => unknown) => ({
    mutationOptions: (options: object) => ({ ...options, mutationFn }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      mac: {
        appIcon: {
          queryOptions: () => ({
            queryFn: () => ({ url: null }),
            queryKey: ["app-icon"],
          }),
        },
        choosePhotos: { call: calls.choosePhotos },
      },
      personLocation: {
        askSystem: mutation(calls.askSystem),
        get: {
          queryOptions: () => ({
            queryFn: () => null,
            queryKey: ["person-location"],
          }),
        },
      },
      utils: { showFilesPicker: { call: calls.showFilesPicker } },
      workspace: {
        // The card names a folder in an app's iCloud container by its app.
        computer: {
          iCloudApp: {
            queryOptions: () => ({
              queryFn: () => null,
              queryKey: ["icloud-app"],
            }),
          },
        },
        chats: {
          live: {
            asks: {
              experimental_liveOptions: () => ({
                queryFn: () => calls.asks,
                queryKey: ["asks"],
              }),
            },
          },
        },
        permissions: {
          answer: mutation((input) => {
            calls.answer(input);
            return Promise.resolve();
          }),
          declineAll: mutation((input) => {
            calls.declineAll(input);
            return Promise.resolve();
          }),
          dismiss: mutation((input) => {
            calls.dismiss(input);
            return Promise.resolve();
          }),
          retry: mutation(() => Promise.resolve()),
        },
      },
    }),
  };
});

// The folder's row reads the computer's places, which these cards do not
// need; it draws only what the card puts at its end.
vi.mock("@/client/components/folder-row", () => ({
  OUTLINED_ROW_CLASS: "",
  FolderRow: ({ end }: { end?: ReactNode }) => end,
}));

const chatId = ChatIdSchema.parse("test-chat");
const FOLDER = "/Users/someone/Documents";

function pickAsk({
  here = true,
  id = "pick-0",
  of = "files",
  what = "your signed lease",
}: {
  here?: boolean;
  id?: string;
  of?: "files" | "photos";
  what?: string;
} = {}) {
  return {
    askedAt: new Date(0),
    askers: [{ at: new Date(0), sessionId: StoreId.newSessionId() }],
    computer: "Office Mac",
    device: DeviceIdSchema.parse("dev_MAC00000"),
    here,
    id,
    kind: "pick",
    messageId: StoreId.newMessageId(),
    of,
    partId: StoreId.newPartId(),
    what,
  };
}

function folderAsk() {
  return {
    answerable: true,
    askedAt: new Date(0),
    askers: [
      {
        at: new Date(0),
        reason: "To find last year's price sheet.",
        sessionId: StoreId.newSessionId(),
      },
    ],
    computer: "Office Mac",
    device: DeviceIdSchema.parse("dev_MAC00000"),
    here: true,
    id: "folder-0",
    kind: "folder",
    status: "open",
    target: FOLDER,
  };
}

function show(asks: Record<string, unknown>[]) {
  calls.asks.length = 0;
  calls.asks.push(...asks);
  const sendPicked = vi.fn(() => Promise.resolve());
  renderWithProviders(
    <PermissionAsksFoot chatId={chatId} sendPicked={sendPicked} />,
  );
  return { sendPicked };
}

beforeEach(() => {
  for (const mock of [
    calls.answer,
    calls.choosePhotos,
    calls.declineAll,
    calls.dismiss,
    calls.showFilesPicker,
  ]) {
    mock.mockReset();
  }
});

afterEach(installWindowStubs);

describe("a card asking to choose files", () => {
  it("opens the open panel and sends what was chosen as the card's", async () => {
    const picked = {
      filename: "Lease.pdf",
      mimeType: "application/pdf",
      path: "/Users/someone/Lease.pdf",
      size: 9,
    };
    calls.showFilesPicker.mockResolvedValue([picked]);
    const { sendPicked } = show([pickAsk()]);

    expect(await screen.findByText("Choose your signed lease")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Choose files…" }));

    await vi.waitFor(() => {
      expect(sendPicked).toHaveBeenCalledWith({
        files: [picked],
        picked: { ask: "pick-0", card: "pick", of: "files" },
      });
    });
    expect(calls.showFilesPicker).toHaveBeenCalledWith({
      message: "Choose your signed lease",
    });
  });

  it("sends nothing when the panel is canceled", async () => {
    calls.showFilesPicker.mockResolvedValue([]);
    const { sendPicked } = show([pickAsk()]);

    fireEvent.click(
      await screen.findByRole("button", { name: "Choose files…" }),
    );

    await vi.waitFor(() => {
      expect(calls.showFilesPicker).toHaveBeenCalled();
    });
    expect(sendPicked).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Choose files…" })).toBeDefined();
  });

  it("opens the Photos picker for photos and sends them by path", async () => {
    const receipt = {
      filename: "Receipt.jpg",
      mimeType: "image/jpeg",
      path: "/tmp/instrument-photos/pick-1/Receipt.jpg",
      size: 2,
    };
    calls.choosePhotos.mockResolvedValue([receipt]);
    const { sendPicked } = show([
      pickAsk({ of: "photos", what: "the receipt photo" }),
    ]);

    fireEvent.click(
      await screen.findByRole("button", { name: "Choose photos…" }),
    );

    await vi.waitFor(() => {
      expect(sendPicked).toHaveBeenCalledWith({
        files: [receipt],
        picked: { ask: "pick-0", card: "pick", of: "photos" },
      });
    });
  });

  it("skips the card as a Stop would", async () => {
    show([pickAsk()]);

    fireEvent.click(await screen.findByRole("button", { name: "Skip" }));

    await vi.waitFor(() => {
      expect(calls.dismiss).toHaveBeenCalledWith({
        askId: "pick-0",
        id: chatId,
      });
    });
  });

  it("has no picker on another computer, and says which one", async () => {
    show([pickAsk({ here: false })]);

    expect(
      await screen.findByText("You can choose files on Office Mac."),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Choose files…" })).toBeNull();
    expect(screen.getByRole("button", { name: "Skip" })).toBeDefined();
  });

  it("skips every card at once over a stack of them", async () => {
    show([pickAsk(), pickAsk({ id: "pick-1", what: "the old lease" })]);

    expect(await screen.findByText("1 of 2")).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Don’t allow any" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Skip all" }));

    await vi.waitFor(() => {
      expect(calls.declineAll).toHaveBeenCalledWith({ id: chatId });
    });
  });
});

describe("a folder's card", () => {
  it("chooses files from the folder in place of opening it", async () => {
    const picked = {
      filename: "Prices 2025.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      path: `${FOLDER}/Prices 2025.xlsx`,
      size: 12,
    };
    calls.showFilesPicker.mockResolvedValue([picked]);
    const { sendPicked } = show([folderAsk()]);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Limit access to “Documents”…",
      }),
    );

    await vi.waitFor(() => {
      expect(sendPicked).toHaveBeenCalledWith({
        files: [picked],
        picked: { ask: "folder-0", card: "folder", of: "files" },
      });
    });
    expect(calls.showFilesPicker).toHaveBeenCalledWith({
      message: "Choose files from “Documents”",
      startingAt: FOLDER,
    });
  });

  it("offers no files to choose where nothing can send them", async () => {
    calls.asks.length = 0;
    calls.asks.push(folderAsk());
    renderWithProviders(<PermissionAsksFoot chatId={chatId} />);

    expect(await screen.findByRole("button", { name: "Allow" })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Limit access/ })).toBeNull();
  });

  // Files chosen go to the chat's own conversation, which would leave the
  // task waiting on the card with nothing.
  it("offers no files to choose on a card a task waits on", async () => {
    show([{ ...folderAsk(), byTask: true }]);

    expect(await screen.findByRole("button", { name: "Allow" })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Limit access/ })).toBeNull();
  });
});

describe("a card asking for one file in the home folder", () => {
  const fileAsk = {
    ...folderAsk(),
    file: true,
    id: "file-0",
    target: "/Users/someone/notes.txt",
  };

  it("asks to change the file, with the whole home folder in the box", async () => {
    show([fileAsk]);

    expect(
      await screen.findByText("Can Instrument change this file?"),
    ).toBeDefined();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Don’t allow", "Allow"]);

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Allow the whole home folder" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));

    await vi.waitFor(() => {
      expect(calls.answer).toHaveBeenCalledWith({
        askId: "file-0",
        decision: "allowed",
        home: true,
        id: chatId,
      });
    });
  });
});

describe("a yes to the exact location", () => {
  it.each(["is answered", "fails"])(
    "is sent once macOS's own prompt %s",
    async (how) => {
      let answered: () => void = noop;
      let failed: (error: Error) => void = noop;
      calls.askSystem.mockReset().mockReturnValue(
        new Promise<void>((resolve, reject) => {
          answered = resolve;
          failed = reject;
        }),
      );
      show([
        {
          ...folderAsk(),
          exact: true,
          kind: "location",
          target: "your location",
        },
      ]);
      fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
      await vi.waitFor(() => {
        expect(calls.askSystem).toHaveBeenCalledOnce();
      });
      expect(calls.answer).not.toHaveBeenCalled();
      if (how === "fails") {
        failed(new Error("no module"));
      } else {
        answered();
      }
      await vi.waitFor(() => {
        expect(calls.answer).toHaveBeenCalledWith({
          askId: "folder-0",
          decision: "allowed",
          id: chatId,
        });
      });
    },
  );
});

describe("a folder's remember box", () => {
  it.each([
    ["Allow", false, { decision: "allowed" }],
    ["Allow", true, { decision: "always" }],
    ["Don’t allow", false, { decision: "declined" }],
    ["Don’t allow", true, { decision: "declined", never: true }],
  ])("answers %s with the box checked: %s", async (button, checked, sent) => {
    show([folderAsk()]);

    const box = await screen.findByRole("checkbox", {
      name: "Remember for every chat",
    });
    if (checked) {
      fireEvent.click(box);
    }
    fireEvent.click(screen.getByRole("button", { name: button }));

    await vi.waitFor(() => {
      expect(calls.answer).toHaveBeenCalledWith({
        askId: "folder-0",
        id: chatId,
        ...sent,
      });
    });
  });

  it("says how many other chats allowed the folder", async () => {
    show([{ ...folderAsk(), otherChatsAllowed: 3 }]);

    expect(await screen.findByText("Allowed in 3 other chats")).toBeDefined();
  });

  it("is left off a folder of sign-ins", async () => {
    show([
      { ...folderAsk(), holdsSignIns: true, target: "/Users/sam/.railway" },
    ]);

    expect(await screen.findByRole("button", { name: "Allow" })).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
