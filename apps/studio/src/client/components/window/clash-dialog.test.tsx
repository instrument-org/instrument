import * as channel from "@/client/lib/computer-file-url";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

import {
  type Clash,
  type ClashAnswer,
  useClashQuestions,
} from "./clash-dialog";

afterEach(() => {
  vi.restoreAllMocks();
});

const FILE_OVER_FILE: Clash = {
  kind: "file",
  name: "notes.txt",
  path: "/a/notes.txt",
  replaceable: true,
  with: {
    by: "entry",
    identity: { dev: 1, ino: "2" },
    kind: "file",
    path: "/Reports/notes.txt",
  },
};
const FOLDER_OVER_FOLDER: Clash = {
  kind: "folder",
  name: "pics",
  path: "/a/pics",
  replaceable: true,
  with: {
    by: "entry",
    identity: { dev: 1, ino: "3" },
    kind: "folder",
    path: "/Reports/pics",
  },
};
const TWO_SOURCES: Clash = {
  kind: "file",
  name: "notes.txt",
  path: "/b/notes.txt",
  replaceable: false,
  with: {
    by: "source",
    identity: { dev: 1, ino: "4" },
    kind: "file",
    path: "/a/notes.txt",
  },
};

/** Asks about `clashes` and hands back what it settles with. */
function askAbout(clashes: Clash[]) {
  let ask: ReturnType<typeof useClashQuestions>["ask"] | undefined;
  function Harness() {
    const questions = useClashQuestions();
    ask = questions.ask;
    return questions.dialog;
  }
  renderWithProviders(<Harness />);
  let settled: null | Record<string, ClashAnswer> | undefined;
  act(() => {
    void ask?.(clashes, { folder: "Reports", verb: "moving" }).then(
      (answers) => {
        settled = answers;
      },
    );
  });
  return () => settled;
}

const OCTOBER = new Date(2026, 9, 14, 15, 20).getTime();
const DECEMBER = new Date(2026, 11, 2, 11, 8).getTime();

/** Each row's words, with its date marked where it is the dark one. */
function rows() {
  return screen
    .getAllByRole("listitem")
    .map((row) =>
      [...row.querySelectorAll("p")].reduce(
        (words, line) =>
          words.replace(
            line.textContent,
            line.classList.contains("font-medium")
              ? ` *${line.textContent}*`
              : ` ${line.textContent}`,
          ),
        row.textContent,
      ),
    );
}

describe("the two that share a name", () => {
  /** `there` and `incoming` are when each was last changed. */
  const changed = (
    clash: Clash,
    { incoming, there }: { incoming?: number; there?: number },
  ): Clash => ({
    ...clash,
    size: 310,
    ...(incoming !== undefined && { modifiedAt: incoming }),
    with: {
      ...clash.with,
      size: 240,
      ...(there !== undefined && { modifiedAt: there }),
    },
  });

  it.each([
    {
      clash: changed(FILE_OVER_FILE, { incoming: DECEMBER, there: OCTOBER }),
      name: "the one coming in, where it is newer",
      shown: [
        "In “Reports” 240 bytes Oct 14, 2026 at 3:20 PM",
        "The one you’re moving 310 bytes *Dec 2, 2026 at 11:08 AM*",
      ],
    },
    {
      clash: changed(FILE_OVER_FILE, { incoming: OCTOBER, there: DECEMBER }),
      name: "the one there, where it is newer",
      shown: [
        "In “Reports” 240 bytes *Dec 2, 2026 at 11:08 AM*",
        "The one you’re moving 310 bytes Oct 14, 2026 at 3:20 PM",
      ],
    },
    {
      clash: changed(FILE_OVER_FILE, { there: DECEMBER }),
      name: "neither, where a date is unknown",
      shown: [
        "In “Reports” 240 bytes Dec 2, 2026 at 11:08 AM",
        "The one you’re moving 310 bytes",
      ],
    },
    {
      clash: changed(TWO_SOURCES, { incoming: DECEMBER, there: OCTOBER }),
      name: "neither, where nothing can be replaced",
      shown: [
        "In “a” 240 bytes Oct 14, 2026 at 3:20 PM",
        "In “b” 310 bytes Dec 2, 2026 at 11:08 AM",
      ],
    },
    {
      clash: changed(FILE_OVER_FILE, { incoming: 1e300, there: OCTOBER }),
      name: "the one coming in, with a time no date holds left out",
      shown: [
        "In “Reports” 240 bytes Oct 14, 2026 at 3:20 PM",
        "The one you’re moving 310 bytes",
      ],
    },
  ])("darkens the date of $name", ({ clash, shown }) => {
    askAbout([clash]);
    expect(rows()).toEqual(shown);
  });

  it("keeps the whole question when a picture doesn't load", () => {
    vi.spyOn(channel, "getComputerThumbnailUrl").mockReturnValue("x://gone");
    askAbout([FILE_OVER_FILE]);
    const words = screen.getByRole("alertdialog").textContent;
    const pictures = () =>
      screen.getByRole("alertdialog").querySelectorAll("img");
    expect(pictures()).toHaveLength(2);

    for (const picture of pictures()) {
      fireEvent.error(picture);
    }

    expect(pictures()).toHaveLength(0);
    expect(screen.getByRole("alertdialog").textContent).toBe(words);
  });
});

describe("asking about names already taken", () => {
  it("asks one at a time, Keep Both first under Return, with the wording for what each is", async () => {
    const settled = askAbout([FILE_OVER_FILE]);

    expect(screen.getByRole("alertdialog").textContent).toMatchInlineSnapshot(
      `"“notes.txt” already exists in “Reports”Do you want to replace it with the one you’re moving?In “Reports”The one you’re movingStopReplaceKeep Both"`,
    );
    await waitFor(
      () => {
        expect(document.activeElement?.textContent).toBe("Keep Both");
      },
      { interval: 1 },
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep Both" }));

    await waitFor(
      () => {
        expect(settled()).toEqual({ "/a/notes.txt": "keepBoth" });
      },
      { interval: 1 },
    );
  });

  it("stops on Escape, so nothing happens", async () => {
    const settled = askAbout([FILE_OVER_FILE, FOLDER_OVER_FOLDER]);

    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });

    await waitFor(
      () => {
        expect(settled()).toBeNull();
      },
      { interval: 1 },
    );
  });

  // Replace for all goes only to the ones that can be replaced; one that
  // cannot (two sources with one name) is still asked about in its turn.
  it("answers the rest with Apply to all, and asks about what that cannot answer", async () => {
    const settled = askAbout([FILE_OVER_FILE, FOLDER_OVER_FOLDER, TWO_SOURCES]);

    fireEvent.click(screen.getByRole("checkbox", { name: "Apply to all (3)" }));
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));

    await waitFor(
      () => {
        expect(screen.getByRole("alertdialog").textContent).toContain(
          "You’re moving two items named “notes.txt”",
        );
      },
      { interval: 1 },
    );
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep Both" }));

    await waitFor(
      () => {
        expect(settled()).toEqual({
          "/a/notes.txt": "replace",
          "/a/pics": "replace",
          "/b/notes.txt": "keepBoth",
        });
      },
      { interval: 1 },
    );
  });

  it("says when a folder would replace a folder, and a file a folder", () => {
    askAbout([
      FOLDER_OVER_FOLDER,
      {
        ...FILE_OVER_FILE,
        with: { ...FOLDER_OVER_FOLDER.with, path: "/Reports/notes.txt" },
      },
    ]);

    expect(screen.getByRole("alertdialog").textContent).toContain(
      "Do you want to replace it with the folder you’re moving?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "Do you want to replace the folder with the one you’re moving?",
    );
  });
});
