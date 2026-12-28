import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { defaultModelModalAtom } from "@/client/atoms/default-model-modal";
import {
  DefaultButton,
  PROVIDER_DIALOG_WIDTH,
  SheetFrame,
} from "@/client/components/add-provider/sheet-frame";
import { type LastConnection } from "@/client/components/setup/last-connection";
import {
  MAIN_MODEL_TITLE,
  MainModelList,
  useMainModelChoice,
} from "@/client/components/setup/steps/model";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { pressDefaultOnReturn } from "@/client/components/ui/press-default";
import { useDeferredModalState } from "@/client/hooks/use-deferred-modal-state";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { XIcon } from "@phosphor-icons/react/X";
import { useAtom } from "jotai";

/**
 * The Add a provider sheet's model step in a dialog of its own, for a
 * connection made anywhere else (`openDefaultModelModal`). Skip and closing
 * it leave the default where it is.
 */
export function DefaultModelModal() {
  const [state, setState] = useAtom(defaultModelModalAtom);
  const { content, onExitComplete, openKey } = useDeferredModalState(state);
  const close = () => {
    setState(null);
  };
  useModalBack(close, state !== null);
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open={state !== null}
    >
      {content && (
        <DialogContent
          aria-describedby={undefined}
          className="flex w-full flex-col gap-0 overflow-hidden bg-background p-0 outline-none focus:outline-none focus-visible:outline-none"
          key={openKey}
          maxWidth={PROVIDER_DIALOG_WIDTH}
          onExitComplete={onExitComplete}
          onKeyDown={pressDefaultOnReturn}
          // The keyboard starts on the dialog itself, as in Add a provider.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) {
              event.currentTarget.focus({ preventScroll: true });
            }
          }}
          showCloseButton={false}
        >
          <DialogTitle className="sr-only">{MAIN_MODEL_TITLE}</DialogTitle>
          <div className="absolute top-3 right-3 z-10">
            <DialogClose asChild>
              <Button aria-label="Close" type="button" variant="outline">
                <XIcon className="size-4" />
              </Button>
            </DialogClose>
          </div>
          <DefaultModelPage
            connection={content.connection}
            onSaved={close}
            onSkip={close}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}

/**
 * Setup's main model step in a dialog: the same list and line, with Skip
 * leaving the default where it is and Done making the one picked the
 * default for new chats.
 */
export function DefaultModelPage({
  connection,
  forStoppedChat = false,
  onSaved,
  onSkip,
}: {
  /** What was just connected, whose models the list holds to. */
  connection?: LastConnection;
  /** Starts on the new provider's model, for a chat to go on with. */
  forStoppedChat?: boolean;
  /** The model made the default, absent when none was listed to pick. */
  onSaved: (modelURI?: AIGatewayModelURI.Type) => void;
  onSkip: () => void;
}) {
  const choice = useMainModelChoice(connection, {
    startsOnNew: forStoppedChat,
  });
  return (
    <SheetFrame
      footer={
        <>
          <Button onClick={onSkip} variant="ghost">
            Skip
          </Button>
          <DefaultButton
            disabled={choice.isLoading || choice.isSaving}
            onClick={() => {
              choice.save(onSaved);
            }}
          >
            {choice.doneLabel("Done")}
          </DefaultButton>
        </>
      }
      line={choice.subtitle}
      title={MAIN_MODEL_TITLE}
    >
      <MainModelList choice={choice} className="mt-5" />
    </SheetFrame>
  );
}
