import { DefaultButton } from "@/client/components/ui/answer-buttons";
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
import { type UpgradeIntroId } from "@/shared/upgrade-intros";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { useEffect, useRef, useState } from "react";

import { CoachMark } from "./coach-mark";
import {
  SidebarGroupsPicture,
  SidePanelChatsPicture,
  TabGroupWindowPicture,
} from "./tab-groups-pictures";
import { TextSizeIntro } from "./text-size-intro";

/**
 * The introduction this computer still owes the person after a big upgrade
 * (`shared/upgrade-intros.ts`), shown once, in the first window that asks
 * for it, after setup if setup is up.
 */
export function UpgradeIntro({ groupUp }: { groupUp: string | undefined }) {
  const { data: due } = useQuery(
    rpcClient.upgradeIntros.live.due.experimental_liveOptions(),
  );
  const isSetupUp = useIsSetupUp();
  const [shown, setShown] = useState<UpgradeIntroId>();
  const asked = useRef<UpgradeIntroId>(undefined);
  const { mutate: claim } = useMutation(
    rpcClient.upgradeIntros.claim.mutationOptions(),
  );
  const finish = useMutation(rpcClient.upgradeIntros.finish.mutationOptions());
  useEffect(() => {
    // Once none is due, one made due again (Developer mode's command) is
    // asked for afresh.
    if (!due) {
      asked.current = undefined;
      return;
    }
    if (isSetupUp || asked.current === due) {
      return;
    }
    asked.current = due;
    claim(
      { id: due },
      {
        onSuccess: (isOurs) => {
          if (isOurs) {
            setShown(due);
          }
        },
      },
    );
  }, [claim, due, isSetupUp]);
  // Setup can come back over an intro already claimed (a notification
  // answer that lands late), and the intro waits under it.
  if (shown === undefined || isSetupUp) {
    return null;
  }
  const hide = () => {
    setShown(undefined);
  };
  const done = () => {
    finish.mutate({ id: shown });
    hide();
  };
  return shown === "text-size" ? (
    <TextSizeIntro
      onClose={() => {
        finish.mutate({ id: shown });
      }}
      onExited={hide}
    />
  ) : (
    <TabGroupsIntro groupUp={groupUp} onDone={done} />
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

/** The side panel's Chats, or the whole panel when it lists none. */
function findPanelChats(): DOMRect | undefined {
  const panel = [...document.querySelectorAll("[data-side-panel]")].find(
    (each) => each.getBoundingClientRect().width > 0,
  );
  if (!panel) {
    return undefined;
  }
  const chats = panel.querySelector("[data-side-panel-chats]");
  return chats ? boxAround([chats], panel) : panel.getBoundingClientRect();
}
