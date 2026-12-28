import { type MediaKind } from "@/client/lib/media-kind";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { openDefaultModelModal } from "@/client/atoms/default-model-modal";
import {
  loginModalAtom,
  type LoginModalProps,
} from "@/client/atoms/login-modal";
import { behindWebsiteWaitAtom } from "@/client/atoms/website-wait";
import { ADD_PROVIDER_TITLES } from "@/client/components/add-provider/provider-words";
import { PROVIDER_DIALOG_WIDTH } from "@/client/components/add-provider/sheet-frame";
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
import { pressDefaultOnReturn } from "@/client/components/ui/press-default";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { useDeferredModalState } from "@/client/hooks/use-deferred-modal-state";
import {
  type AfterSignInPage,
  checkInstrumentSignIn,
  type SignInTaker,
} from "@/client/lib/connect-answers";
import { captureException } from "@/client/lib/capture-exception";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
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
  const complete = (picked?: AIGatewayModelURI.Type) => {
    signedInFor.current = null;
    state?.onCompleted?.(picked);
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
  useVideoWakeHold(isOpen && state.props?.makes === "video");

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
  onComplete: (picked?: AIGatewayModelURI.Type) => void;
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
  // A key typed in the sheet, which closing asks about before it goes.
  const [hasTyped, setHasTyped] = useState(false);
  const finish = (asksDefaultModel: boolean) => {
    onComplete();
    // A stopped chat goes on to its own model menu.
    if (asksDefaultModel && !props?.forStoppedChat) {
      openDefaultModelModal({ kind: "sign-in", provider: "instrument" });
    }
  };
  const taker = useSignInTaker(isOpen, { onFinish: finish, onNext: setNext });
  const isShortPage = next?.kind === "invite" || next?.kind === "signed-in";

  return (
    <DialogContent
      aria-describedby={undefined}
      className={cn(
        "flex w-full flex-col gap-0 overflow-hidden bg-background p-0 outline-none focus:outline-none focus-visible:outline-none",
        isBehindWait && "invisible",
      )}
      edits={hasTyped ? "unsaved" : undefined}
      maxWidth={
        isSheet ? PROVIDER_DIALOG_WIDTH : isShortPage ? "480px" : "760px"
      }
      onExitComplete={onExitComplete}
      onKeyDown={pressDefaultOnReturn}
      // The keyboard starts on the dialog itself, with nothing ringed: Return
      // and Esc answer it, and Tab reaches the rows and buttons.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        if (event.currentTarget instanceof HTMLElement) {
          event.currentTarget.focus({ preventScroll: true });
        }
      }}
      overlayClassName={isBehindWait ? "invisible" : undefined}
      showCloseButton={false}
    >
      <DialogTitle className="sr-only">
        {instrumentOnly
          ? "Sign in"
          : ADD_PROVIDER_TITLES[props?.makes ?? "chat"]}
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
          onFinish={finish}
          result={signedIn.result}
        />
      ) : (
        // The page signed in from stays up, held still, while the account is
        // read, so the dialog keeps its size until it closes or moves on.
        <div className="contents" inert={signedIn !== undefined}>
          <SignInFromPage
            forStoppedChat={props?.forStoppedChat}
            freeAccount={freeAccount}
            makes={props?.makes}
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
            onTyped={setHasTyped}
          />
        </div>
      )}
    </DialogContent>
  );
}

/** Holds every waiting chat's video wake until `signal` aborts. */
async function holdVideoWake(signal: AbortSignal) {
  const held = await rpcClient.gateway.videoModels.live.choosing.call(
    undefined,
    { signal },
  );
  for await (const _ of held) {
    // Nothing to read: it is the open call that holds.
  }
}

/**
 * While the sheet asks which provider and model make videos, chats waiting on
 * one wait for the answer: the call stays open for as long as `isAsking`, and
 * a window that goes away ends it as closing the sheet does.
 */
function useVideoWakeHold(isAsking: boolean) {
  useEffect(() => {
    if (!isAsking) {
      return;
    }
    const answered = new AbortController();
    holdVideoWake(answered.signal).catch((error: unknown) => {
      if (!answered.signal.aborted) {
        captureException(error);
      }
    });
    return () => {
      answered.abort();
    };
  }, [isAsking]);
}

/**
 * The dialog as the place a sign-in's next page shows, while it is open: a
 * dialog closed or replaced before the account is read leaves the window to
 * say where the sign-in goes.
 */
function useSignInTaker(
  isOpen: boolean,
  handlers: {
    onFinish: SignInTaker["onFinish"];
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
    onFinish: (asksDefaultModel) => {
      latest.current.onFinish(asksDefaultModel);
    },
    onNext: (next) => {
      latest.current.onNext(next);
    },
  }));
  return taker;
}

/** The page a dialog opens on, where a Google sign-in starts. */
function SignInFromPage({
  forStoppedChat,
  freeAccount,
  makes,
  instrumentOnly,
  onBack,
  onComplete,
  onDismiss,
  onSignedIn,
  onTyped,
  purpose,
}: {
  forStoppedChat?: boolean;
  freeAccount: boolean;
  makes?: MediaKind;
  instrumentOnly: boolean;
  onBack?: () => void;
  onComplete: (picked?: AIGatewayModelURI.Type) => void;
  onDismiss: () => void;
  onSignedIn: (from: "log-in" | "sheet", result: ConnectResult) => void;
  onTyped: (hasTyped: boolean) => void;
  purpose: SignInPurpose;
}) {
  return freeAccount ? (
    <FreeAccountPage
      fit="dialog"
      notNow={onDismiss}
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
      forStoppedChat={forStoppedChat}
      makes={makes}
      onBack={onBack}
      onComplete={onComplete}
      onDone={onDismiss}
      onInstrumentSignedIn={(result) => {
        onSignedIn("sheet", result);
      }}
      onTyped={onTyped}
    />
  );
}
