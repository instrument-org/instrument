import {
  loginModalAtom,
  type LoginModalProps,
} from "@/client/atoms/login-modal";
import { behindWebsiteWaitAtom } from "@/client/atoms/website-wait";
import { SetupFooter } from "@/client/components/setup/kit/setup-page";
import { FreeAccountPage } from "@/client/components/setup/steps/free-account";
import { AddProviderSheet } from "@/client/components/studio-modals/add-provider-sheet";
import {
  AfterInstrumentSignIn,
  InstrumentLogInPage,
  useHasOwnAI,
} from "@/client/components/studio-modals/instrument-log-in";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { useDeferredModalState } from "@/client/hooks/use-deferred-modal-state";
import {
  type AfterSignInPage,
  checkInstrumentSignIn,
  type SignInTaker,
} from "@/client/lib/connect-answers";
import { cn } from "@/client/lib/utils";
import { type SignInPurpose } from "@/shared/website-wait";
import { XIcon } from "@phosphor-icons/react/X";
import { useAtom, useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";

/**
 * App-wide login / add-provider modal, mounted once at the window root: the
 * Add a provider sheet, or, for callers that mean Instrument itself, the
 * plain log-in page. A Google sign-in from either goes on to what the
 * account needs next (`AfterInstrumentSignIn`), in place while the dialog
 * is open; the window's check (`ConnectAnswers`) decides, and opens
 * the dialog on that page (`after`) for a sign-in no open dialog shows.
 * Reads `loginModalAtom` (opened via `openLogin`); traps tab navigation while
 * open. Finishing the flow fires the caller's `onCompleted`, and so does
 * closing it once a sign-in has gone through; dismissing before that does not.
 */
export function LoginModal() {
  const [state, setState] = useAtom(loginModalAtom);
  const isOpen = state !== null;
  // Deferred so `DialogContent` stays mounted (and its close animation can
  // play) for a moment after `state` clears to null, instead of unmounting
  // the instant the dialog starts closing.
  const { content, onExitComplete } = useDeferredModalState(state);
  const behindWait = useAtomValue(behindWebsiteWaitAtom);

  // The opening a sign-in went through in, so closing that opening counts as
  // finishing. Every opening is a new state, so one left any other way
  // (dismissed, or replaced by another modal) cannot finish the next.
  const signedInFor = useRef<typeof state>(null);
  const complete = () => {
    signedInFor.current = null;
    state?.onCompleted?.();
    setState(null);
  };
  const close = () => {
    if (state !== null && signedInFor.current === state) {
      complete();
    } else {
      setState(null);
    }
  };

  useModalBack(close, isOpen);

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open={isOpen}
    >
      {content !== null && (
        <LoginModalContent
          isBehindWait={content === behindWait}
          isOpen={isOpen}
          key={content.id}
          onComplete={complete}
          onDismiss={() => {
            setState(null);
          }}
          onExitComplete={onExitComplete}
          onSignedIn={() => {
            signedInFor.current = state;
          }}
          props={content.props}
        />
      )}
    </Dialog>
  );
}

function LoginModalContent({
  isBehindWait,
  isOpen,
  onComplete,
  onDismiss,
  onExitComplete,
  onSignedIn,
  props,
}: {
  /** The wait on the browser shows in this dialog's place. */
  isBehindWait: boolean;
  isOpen: boolean;
  onComplete: () => void;
  onDismiss: () => void;
  onExitComplete: () => void;
  onSignedIn: () => void;
  props?: LoginModalProps;
}) {
  const instrumentOnly = props?.instrumentOnly === true;
  // The mic asked, from someone whose own AI already works: the free
  // account's page, since dictation is one of what it adds.
  const hasOwnAI = useHasOwnAI();
  const freeAccount = props?.reason === "dictation" && hasOwnAI === true;
  // Signed in to Instrument with Google here, and from which page.
  const [signedIn, setSignedIn] = useState<
    { from: "log-in" | "sheet"; result: ConnectResult } | undefined
  >(props?.after && { from: "log-in", result: props.after.result });
  // Where the sign-in goes once the account is read, when it isn't done.
  const [next, setNext] = useState(props?.after?.next);
  const isSheet = !instrumentOnly && next === undefined;
  const taker = useSignInTaker(isOpen, {
    onFinish: onComplete,
    onNext: setNext,
  });

  return (
    <DialogContent
      aria-describedby={undefined}
      className={cn(
        "flex w-full flex-col gap-0 overflow-hidden bg-background p-0 outline-none focus:outline-none focus-visible:outline-none",
        isBehindWait && "invisible",
      )}
      maxWidth={isSheet ? "560px" : "760px"}
      onExitComplete={onExitComplete}
      // Radix auto-focuses the first focusable element on open, painting a
      // focus ring the user never asked for. Prevent it (the focus trap still
      // works once they tab); focus moves to the content container instead.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
      }}
      overlayClassName={isBehindWait ? "invisible" : undefined}
      showCloseButton={false}
    >
      <DialogTitle className="sr-only">
        {instrumentOnly ? "Log in" : "Add an AI provider"}
      </DialogTitle>
      <div className="absolute top-3 right-3 z-10">
        <DialogClose asChild>
          <Button aria-label="Close" type="button" variant="outline">
            <XIcon className="size-4" />
          </Button>
        </DialogClose>
      </div>
      {signedIn && next ? (
        <AfterInstrumentSignIn
          next={next}
          onBack={
            signedIn.from === "sheet"
              ? () => {
                  setSignedIn(undefined);
                  setNext(undefined);
                }
              : undefined
          }
          onFinish={onComplete}
          result={signedIn.result}
        />
      ) : (
        // The page signed in from stays up, held still, while the account is
        // read, so the dialog keeps its size until it closes or moves on.
        <div className="contents" inert={signedIn !== undefined}>
          <SignInFromPage
            freeAccount={freeAccount}
            imagesOnly={props?.imagesOnly === true}
            instrumentOnly={instrumentOnly}
            onBack={props?.onBack}
            onComplete={onComplete}
            onDismiss={onDismiss}
            purpose={props?.reason ?? "models"}
            onSignedIn={(from, result) => {
              if (result.isSaid) {
                onComplete();
                return;
              }
              onSignedIn();
              setSignedIn({ from, result });
              checkInstrumentSignIn(result, taker);
            }}
          />
        </div>
      )}
    </DialogContent>
  );
}

/**
 * The dialog as the place a sign-in's next page shows, while it is open: a
 * dialog closed or replaced before the account is read leaves the window to
 * say where the sign-in goes.
 */
function useSignInTaker(
  isOpen: boolean,
  handlers: {
    onFinish: () => void;
    onNext: (next: AfterSignInPage) => void;
  },
): SignInTaker {
  const active = useRef(false);
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
    active.current = isOpen;
    return () => {
      active.current = false;
    };
  });
  const [taker] = useState<SignInTaker>(() => ({
    isActive: () => active.current,
    onFinish: () => {
      latest.current.onFinish();
    },
    onNext: (next) => {
      latest.current.onNext(next);
    },
  }));
  return taker;
}

/** The page a dialog opens on, where a Google sign-in starts. */
function SignInFromPage({
  freeAccount,
  imagesOnly,
  instrumentOnly,
  onBack,
  onComplete,
  onDismiss,
  onSignedIn,
  purpose,
}: {
  freeAccount: boolean;
  imagesOnly: boolean;
  instrumentOnly: boolean;
  onBack?: () => void;
  onComplete: () => void;
  onDismiss: () => void;
  onSignedIn: (from: "log-in" | "sheet", result: ConnectResult) => void;
  purpose: SignInPurpose;
}) {
  return freeAccount ? (
    <FreeAccountPage
      calledOut="Dictation"
      fit="dialog"
      footer={
        <SetupFooter
          next="none"
          skip={{ label: "Not now", onClick: onDismiss }}
        />
      }
      onSignedIn={(result) => {
        onSignedIn("log-in", result);
      }}
      purpose={purpose}
    />
  ) : instrumentOnly ? (
    <InstrumentLogInPage
      onDismiss={onDismiss}
      onSignedIn={(result) => {
        onSignedIn("log-in", result);
      }}
      purpose={purpose}
    />
  ) : (
    <AddProviderSheet
      imagesOnly={imagesOnly}
      onBack={onBack}
      onComplete={onComplete}
      onDone={onDismiss}
      onInstrumentSignedIn={(result) => {
        onSignedIn("sheet", result);
      }}
    />
  );
}
