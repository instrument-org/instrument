import { NEW_TAB_HREF, type WindowTab } from "@/client/atoms/window";
import { fileUrlOf } from "@/client/lib/file-url";
import { fileHref } from "@/shared/computer-href";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { stepTabVisit, visitInTab, visitOf } from "./tab-history";

const task: WindowTab = {
  href: "/tasks/example",
  id: "task-screen",
  kind: "screen",
  history: { entries: ["/tasks", "/tasks/example"], index: 1 },
};
const page: WindowTab = {
  id: "browser-session",
  kind: "page",
  openedAt: 1,
  url: "https://example.com",
};
const folder: WindowTab = {
  href: "/files",
  id: "folder-screen",
  kind: "screen",
};
const pageVisit = visitOf(page);
const folderVisit = visitOf(folder);

/** A step the case says has somewhere to go, so the lines below read as one. */
function stepped(tab: WindowTab, direction: -1 | 1): WindowTab {
  const next = stepTabVisit(tab, direction);
  if (!next) {
    throw new Error(
      `No visit ${direction === -1 ? "behind" : "ahead of"} ${tab.id}`,
    );
  }
  return next;
}

describe("tab visits", () => {
  it("returns from a linked website to the task's existing history and forward to the same guest", () => {
    const website = visitInTab(task, pageVisit);
    const back = stepped(website, -1);
    expect(back).toMatchObject(task);
    expect(stepTabVisit(back, 1)).toEqual(website);
  });

  it("walks screen, website, and folder visits in both directions", () => {
    const computer = visitInTab(visitInTab(task, pageVisit), folderVisit);
    const website = stepped(computer, -1);
    const transcript = stepped(website, -1);
    expect(transcript.id).toBe(task.id);
    expect(stepTabVisit(stepped(transcript, 1), 1)).toEqual(computer);
    expect(computer.id).toBe(task.id);
  });

  it("drops the forward branch on a new navigation", () => {
    const back = stepped(visitInTab(task, pageVisit), -1);
    const next = visitInTab(back, folderVisit);
    expect(stepTabVisit(next, 1)).toBeUndefined();
    expect(next.past?.map((visit) => visit.visitId)).toEqual([task.id]);
  });

  it("discards a forward file visit when opening a website from the task", () => {
    const transcript: WindowTab = {
      ...task,
      history: { entries: [task.href, "/files?file=report.pdf"], index: 0 },
    };
    const website = visitInTab(transcript, pageVisit);
    expect(stepTabVisit(website, -1)).toMatchObject({
      history: { entries: [task.href], index: 0 },
    });
  });

  it("keeps a page's own session while crossing a screen boundary", () => {
    const website: WindowTab = {
      ...visitInTab(task, pageVisit),
      future: [folderVisit],
    };
    const back = stepped(website, -1);
    expect(stepTabVisit(back, 1)).toMatchObject({
      future: [folderVisit],
      visitId: page.id,
    });
    expect(visitInTab(website, folderVisit).past?.at(-1)).toMatchObject({
      kind: "page",
      visitId: page.id,
    });
  });

  it("steps a new chat's page with nothing behind it back to the group's new tab", () => {
    const back = stepped({ ...page, group: "new-chat-group" }, -1);
    expect(back).toMatchObject({ href: NEW_TAB_HREF, kind: "screen" });
  });

  it("steps a chat's page with nothing behind it back to the group's new tab", () => {
    const back = stepped(page, -1);
    expect(back).toMatchObject({
      future: [pageVisit],
      href: NEW_TAB_HREF,
      id: page.id,
      kind: "screen",
      past: [],
    });
    expect(stepTabVisit(back, 1)).toMatchObject({
      ...page,
      past: [{ href: NEW_TAB_HREF, kind: "screen", visitId: back.visitId }],
    });
  });
});

describe("a file screen handing its page to the browser", () => {
  const hostPath = "/Users/person/report.html";
  const filePage: WindowTab = {
    id: "file-session",
    kind: "page",
    openedAt: 1,
    url: fileUrlOf(hostPath),
  };

  it("is skipped by back, which lands where the file was opened from", () => {
    const fileScreen: WindowTab = {
      ...folder,
      href: fileHref(hostPath),
      history: { entries: [folder.href, fileHref(hostPath)], index: 1 },
    };
    const shown = visitInTab(fileScreen, visitOf(filePage));
    const back = stepped(shown, -1);
    // The screen shown again would hand the file to a new page at once, a
    // loop back could not leave.
    expect(back).toMatchObject({
      href: folder.href,
      id: folder.id,
      history: { entries: [folder.href], index: 0 },
    });
    // Forward restores the page the file was shown in, guest and all.
    expect(stepTabVisit(back, 1)).toEqual(shown);
  });

  it("is skipped when it began the tab, so back lands on the visit before it", () => {
    const fileScreen: WindowTab = {
      href: fileHref(hostPath),
      id: "file-screen",
      kind: "screen",
      past: [pageVisit],
      history: { entries: [fileHref(hostPath)], index: 0 },
    };
    const shown = visitInTab(fileScreen, visitOf(filePage));
    expect(shown.past).toEqual([pageVisit]);
    expect(stepped(shown, -1)).toMatchObject({
      ...pageVisit,
      future: [visitOf(filePage)],
      id: "file-screen",
    });
  });

  it("leaves a page opened as its own tab with the group's new tab behind it", () => {
    const fileScreen: WindowTab = {
      href: fileHref(hostPath),
      id: "file-screen",
      kind: "screen",
      history: { entries: [fileHref(hostPath)], index: 0 },
    };
    const shown = visitInTab(fileScreen, visitOf(filePage));
    expect(shown.past).toEqual([]);
    const back = stepped(shown, -1);
    expect(back).toMatchObject({
      future: [visitOf(filePage)],
      href: NEW_TAB_HREF,
      id: "file-screen",
      kind: "screen",
    });
    expect(stepTabVisit(back, 1)).toMatchObject(visitOf(filePage));
  });

  it("stays a stop when it shows the file's source", () => {
    const sourceHref = fileHref(hostPath, { source: true });
    const sourceScreen: WindowTab = {
      ...folder,
      href: sourceHref,
      history: { entries: [folder.href, sourceHref], index: 1 },
    };
    expect(visitInTab(sourceScreen, visitOf(filePage)).past).toEqual([
      visitOf(sourceScreen),
    ]);
  });
});

describe("what a tab is, through its visits", () => {
  const own: WindowTab = {
    ...page,
    group: "group_a",
    movedFrom: "group_b",
    openedBy: ChatIdSchema.parse("2026-12-14-scratch"),
    promptedAt: 3,
    shownToPerson: true,
    side: 1,
    signIn: { slug: "linear" },
  };
  const life = {
    group: own.group,
    movedFrom: own.movedFrom,
    openedBy: own.openedBy,
    promptedAt: own.promptedAt,
    shownToPerson: own.shownToPerson,
    side: own.side,
    signIn: own.signIn,
  };

  it("keeps the tab's own fields through a visit and back", () => {
    const screen = visitInTab(own, folderVisit);
    expect(screen).toMatchObject({ ...life, href: folder.href });
    expect(stepped(screen, -1)).toMatchObject({ ...life, url: page.url });
  });

  it("brings back none of them with a visit stepped back to", () => {
    const screen = visitInTab(own, folderVisit);
    const changed = {
      ...screen,
      openedBy: undefined,
      shownToPerson: undefined,
    };
    const back = stepped(changed, -1);
    expect(back.openedBy).toBeUndefined();
    expect(back.shownToPerson).toBeUndefined();
    expect(screen.past?.[0]).not.toHaveProperty("openedBy");
  });
});
