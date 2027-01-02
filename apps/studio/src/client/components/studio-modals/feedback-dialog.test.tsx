import {
  feedbackBarAtom,
  feedbackDraftAtom,
  openReportDialog,
  reportDialogAtom,
} from "@/client/atoms/report-dialog";
import { modalBackStackAtom } from "@/client/atoms/tab-navigation-block";
import { ReportDialog } from "@/client/components/studio-modals/report-dialog";
import {
  feedbackReport,
  forgetUnsentFeedback,
  restoreUnsentFeedback,
} from "@/client/lib/problem-reports";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type FeedbackItem, type FeedbackTag } from "@/shared/problem-reports";
import { renderWithDefaultStore } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const item = (
  id: string,
  kind: FeedbackItem["kind"],
  label: string,
  content: string,
) =>
  ({
    bytes: content.length,
    files: [{ content, path: `${id}.txt` }],
    id,
    kind,
    label,
  }) satisfies FeedbackItem;

vi.mock("@/client/hooks/use-developer-mode", () => ({
  useDeveloperMode: () => false,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    captures: {
      build: {
        queryOptions: () => ({
          queryFn: () => null,
          queryKey: ["captures.build"],
        }),
      },
    },
    problems: {
      describeFeedback: {
        queryOptions: () => ({
          queryFn: () => ({
            chat: {
              item: {
                bytes: 100,
                files: [
                  {
                    content: `${[
                      { message: { role: "user" }, seq: 0, t: "message" },
                      {
                        part: { text: "favorite my first email", type: "text" },
                        seq: 1,
                        t: "part",
                      },
                      {
                        part: {
                          input: { command: "app test gmail" },
                          type: "tool-bash",
                        },
                        seq: 2,
                        t: "part",
                      },
                    ]
                      .map((record) => JSON.stringify(record))
                      .join("\n")}\n`,
                    label: "“Star my first email”",
                    path: "chat/ses_1.mac.jsonl",
                  },
                ],
                id: "chat",
                kind: "chat",
                label: "This chat",
              },
              title: "“Star my first email”",
            },
            actions: item(
              "actions",
              "actions",
              "Your activity",
              `${JSON.stringify({
                at: "2026-11-05T22:45:00.000Z",
                kind: "folder",
                path: "~/Downloads",
              })}\n`,
            ),
            diagnostics: item(
              "diagnostics",
              "diagnostics",
              "Diagnostics",
              "the app’s log",
            ),
          }),
          queryKey: ["problems.describeFeedback"],
        }),
      },
      sendFeedback: { call: vi.fn() },
      writeups: {
        queryOptions: ({
          input,
        }: {
          input: { text: string; title: string }[];
        }) => ({
          queryFn: () =>
            input.map(({ text, title }) => ({
              text: text.replaceAll("sam@example.com", "[email]"),
              title: title.replaceAll("sam@example.com", "[email]"),
            })),
          queryKey: ["problems.writeups", input],
        }),
      },
    },
  }),
}));

vi.mock("@/client/components/dictation-controls", () => ({
  DictationControls: () => null,
  DictationReadout: () => null,
  useCanDictate: () => true,
  useDictatedText: () => ({ phase: { kind: "idle" } }),
}));

async function open(
  writeup?: { text: string; title: string },
  tag?: FeedbackTag,
) {
  renderWithDefaultStore(<ReportDialog />);
  act(() => {
    getDefaultStore().set(
      reportDialogAtom,
      feedbackReport({ surface: "test", tag, writeup }),
    );
  });
  await screen.findByRole("button", { name: "Diagnostics" });
}

/** Opens the plus under the note. */
function openAddMenu() {
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Add to your feedback" }),
    { key: "Enter" },
  );
}

describe("FeedbackDialogContent", () => {
  const pressed = () =>
    screen
      .getAllByRole("button", { pressed: true })
      .map((chip) => chip.textContent);

  it("opens with the card's answer tagged and asks its question", async () => {
    await open(undefined, "bad");
    expect(pressed()).toEqual(["Bad result"]);
    expect(screen.getByPlaceholderText("What went wrong?")).toBeTruthy();
  });

  it("lets a person pick one tag, change it, or take it off", async () => {
    await open();
    expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Idea" }));
    expect(pressed()).toEqual(["Idea"]);
    fireEvent.click(screen.getByRole("button", { name: "Too slow" }));
    expect(pressed()).toEqual(["Too slow"]);
    fireEvent.click(screen.getByRole("button", { name: "Too slow" }));
    expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);
  });

  const chips = () =>
    [
      ...document.querySelectorAll(
        "[data-slot=feedback-chips] [data-slot=attached-chip]",
      ),
    ].map((chip) => chip.textContent);

  it("shows what goes as chips in the box, the chat by its title and the diagnostics with no x", async () => {
    await open();
    expect(chips()).toEqual([
      "Star my first email",
      "Recent activity",
      "Diagnostics",
    ]);
    expect(
      screen.queryByRole("button", { name: "Remove Diagnostics" }),
    ).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows the chat on a page of its own, steps folded, and goes back", async () => {
    await open();
    fireEvent.click(
      screen.getByRole("button", { name: "Star my first email" }),
    );
    expect(screen.getByRole("heading", { name: "The chat" })).toBeTruthy();
    expect(screen.getByText("favorite my first email")).toBeTruthy();
    expect(screen.queryByText("app test gmail")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /1 step/ }));
    expect(screen.getByText("app test gmail")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText("Send feedback")).toBeTruthy();
  });

  it("shows Raw as the very file that is sent", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Recent activity" }));
    expect(
      screen.getByRole("heading", { name: "Recent activity" }),
    ).toBeTruthy();
    // A tab takes the press, as Radix has it, rather than the click.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Raw" }));
    const shown = document.querySelector("pre")?.textContent;
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(sentItems()).toContain("actions");
    });
    const sent = vi
      .mocked(rpcClient.problems.sendFeedback.call)
      .mock.calls.at(-1)?.[0]
      .items.find((each) => each.id === "actions")?.files[0]?.content;
    expect(shown).toBeTruthy();
    expect(shown).toBe(sent);
  });

  it("offers Done alone at the foot of a part's page, with no switch", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Recent activity" }));
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("steps back from the review to the form on a back press, as Settings does", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
    act(() => {
      getDefaultStore().get(modalBackStackAtom).at(-1)?.run();
    });
    expect(screen.getByText("Send feedback")).toBeTruthy();
  });

  it("closes on Send and leaves the rest to a toast", async () => {
    const work = vi.spyOn(toast, "work");
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(getDefaultStore().get(reportDialogAtom)).toBeNull();
    expect(work.mock.calls[0]?.[0]).toMatchObject({
      done: "Thanks! Feedback sent.",
      failed: "Couldn’t send your feedback",
      running: "Sending your feedback…",
    });
  });

  it("sends from the note on the command key with Return, and starts a line on Return", async () => {
    await open();
    const note = screen.getByRole("textbox", { name: "Your note" });
    expect(fireEvent.keyDown(note, { key: "Enter" })).toBe(true);
    expect(getDefaultStore().get(reportDialogAtom)).not.toBeNull();
    fireEvent.keyDown(note, { ctrlKey: true, key: "Enter", metaKey: true });
    expect(getDefaultStore().get(reportDialogAtom)).toBeNull();
  });

  it("shows the agent's write-up over the box, with no x, named by the tag picked", async () => {
    await open({ text: "The tab crashed.", title: "Tab crashed" });
    const card = () => screen.getByRole("button", { name: /Tab crashed/ });
    expect(card().textContent).toContain("Your feedback");
    expect(
      screen
        .getAllByRole("button", { name: /^Remove / })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Remove Star my first email", "Remove Recent activity"]);
    expect(screen.getByPlaceholderText("Add a note (optional)")).toBeTruthy();
    for (const [pill, label] of [
      ["Idea", "Your idea"],
      ["Polish", "What to polish"],
      ["Bug", "What went wrong"],
      ["Too slow", "What’s slow"],
      ["Good result", "What worked"],
      ["Okay result", "Your feedback"],
      ["Bad result", "What went wrong"],
      ["Other", "Your feedback"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: pill }));
      expect(card().textContent).toContain(label);
    }
    fireEvent.click(screen.getByRole("button", { name: "Idea" }));
    fireEvent.click(card());
    expect(screen.getByRole("heading", { name: "Your idea" })).toBeTruthy();
    expect(screen.getByText(/The tab crashed\./)).toBeTruthy();
  });

  it("shows a write-up redacted as it will be sent, on its card and its page", async () => {
    await open({
      text: "No reply for sam@example.com.",
      title: "Model error: sam@example.com",
    });
    const card = await screen.findByRole("button", { name: /Model error/ });
    expect(card.textContent).toContain("Model error: [email]");
    fireEvent.click(card);
    expect(screen.getByText(/No reply for \[email\]\./)).toBeTruthy();
    expect(document.body.textContent).not.toContain("sam@example.com");
  });

  const sentItems = () =>
    vi
      .mocked(rpcClient.problems.sendFeedback.call)
      .mock.calls.at(-1)?.[0]
      .items.map((each) => each.id);

  it("sends what the person did in the app unless its chip is removed", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(sentItems()).toEqual(["chat", "actions", "diagnostics"]);
    });
  });

  it("leaves out a part whose chip is removed, and the plus puts it back", async () => {
    await open();
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Star my first email" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Recent activity" }),
    );
    expect(chips()).toEqual(["Diagnostics"]);
    openAddMenu();
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Recent activity" }),
    );
    expect(chips()).toEqual(["Recent activity", "Diagnostics"]);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(sentItems()).toEqual(["actions", "diagnostics"]);
    });
  });

  it("attaches the captures it opened with", async () => {
    // A response of the test's own, since jsdom's File reads only jsdom's
    // own Blob and a real Response hands back another kind.
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          blob: () => Promise.resolve(new Blob([png], { type: "image/png" })),
          ok: true,
        }),
      ),
    );
    renderWithDefaultStore(<ReportDialog />);
    act(() => {
      getDefaultStore().set(
        reportDialogAtom,
        feedbackReport({
          captures: [
            {
              name: "capture-1.png",
              path: "/Users/mac-user/.instrument/captures/capture-1.png",
              stamp: 1,
            },
          ],
          surface: "capture",
          tag: "bug",
        }),
      );
    });
    await screen.findByRole("button", { name: "Remove capture-1.png" });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(
        vi
          .mocked(rpcClient.problems.sendFeedback.call)
          .mock.calls.at(-1)?.[0]
          .images?.map((image) => image.name),
      ).toEqual(["capture-1.png"]);
    });
    vi.unstubAllGlobals();
  });

  it("shows what the person did a line each", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Recent activity" }));
    expect(
      screen.getByRole("heading", { name: "Recent activity" }),
    ).toBeTruthy();
    expect(screen.getByText("Downloads")).toBeTruthy();
  });
});

describe("the feedback draft", () => {
  beforeEach(() => {
    getDefaultStore().set(feedbackDraftAtom, null);
  });

  const typeNote = (words: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "Your note" }), {
      target: { value: words },
    });
  };

  it("comes back as it was left when feedback is asked for again", async () => {
    await open();
    typeNote("The list jumps to the top.");
    fireEvent.click(screen.getByRole("button", { name: "Bug" }));
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    const store = getDefaultStore();
    expect(store.get(reportDialogAtom)).toBeNull();
    expect(store.get(feedbackBarAtom)?.note).toBe("The list jumps to the top.");

    act(() => {
      openReportDialog(feedbackReport({ surface: "rail", tag: undefined }));
    });
    expect(store.get(reportDialogAtom)).toMatchObject({ surface: "test" });
    expect(store.get(feedbackBarAtom)).toBeNull();
    expect(screen.getByRole("textbox", { name: "Your note" })).toHaveProperty(
      "value",
      "The list jumps to the top.",
    );
    expect(
      screen.getByRole("button", { name: "Bug" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("is on its bar after the window reloads, with its tag, until it is sent", async () => {
    await open();
    typeNote("The list jumps to the top.");
    fireEvent.click(screen.getByRole("button", { name: "Bug" }));
    const store = getDefaultStore();
    // A reload: the window starts with no draft and reads what it kept.
    const reload = () => {
      act(() => {
        store.set(reportDialogAtom, null);
        store.set(feedbackDraftAtom, null);
      });
      restoreUnsentFeedback();
    };
    reload();
    expect(store.get(feedbackBarAtom)).toMatchObject({
      note: "The list jumps to the top.",
      tag: "bug",
    });

    act(() => {
      openReportDialog(feedbackReport({ surface: "rail", tag: undefined }));
    });
    const work = vi.spyOn(toast, "work").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    // What the service confirmed.
    forgetUnsentFeedback();
    reload();
    expect(store.get(feedbackBarAtom)).toBeNull();
    work.mockRestore();
  });

  it.each([
    { fails: true, onBar: "The list jumps to the top." },
    { fails: false, onBar: undefined },
  ])(
    "keeps the note on its bar only when the send fails ($fails)",
    async ({ fails, onBar }) => {
      const work = vi.spyOn(toast, "work").mockImplementation(() => {});
      vi.mocked(rpcClient.problems.sendFeedback.call).mockImplementationOnce(
        () =>
          fails
            ? Promise.reject(new Error("499"))
            : Promise.resolve({ id: "sent" }),
      );
      await open();
      typeNote("The list jumps to the top.");
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      const store = getDefaultStore();
      expect(store.get(feedbackBarAtom)).toBeNull();

      const run = work.mock.calls[0]?.[0].run;
      await act(async () => {
        await run?.().catch(() => undefined);
      });
      expect(store.get(feedbackBarAtom)?.note).toBe(onBar);
      work.mockRestore();
    },
  );

  it("goes on Discard, so feedback asked for next starts fresh", async () => {
    await open();
    typeNote("Too slow to open.");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    const store = getDefaultStore();
    expect(store.get(feedbackBarAtom)).toBeNull();

    act(() => {
      openReportDialog(feedbackReport({ surface: "rail", tag: undefined }));
    });
    expect(store.get(reportDialogAtom)).toMatchObject({ surface: "rail" });
    expect(screen.getByRole("textbox", { name: "Your note" })).toHaveProperty(
      "value",
      "",
    );
  });

  const chatA = ChatIdSchema.parse("chat-a");
  const chatB = ChatIdSchema.parse("chat-b");

  it("takes in what another opening about the same chat brings", async () => {
    renderWithDefaultStore(<ReportDialog />);
    act(() => {
      openReportDialog(
        feedbackReport({ chatId: chatA, surface: "rail", tag: undefined }),
      );
    });
    await screen.findByRole("button", { name: "Diagnostics" });
    typeNote("It stopped halfway.");
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));

    const onSent = vi.fn();
    act(() => {
      openReportDialog(
        feedbackReport({
          answerTo: "k7q2mxa4hn3w",
          chatId: chatA,
          onSent,
          surface: "agent-offer",
          tag: "bug",
          writeup: { text: "The tab crashed.", title: "Tab crashed" },
        }),
      );
    });
    expect(screen.getByRole("textbox", { name: "Your note" })).toHaveProperty(
      "value",
      "It stopped halfway.",
    );
    await screen.findByRole("button", { name: /Tab crashed/ });
    expect(
      screen.getByRole("button", { name: "Bug" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(getDefaultStore().get(feedbackDraftAtom)?.onSent).toEqual([onSent]);
    vi.mocked(rpcClient.problems.sendFeedback.call).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(
        vi.mocked(rpcClient.problems.sendFeedback.call).mock.calls[0]?.[0],
      ).toMatchObject({ answerTo: "k7q2mxa4hn3w" });
    });
  });

  it("asks before starting feedback about another chat", async () => {
    renderWithDefaultStore(<ReportDialog />);
    act(() => {
      openReportDialog(
        feedbackReport({ chatId: chatA, surface: "rail", tag: undefined }),
      );
    });
    await screen.findByRole("button", { name: "Diagnostics" });
    typeNote("About the first chat.");
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));

    act(() => {
      openReportDialog(
        feedbackReport({
          chatId: chatB,
          surface: "model-error",
          tag: "bug",
          writeup: { text: "Details.", title: "Model error" },
        }),
      );
    });
    expect(screen.getByRole("textbox", { name: "Your note" })).toHaveProperty(
      "value",
      "About the first chat.",
    );
    expect(screen.queryByRole("button", { name: /Model error/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Start new" }));
    expect(getDefaultStore().get(reportDialogAtom)).toMatchObject({
      chatId: chatB,
      surface: "model-error",
    });
    await screen.findByRole("button", { name: /Model error/ });
    expect(screen.getByRole("textbox", { name: "Your note" })).toHaveProperty(
      "value",
      "",
    );
  });
});
