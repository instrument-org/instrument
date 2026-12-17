import { openModalStateAtom } from "@/client/atoms/studio-modal";
import { completeLogin } from "@/client/atoms/login-modal";
import {
  behindWebsiteWaitAtom,
  openAddProvider,
} from "@/client/atoms/website-wait";
import { BrandMark } from "@/client/components/brand-mark";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/client/components/ui/button";
import { WebsiteWaitRow } from "@/client/components/website-wait-row";
import { useDeferredModalState } from "@/client/hooks/use-deferred-modal-state";
import {
  continueAfterWebsite,
  openWebsiteAgain,
} from "@/client/lib/billing-website";
import { toast } from "@/client/lib/toast";
import { websiteWaitCopy } from "@/client/lib/website-wait-copy";
import { rpcClient } from "@/client/rpc/client";
import { type WebsiteWait, type WebsiteWaitState } from "@/shared/website-wait";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useState } from "react";

/**
 * The wait on the browser, over whatever the person was doing: Google's
 * sign-in, then the website's plans, then how it ended, in one dialog that
 * changes in place. Main holds the wait (`website-wait.ts`), so it outlives
 * the button that started it, and only the window that started it shows it.
 *
 * It isn't a studio modal, whose slot another one takes over: one that opens
 * while this is up hides it only until it closes. The one it was started
 * from (the log-in dialog) keeps its place, unseen, behind it.
 *
 * A plan that lands after the dialog was closed is a toast, in one window.
 */
export function WebsiteWaitModal() {
  const { data } = useQuery(
    rpcClient.auth.live.websiteWait.experimental_liveOptions(),
  );
  const openModal = useAtomValue(openModalStateAtom);
  const setBehind = useSetAtom(behindWebsiteWaitAtom);
  // Closed here already, before main has answered.
  const [closedId, setClosedId] = useState<number>();
  const wait = data?.wait && data.wait.id !== closedId ? data.wait : null;

  const [startedFrom, setStartedFrom] = useState<{
    id: number;
    modal: unknown;
  }>();
  if (wait && startedFrom?.id !== wait.id) {
    setStartedFrom({ id: wait.id, modal: openModal });
  }
  const shown =
    openModal === null || openModal === startedFrom?.modal ? wait : null;
  const { content, onExitComplete, openKey } = useDeferredModalState(shown);

  // Once a plan landed the modal behind is done too, so it stays unseen.
  const isOver = wait === null && content?.stage !== "landed";
  useEffect(() => {
    if (shown) {
      setBehind(startedFrom?.modal ?? null);
    } else if (isOver) {
      setBehind(null);
    }
  }, [isOver, setBehind, shown, startedFrom]);

  useLatePlanToast(data?.late ?? null);

  const close = () => {
    if (!wait) {
      return;
    }
    if (wait.stage === "landed") {
      completeLogin(startedFrom?.modal);
    }
    setClosedId(wait.id);
    rpcClient.auth.cancelSignIn.call().catch(() => {
      // Closed here either way; main goes on looking for the plan unseen.
    });
  };

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open={shown !== null}
    >
      {content && (
        <AlertDialogContent
          className="flex flex-col items-center gap-0 px-8 pt-10 pb-8 text-center"
          key={openKey}
          maxWidth="480px"
          onExitComplete={onExitComplete}
        >
          <WaitContent
            onClose={close}
            onContinue={() => {
              continueAfterWebsite(content.id);
            }}
            wait={content}
          />
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}

/** Says once, in the window main picks, that a plan landed after all. */
function useLatePlanToast(late: WebsiteWaitState["late"]) {
  useEffect(() => {
    if (!late) {
      return;
    }
    void rpcClient.auth.takeLatePlan.call({ id: late.id }).then(
      (isOurs) => {
        if (isOurs) {
          const { line, title } = websiteWaitCopy({
            got: late.got,
            stage: "landed",
          });
          toast.success(title, { description: line });
        }
      },
      () => {
        // Nothing to say it with; the account itself already shows the plan.
      },
    );
  }, [late]);
}

function WaitContent({
  onClose,
  onContinue,
  wait,
}: {
  onClose: () => void;
  onContinue: () => void;
  wait: WebsiteWait;
}) {
  const copy = websiteWaitCopy(wait);
  return (
    <>
      {wait.stage === "no-plan" && (
        <Button
          aria-label="Close"
          className="absolute top-3 right-3 size-8 p-0"
          onClick={onClose}
          variant="ghost-muted"
        >
          <XIcon className="size-4" />
        </Button>
      )}
      <BrandMark className="size-15" />
      <div aria-live="polite" className="contents">
        <AlertDialogTitle className="mt-5 font-serif text-[26px]/[34px] font-medium">
          {copy.title}
        </AlertDialogTitle>
        <AlertDialogDescription className="mt-2 max-w-90 text-[15px]/[22px] text-pretty">
          {copy.line}
        </AlertDialogDescription>
        {copy.waiting && (
          <div className="mt-5.5">
            <WebsiteWaitRow>{copy.waiting}</WebsiteWaitRow>
          </div>
        )}
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <WaitActions
          onClose={onClose}
          onContinue={onContinue}
          stage={wait.stage}
        />
      </div>
    </>
  );
}

function WaitActions({
  onClose,
  onContinue,
  stage,
}: {
  onClose: () => void;
  onContinue: () => void;
  stage: WebsiteWait["stage"];
}) {
  switch (stage) {
    case "google":
    case "plans": {
      return (
        <>
          <Button className="h-9 px-4" onClick={openWebsiteAgain}>
            Open the page again
          </Button>
          <AlertDialogCancel
            className={buttonVariants({
              className: "h-9 border-transparent px-4",
              variant: "ghost-muted",
            })}
          >
            Cancel
          </AlertDialogCancel>
        </>
      );
    }
    case "landed": {
      return (
        <AlertDialogAction
          className="h-9 px-5"
          onClick={onContinue}
          variant="brand"
        >
          Continue
        </AlertDialogAction>
      );
    }
    case "no-plan": {
      return (
        <>
          <AlertDialogAction
            className="h-9 px-4"
            onClick={(event) => {
              // The same dialog goes back to waiting on the website.
              event.preventDefault();
              openWebsiteAgain();
            }}
            variant="brand"
          >
            See plans
          </AlertDialogAction>
          <Button
            className="h-9 px-4"
            onClick={() => {
              openAddProvider();
              onClose();
            }}
          >
            Use my own AI
          </Button>
        </>
      );
    }
  }
}
