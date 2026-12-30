import { rpcClient } from "@/client/rpc/client";
import {
  ChatIdSchema,
  DeviceIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { renderWithProviders } from "../../tests/render";
import { installWindowStubs } from "../../tests/window-stubs";
import { type WindowTab } from "@/shared/window/window-tab";

import { focusDockedCard } from "./composer-dock";
import { PermissionAnswerNote, PermissionAsksFoot } from "./permission-asks";
import { selectedTabIn } from "@/shared/window/tab-model";
import { seedWindowTabsAtom, windowTabsAtom } from "./window/window-tabs";

const chatId = ChatIdSchema.parse("test-chat");

const device = DeviceIdSchema.parse("dev_MAC00000");

function showAsks(
  asks: {
    /** About macOS's Automation permission for the app. */
    automation?: true;
    /** Set for a card another computer raised, which this one shows. */
    elsewhere?: {
      answerable: boolean;
      answered?: { by: string; decision: "allowed"; taken: boolean };
    };
    kind?: "admin" | "app" | "folder";
    reason?: string;
    status?:
      | "admin-prompt"
      | "macos-asking"
      | "macos-private"
      | "macos-refused"
      | "open";
    target: string;
  }[],
) {
  const { queryClient } = renderWithProviders(
    <PermissionAsksFoot chatId={chatId} />,
  );
  queryClient.setQueryData(
    rpcClient.workspace.chats.live.asks.experimental_liveOptions({
      input: { id: chatId },
    }).queryKey,
    asks.map(
      (
        {
          automation,
          elsewhere,
          kind = "folder",
          reason,
          status = "open",
          target,
        },
        index,
      ) => ({
        answerable: elsewhere?.answerable ?? true,
        ...(automation && { automation }),
        ...(elsewhere?.answered && { answered: elsewhere.answered }),
        askedAt: new Date(index),
        askers: [
          {
            at: new Date(index),
            sessionId: StoreId.newSessionId(),
            ...(reason && { reason }),
          },
        ],
        computer: "Studio Mac",
        device,
        here: elsewhere === undefined,
        id: `ask-${index}`,
        kind,
        status,
        target,
      }),
    ),
  );
}

afterEach(installWindowStubs);

describe("PermissionAsksFoot", () => {
  it.each([
    ["/Users/sam/Desktop", "Desktop", "sam › Desktop"],
    // A backslash is a character a name can hold on a Mac or Linux.
    ["/Users/sam/Documents/a\\b", "a\\b", "sam › Documents › a\\b"],
    ["D:\\Projects\\Clients", "Clients", "D: › Projects › Clients"],
  ])(
    "names %s as %s over its path from the home folder's name",
    async (target, name, shown) => {
      showAsks([{ target }]);

      const path = await screen.findByLabelText(shown);
      expect(path.previousElementSibling?.textContent).toBe(name);
    },
  );

  it("asks about an app by its name, with no path", async () => {
    showAsks([{ kind: "app", target: "Calendar" }]);

    expect(
      await screen.findByText("Can Instrument use this app?"),
    ).toBeDefined();
    expect(screen.getByText("Calendar")).toBeDefined();
  });

  it.each([
    ["/Users/sam", "/Users/sam/.config/gh", true],
    // A folder in home called `.config\gh`, and one beside home called
    // `sam\.ssh`, hold nobody's sign-ins.
    ["/Users/sam", "/Users/sam/.config\\gh", false],
    ["/Users/sam", "/Users/sam\\.config\\gh", false],
    ["C:\\Users\\sam", "C:\\Users\\sam\\.config\\gh", true],
  ])(
    "with home at %s, says %s holds sign-ins: %s",
    async (home, target, holds) => {
      window.api.homeDir = home;
      showAsks([{ target }]);

      await screen.findByText("Can Instrument use this folder?");
      expect(
        screen.queryByText("This folder has your sign-in to GitHub.") !== null,
      ).toBe(holds);
    },
  );

  // Return presses it in a card that takes another's place, so Allow has it
  // only where the card asks for one thing, named in full.
  it.each([
    ["a folder", [{ target: "/Users/sam/Desktop" }], "Show in Finder: Desktop"],
    ["an app", [{ kind: "app", target: "Calendar" }], "Allow"],
    [
      "an app macOS refused",
      [{ kind: "app", status: "macos-refused", target: "Reminders" }],
      "Open System Settings",
    ],
    [
      "one of several",
      [{ kind: "app", target: "Calendar" }, { target: "/Users/sam/Desktop" }],
      "Don’t allow any",
    ],
  ] satisfies [string, Parameters<typeof showAsks>[0], string][])(
    "puts the keyboard, on a card for %s that takes another's place, on the right button",
    async (_, asks, name) => {
      showAsks(asks);
      await screen.findAllByText(/Instrument/);
      focusDockedCard(document.body);
      const focused = document.activeElement;
      expect(focused?.getAttribute("aria-label") ?? focused?.textContent).toBe(
        name,
      );
    },
  );

  it("draws the oldest of several asks, with how many are waiting", async () => {
    showAsks([
      { target: "/Users/sam/Desktop" },
      { target: "/Users/sam/Downloads" },
      { kind: "app", target: "Calendar" },
    ]);

    expect(await screen.findByText("1 of 3")).toBeDefined();
    expect(screen.getByLabelText("sam › Desktop")).toBeDefined();
    expect(screen.queryByText("Downloads")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Don’t allow any" }),
    ).toBeDefined();
  });

  it("offers no answer to all for one ask alone", async () => {
    showAsks([{ target: "/Users/sam/Desktop" }]);

    await screen.findByLabelText("sam › Desktop");
    expect(screen.queryByText(/ of /)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Don’t allow any" }),
    ).toBeNull();
  });

  it("says what the agent needs it for", async () => {
    showAsks([
      {
        reason: "Saving a copy of the comparison on your Desktop",
        target: "/Users/sam/Desktop",
      },
    ]);

    expect(
      await screen.findByText(
        "Saving a copy of the comparison on your Desktop",
      ),
    ).toBeDefined();
  });

  it("offers the ways past macOS, not the yes again, once macOS refused", async () => {
    showAsks([{ status: "macos-refused", target: "/Users/sam/Desktop" }]);

    expect(
      await screen.findByText(
        "Your Mac prevented Instrument from accessing “Desktop”",
      ),
    ).toBeDefined();
    // An ask with no reason says why in general terms.
    expect(
      screen.getByText("Instrument needs access to “Desktop” to continue."),
    ).toBeDefined();
    // The test window has no Files view, so the folder's own button names
    // the Finder.
    expect(
      screen
        .getAllByRole("button")
        .map(
          (button) => button.getAttribute("aria-label") ?? button.textContent,
        ),
    ).toMatchInlineSnapshot(`
      [
        "Show in Finder: Desktop",
        "Don’t allow",
        "Open System Settings",
        "Allow",
      ]
    `);
  });

  const buttons = () =>
    screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);

  it("offers only the folder panel for a folder an Apple app's tools read", async () => {
    showAsks([
      {
        status: "macos-refused",
        target:
          "/Users/sam/Library/Group Containers/group.com.apple.VoiceMemos.shared",
      },
    ]);

    expect(
      await screen.findByText(
        "Your Mac prevented Instrument from accessing “Voice Memos”",
      ),
    ).toBeDefined();
    expect(buttons().slice(1)).toEqual(["Don’t allow", "Allow"]);
  });

  it("says what Messages' attachments folder is for", async () => {
    showAsks([
      {
        status: "macos-refused",
        target: "/Users/sam/Library/Messages/Attachments",
      },
    ]);

    expect(
      await screen.findByText(
        "Press Allow to let Instrument open files in your messages.",
      ),
    ).toBeDefined();
    expect(buttons().slice(1)).toEqual(["Don’t allow", "Allow"]);
  });

  it("offers only System Settings for an app macOS refused", async () => {
    showAsks([{ kind: "app", status: "macos-refused", target: "Reminders" }]);

    expect(
      await screen.findByText("Instrument needs access to Reminders"),
    ).toBeDefined();
    expect(
      screen.getByText(
        "Turn on Instrument in System Settings › Privacy & Security › Reminders.",
      ),
    ).toBeDefined();
    expect(buttons()).toEqual(["Don’t allow", "Open System Settings"]);
  });

  it("says controlling an app is what macOS refused, for Automation", async () => {
    showAsks([
      {
        automation: true,
        kind: "app",
        status: "macos-refused",
        target: "Photos",
      },
    ]);

    expect(
      await screen.findByText("Instrument needs permission to control Photos"),
    ).toBeDefined();
    expect(
      screen.getByText(
        "Turn on Photos under Instrument in System Settings › Privacy & Security › Automation.",
      ),
    ).toBeDefined();
    expect(buttons()).toEqual(["Don’t allow", "Open System Settings"]);
  });

  it("points at macOS's own window while it asks, with nothing to answer here", async () => {
    showAsks([{ status: "macos-asking", target: "/Users/sam/Downloads" }]);

    expect(
      await screen.findByText("Your Mac is asking about “Downloads”"),
    ).toBeDefined();
    expect(
      screen.getByText("Choose Allow in the window your Mac opened."),
    ).toBeDefined();
    expect(buttons()).toEqual(["Show in Finder: Downloads", "Don’t allow"]);
  });

  it("says a folder only its own app opens is private, with no way in", async () => {
    showAsks([{ status: "macos-private", target: "/Users/sam/Library/Mail" }]);

    expect(
      await screen.findByText("Your Mac keeps “Mail” private"),
    ).toBeDefined();
    expect(buttons()).toEqual(["Show in Finder: Mail", "OK"]);
  });

  it("says an answer that didn't go through can be given again", async () => {
    const { queryClient } = renderWithProviders(
      <PermissionAsksFoot chatId={chatId} />,
    );
    queryClient.setQueryData(
      rpcClient.workspace.chats.live.asks.experimental_liveOptions({
        input: { id: chatId },
      }).queryKey,
      [
        {
          answerable: true,
          askedAt: new Date(0),
          askers: [{ at: new Date(0), sessionId: StoreId.newSessionId() }],
          computer: "Studio Mac",
          device,
          failed: {
            decision: "always",
            message: "Couldn't write the folder rule",
          },
          here: true,
          id: "ask-0",
          kind: "folder",
          status: "open",
          target: "/Users/sam/Pantry",
        },
      ],
    );

    expect(
      await screen.findByText(
        "Couldn’t apply your answer on Studio Mac. Please try again.",
      ),
    ).toBeDefined();
    expect(buttons()).toContain("Allow");
  });

  it("asks again for an answer given while this computer was away", async () => {
    const { queryClient } = renderWithProviders(
      <PermissionAsksFoot chatId={chatId} />,
    );
    queryClient.setQueryData(
      rpcClient.workspace.chats.live.asks.experimental_liveOptions({
        input: { id: chatId },
      }).queryKey,
      [
        {
          answerable: true,
          askedAt: new Date(0),
          askers: [{ at: new Date(0), sessionId: StoreId.newSessionId() }],
          away: { by: "Sam’s iPhone", decision: "allowed" },
          computer: "Studio Mac",
          device,
          here: true,
          id: "ask-0",
          kind: "folder",
          status: "open",
          target: "/Users/sam/Pantry",
        },
      ],
    );

    expect(
      await screen.findByText(
        "This computer wasn’t available when you answered on Sam’s iPhone. Please answer again.",
      ),
    ).toBeDefined();
    expect(buttons()).toContain("Allow");
  });

  describe("raised on another computer", () => {
    it("answers it from here, saying where the answer goes", async () => {
      showAsks([
        { elsewhere: { answerable: true }, target: "/Users/sam/Pantry" },
      ]);

      expect(
        await screen.findByText(
          "Your answer goes to Studio Mac, which asked for this.",
        ),
      ).toBeDefined();
      // The folder is on the computer that asked, so nothing here shows it.
      expect(buttons()).toEqual(["Don’t allow", "Allow"]);
    });

    it.each([
      [
        "an answer that computer has not picked up yet",
        {
          answerable: false,
          answered: {
            by: "Alex's iPhone",
            decision: "allowed",
            taken: false,
          },
        },
        "folder",
        "open",
        "You answered from Alex's iPhone. Studio Mac needs to be on for it to take effect.",
      ],
      [
        "a yes that macOS there is still asking about",
        {
          answerable: false,
          answered: {
            by: "Alex's iPhone",
            decision: "allowed",
            taken: true,
          },
        },
        "folder",
        "macos-asking",
        "You answered from Alex's iPhone, and Studio Mac needs you to finish it there.",
      ],
    ] as const)(
      "points at that computer for %s, with only a way to let it go here",
      async (_name, elsewhere, kind, status, line) => {
        showAsks([{ elsewhere, kind, status, target: "/Users/sam/Pantry" }]);

        expect(await screen.findByText(line)).toBeDefined();
        expect(buttons()).toEqual(["Dismiss"]);
      },
    );

    it("draws a card this computer can answer ahead of an older one waiting there", async () => {
      showAsks([
        {
          elsewhere: {
            answerable: false,
            answered: { by: "Studio Mac", decision: "allowed", taken: false },
          },
          target: "/Users/sam/Pantry",
        },
        { status: "macos-asking", target: "/Users/sam/Downloads" },
      ]);

      expect(
        await screen.findByText("Your Mac is asking about “Downloads”"),
      ).toBeDefined();
      expect(screen.getByText("1 of 2")).toBeDefined();
      expect(screen.queryByLabelText("sam › Pantry")).toBeNull();
    });
  });
});

describe("the page wait card, clicked", () => {
  /** A group of the chat's: the chat up, and the tab the wait names behind it, with `hosted` tabs no strip lists. */
  function waitOn(
    named: WindowTab,
    hosted: WindowTab[] = [],
    count = 1,
  ): Pick<ReturnType<typeof renderWithProviders>, "queryClient" | "store"> {
    const { queryClient, store } = renderWithProviders(
      <PermissionAsksFoot chatId={chatId} />,
    );
    store.set(seedWindowTabsAtom, {
      activeByGroup: { g: "chat" },
      groups: {},
      tabs: [
        { group: "g", href: "/chat/test-chat", id: "chat", kind: "screen" },
        named,
        ...hosted,
      ],
    });
    queryClient.setQueryData(
      rpcClient.workspace.chats.live.asks.experimental_liveOptions({
        input: { id: chatId },
      }).queryKey,
      Array.from({ length: count }, (_ask, index) => ({
        answerable: true,
        askedAt: new Date(0),
        askers: [{ at: new Date(0), sessionId: StoreId.newSessionId() }],
        computer: "Studio Mac",
        device,
        here: true,
        id: `ask-${index}`,
        kind: "page" as const,
        page: { title: "Sign in", url: "https://shop.example/" },
        status: "open" as const,
        target: "tab_agent",
      })),
    );
    return { queryClient, store };
  }

  it.each([
    [
      "a tab by its own id",
      {
        group: "g",
        id: "tab_agent",
        kind: "page",
        openedAt: 1,
        visitId: "tab_visit",
      },
      [],
    ],
    [
      "a tab by the visit an earlier build named it by",
      {
        group: "g",
        id: "tab_own",
        kind: "page",
        openedAt: 1,
        visitId: "tab_agent",
      },
      [],
    ],
    [
      "a file's tab by the page it draws",
      {
        group: "g",
        href: "/files?path=%2Fw%2Freport.html",
        id: "tab_file",
        kind: "screen",
      },
      [
        {
          drawnIn: { tab: "tab_file" },
          id: "tab_hosted",
          kind: "page",
          openedAt: 1,
          visitId: "tab_agent",
        },
      ],
    ],
    [
      "a tab an earlier build's reopen gave another id",
      {
        group: "g",
        id: "tab_reopened",
        kind: "page",
        openedAt: 1,
        reopenedFrom: ["tab_agent"],
      },
      [],
    ],
  ] satisfies [string, WindowTab, WindowTab[]][])(
    "brings up %s, by the id the agent names it by",
    async (_case, named, hosted) => {
      const { store } = waitOn(named, hosted);

      fireEvent.click(await screen.findByText(/Waiting for you on/));

      expect(selectedTabIn(store.get(windowTabsAtom), "g")?.id).toBe(named.id);
    },
  );

  it("counts the pages left to go through", async () => {
    waitOn({ group: "g", id: "tab_agent", kind: "page", openedAt: 1 }, [], 5);

    expect(await screen.findByText("1 of 5")).toBeDefined();
  });

  it("asks for a tab beside the chat for a page kept in no group", async () => {
    const { queryClient } = waitOn({
      id: "tab_agent",
      kind: "page",
      openedAt: 1,
    });

    fireEvent.click(await screen.findByRole("button", { name: "Show page" }));

    expect(
      queryClient
        .getMutationCache()
        .getAll()
        .map((mutation) => mutation.state.variables),
    ).toEqual([{ chatId, tabId: "tab_agent" }]);
  });
});

describe("an admin command's card", () => {
  const command = `systemsetup -settimezone America/New_York; echo "it's done"`;

  it("shows the reason and the exact command, with a copy of it", async () => {
    showAsks([
      {
        kind: "admin",
        reason: "Changes the time zone to Eastern Time.",
        target: command,
      },
    ]);

    expect(await screen.findByText("Run as administrator?")).toBeDefined();
    expect(
      screen.getByText("Changes the time zone to Eastern Time."),
    ).toBeDefined();
    // Highlighted, the command is split into a span per token; read it whole.
    expect(
      document.querySelector("[data-admin-command] pre")?.textContent,
    ).toBe(command);
    expect(screen.getByRole("button", { name: "Copy command" })).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Run as administrator" }),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Don’t allow" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Always allow" })).toBeNull();
  });

  it("offers only a no on another computer, and says where to run it", async () => {
    showAsks([
      { elsewhere: { answerable: true }, kind: "admin", target: command },
    ]);

    expect(
      await screen.findByText("Run as administrator on Studio Mac?"),
    ).toBeDefined();
    expect(
      screen.getByText("Open this chat on Studio Mac to run it."),
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Run as administrator" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Don’t allow" })).toBeDefined();
  });

  it("waits on the system's prompt with nothing to answer", async () => {
    showAsks([{ kind: "admin", status: "admin-prompt", target: command }]);

    await screen.findByText("Run as administrator?");
    expect(
      document.querySelector("[data-admin-command] pre")?.textContent,
    ).toBe(command);
    expect(
      screen.queryByRole("button", { name: /allow|administrator/ }),
    ).toBeNull();
  });
});

describe("a home file's answer row", () => {
  it.each([
    [{}, "You allowed “notes.txt” in this chat."],
    [{ home: true }, "You allowed your home folder in this chat."],
  ] as const)("reads %o as %s", (given, line) => {
    renderWithProviders(
      <PermissionAnswerNote
        data={{
          answer: "allowed",
          ask: "ask-1",
          file: true,
          kind: "folder",
          target: "/Users/sam/notes.txt",
          ...given,
        }}
      />,
    );
    expect(screen.getByText(line)).toBeDefined();
  });
});

describe("an admin command's answer row", () => {
  const command = "systemsetup -settimezone America/New_York";

  it("names what ran and opens to the command and its output", () => {
    renderWithProviders(
      <PermissionAnswerNote
        data={{
          answer: "allowed",
          ask: "ask-1",
          kind: "admin",
          run: { exitCode: 0, is: "ran", output: "set time zone" },
          target: command,
        }}
      />,
    );
    const row = screen.getByRole("button", { expanded: false });
    expect(row.textContent).toBe(`Ran as administrator: ${command}`);
    fireEvent.click(row);
    expect(screen.getByText("set time zone")).toBeDefined();
  });

  it.each([
    [{ answer: "declined" }, "Not allowed"],
    [{ answer: "declined", run: { is: "canceled" } }, "Not allowed"],
    [
      { answer: "allowed", run: { is: "failed", message: "No" } },
      "Couldn’t run as administrator",
    ],
    [{ answer: "without-admin" }, "Not run as administrator"],
    [{ answer: "ran-by-hand" }, "You ran"],
  ] as const)("reads %o as %s", (given, lead) => {
    renderWithProviders(
      <PermissionAnswerNote
        data={{ ask: "ask-1", kind: "admin", target: command, ...given }}
      />,
    );
    expect(screen.getByRole("button").textContent).toBe(`${lead}: ${command}`);
  });
});
