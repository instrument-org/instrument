import { DefaultButton } from "@/client/components/ui/answer-buttons";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { type Chat } from "@/client/components/window/chats";
import { useWindow } from "@/client/components/window/context";
import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/client/components/ui/dialog";
import {
  sidePanelViewAtom,
  useSidePanel,
} from "@/client/components/window/side-panel-state";
import { rpcClient } from "@/client/rpc/client";
import { osConventions } from "@/client/lib/utils";
import { NEW_SCHEDULED_CHAT_WORDS } from "@/shared/new-scheduled-chat";
import { type DueUpgradeIntro } from "@/shared/upgrade-intros";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { CoachMark } from "./coach-mark";
import {
  SidebarGroupsPicture,
  SidePanelChatsPicture,
  TabGroupWindowPicture,
} from "./tab-groups-pictures";
import { TextSizeIntro } from "./text-size-intro";

const hasScheduledChat = (chats: readonly Chat[]) =>
  chats.some((chat) => chat.schedule !== undefined);

/**
 * The introduction this computer still owes the person after a big upgrade
 * (`shared/upgrade-intros.ts`), shown once, in the first window that asks
 * for it, after setup if setup is up. Scheduled chats' waits for the chat
 * list too, since someone with a chat scheduled is never shown it.
 */
export function UpgradeIntro({ groupUp }: { groupUp: string | undefined }) {
  const { data: due } = useQuery(
    rpcClient.upgradeIntros.live.due.experimental_liveOptions(),
  );
  const isSetupUp = useIsSetupUp();
  // Undefined until the workspace has sent the list, however long it takes to start.
  const { data: hasScheduled } = useQuery({
    ...chatListOptions(),
    select: hasScheduledChat,
  });
  const [shown, setShown] = useState<DueUpgradeIntro>();
  const asked = useRef<DueUpgradeIntro>(undefined);
  const { mutate: claim } = useMutation(
    rpcClient.upgradeIntros.claim.mutationOptions(),
  );
  const { mutate: finish } = useMutation(
    rpcClient.upgradeIntros.finish.mutationOptions(),
  );
  useEffect(() => {
    if (
      !due ||
      isSetupUp ||
      (asked.current?.id === due.id && asked.current.replay === due.replay)
    ) {
      return;
    }
    if (due.id === "scheduled-chats") {
      if (hasScheduled === undefined || groupUp === undefined) {
        return;
      }
      if (hasScheduled && due.replay === 0) {
        asked.current = due;
        finish({ id: due.id });
        return;
      }
    }
    asked.current = due;
    claim(
      { id: due.id },
      {
        onSuccess: (isOurs) => {
          if (isOurs) {
            setShown(due);
          }
        },
      },
    );
  }, [claim, due, finish, groupUp, hasScheduled, isSetupUp]);
  // Setup can come back over an intro already claimed (a notification
  // answer that lands late), and the intro waits under it.
  if (shown === undefined || isSetupUp) {
    return null;
  }
  const hide = () => {
    setShown(undefined);
  };
  const done = () => {
    finish({ id: shown.id });
    hide();
  };
  if (shown.id === "text-size") {
    return (
      <TextSizeIntro
        onClose={() => {
          finish({ id: shown.id });
        }}
        onExited={hide}
      />
    );
  }
  if (shown.id === "scheduled-chats") {
    return (
      <ScheduledChatsIntro
        groupUp={groupUp}
        isNeeded={!hasScheduled || shown.replay > 0}
        onDone={done}
        onNeverShown={hide}
      />
    );
  }
  return <TabGroupsIntro groupUp={groupUp} onDone={done} />;
}

/**
 * Scheduled chats for someone coming from 3.1: one coach mark on the side
 * panel's Scheduled section, with the panel opened if it was closed.
 */
function ScheduledChatsIntro({
  groupUp,
  isNeeded,
  onDone,
  onNeverShown,
}: {
  groupUp: string | undefined;
  /** False once a chat is scheduled while the mark is up, which takes it down. */
  isNeeded: boolean;
  onDone: () => void;
  /** Puts the introduction off to the next launch, for a panel with no Scheduled section on screen. */
  onNeverShown: () => void;
}) {
  const appWindow = useWindow();
  const sidePanel = useSidePanel(groupUp);
  const setPanelView = useSetAtom(sidePanelViewAtom(groupUp ?? ""));
  const didScroll = useRef(false);
  const openPanel = useEffectEvent(() => {
    setPanelView("home");
    sidePanel.setOpen(true);
  });
  const takeDown = useEffectEvent(onDone);
  useEffect(() => {
    if (isNeeded) {
      openPanel();
    } else {
      takeDown();
    }
  }, [isNeeded]);
  if (!isNeeded) {
    return null;
  }
  return (
    <CoachMark
      action={{
        label: "Schedule a chat",
        onClick: () => {
          onDone();
          appWindow.ask(NEW_SCHEDULED_CHAT_WORDS);
        },
      }}
      dismiss={{ label: "Got it", onClick: onDone }}
      find={() => {
        const panel = findSidePanel();
        const section = panel?.querySelector(
          '[data-panel-section="scheduled"]',
        );
        if (!panel || !section) {
          return undefined;
        }
        // The person orders the sections, so it can stand below the fold.
        if (!didScroll.current) {
          didScroll.current = true;
          section.scrollIntoView({ block: "nearest" });
        }
        return boxAround([section], panel);
      }}
      keepsCaret
      onMissing={(wasShown) => {
        if (wasShown) {
          onDone();
        } else {
          onNeverShown();
        }
      }}
      side="left"
      title="Introducing scheduled chats"
    >
      Ask Instrument to check a web page every morning, or to do any job you
      repeat. Scheduled chats run while Instrument is open or in{" "}
      {osConventions().trayPlace}.
    </CoachMark>
  );
}

type Step = "chats" | "dialog" | "groups";

/**
 * Tab groups for someone coming from 2.0: a dialog that says the app
 * changed, then a coach mark on the sidebar's tab groups and one on the
 * side panel's chats. Each step goes on only by its button.
 */
function TabGroupsIntro({
  groupUp,
  onDone,
}: {
  groupUp: string | undefined;
  onDone: () => void;
}) {
  const [step, setStep] = useState<Step>("dialog");
  const setSidebarOpen = useSetAtom(sidebarOpenAtom);
  const sidePanel = useSidePanel(groupUp);
  const setPanelView = useSetAtom(sidePanelViewAtom(groupUp ?? ""));
  const toGroups = () => {
    setSidebarOpen(true);
    setStep("groups");
  };
  const toChats = () => {
    if (groupUp === undefined) {
      onDone();
      return;
    }
    setPanelView("home");
    sidePanel.setOpen(true);
    setStep("chats");
  };
  return (
    <>
      <Dialog open={step === "dialog"}>
        <DialogContent
          className="gap-0 bg-popover p-0"
          data-upgrade-intro=""
          maxWidth="36rem"
          onEscapeKeyDown={(event) => {
            event.preventDefault();
          }}
          onInteractOutside={(event) => {
            event.preventDefault();
          }}
          showCloseButton={false}
        >
          <div className="relative h-75 pt-2">
            <div className="absolute inset-0 bg-linear-to-b from-setup-ground-top to-popover to-80%" />
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_70%_at_50%_0%,var(--color-setup-glow)_0%,transparent_74%)]" />
            <div className="absolute inset-0 [background-image:linear-gradient(to_right,var(--color-vignette-edge)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-vignette-edge)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_75%_80%_at_50%_0%,#000_15%,transparent_100%)] bg-size-[28px_28px]" />
            <div className="relative flex h-full items-center justify-center">
              <TabGroupWindowPicture />
            </div>
          </div>
          <div className="flex flex-col items-center px-12 pt-3 pb-9 text-center">
            <DialogTitle className="font-serif text-3xl leading-10 font-normal text-balance">
              {/* copy: neil */}
              Instrument got a powerful upgrade
            </DialogTitle>
            <DialogDescription className="mt-3 max-w-105 text-[15px] leading-6 text-balance text-muted-foreground">
              {/* copy: neil */}
              Work with chats, websites, apps and files side by side in flexible
              tab&nbsp;groups. Here’s a quick look at what’s changed.
            </DialogDescription>
            <DefaultButton
              className="mt-7 px-8 text-[15px]"
              onClick={toGroups}
              size="lg"
            >
              Continue
            </DefaultButton>
          </div>
        </DialogContent>
      </Dialog>
      {step === "groups" && (
        <CoachMark
          action={{ label: "Next", onClick: toChats }}
          find={findGroupRows}
          picture={<SidebarGroupsPicture />}
          side="right"
          step={{ at: 1, of: 2 }}
          // copy: neil
          title="Introducing tab groups"
        >
          A tab group can show chats, websites and files side by side, in splits
          you arrange however you like. Close one when you’re done, just like a
          browser&nbsp;tab.
        </CoachMark>
      )}
      {step === "chats" && (
        <CoachMark
          action={{ label: "Got it", onClick: onDone }}
          find={findPanelChats}
          picture={<SidePanelChatsPicture />}
          side="left"
          step={{ at: 2, of: 2 }}
          // copy: neil
          title="All your chats live here"
        >
          {/* copy: jeremy */}
          The side panel lists all your chats, including ones in closed tab
          groups. Open any chat in a tab&nbsp;group, or click See all to search
          and filter.
        </CoachMark>
      )}
    </>
  );
}

/** The box around `elements`, cut to `within`'s; undefined for none. */
function boxAround(
  elements: readonly Element[],
  within: Element,
): DOMRect | undefined {
  const bounds = within.getBoundingClientRect();
  const boxes = elements.map((element) => element.getBoundingClientRect());
  if (boxes.length === 0) {
    return undefined;
  }
  const left = Math.max(bounds.left, Math.min(...boxes.map((box) => box.left)));
  const right = Math.min(
    bounds.right,
    Math.max(...boxes.map((box) => box.right)),
  );
  const top = Math.max(bounds.top, Math.min(...boxes.map((box) => box.top)));
  const bottom = Math.min(
    bounds.bottom,
    Math.max(...boxes.map((box) => box.bottom)),
  );
  return right > left && bottom > top
    ? DOMRect.fromRect({
        height: bottom - top,
        width: right - left,
        x: left,
        y: top,
      })
    : undefined;
}

/** The sidebar's New row and the open tab groups under and above it, as far as the list shows them. */
function findGroupRows(): DOMRect | undefined {
  const list = document.querySelector("[data-group-list]");
  if (!list) {
    return undefined;
  }
  const rows = list.querySelectorAll(
    '[data-drop-item=":new"], [data-drop-item^="row:"]',
  );
  return boxAround([...rows], list);
}

/** The side panel on screen. */
function findSidePanel(): Element | undefined {
  return [...document.querySelectorAll("[data-side-panel]")].find(
    (each) => each.getBoundingClientRect().width > 0,
  );
}

/** The side panel's Chats, or the whole panel when it lists none. */
function findPanelChats(): DOMRect | undefined {
  const panel = findSidePanel();
  if (!panel) {
    return undefined;
  }
  const chats = panel.querySelector("[data-side-panel-chats]");
  return chats ? boxAround([chats], panel) : panel.getBoundingClientRect();
}
