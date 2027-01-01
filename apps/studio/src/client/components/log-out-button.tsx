import {
  StoppingChats,
  stoppingChatsClause,
  useStoppingChats,
} from "@/client/components/stopping-chats";
import { useDictatesHere } from "@/client/hooks/use-dictates-here";
import { useModelList } from "@/client/hooks/use-model-list";
import { InstrumentLead } from "@/client/components/toast-brand-leads";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import { logOut } from "@/client/lib/log-out";
import { APP_NAME, OUR_MODELS } from "@instrument-org/shared";
import { type ComponentProps, useState } from "react";

/**
 * Sign out of the Instrument account, asking first: it ends the plan's models
 * for every chat on them, and the button sits where a pass through Settings
 * can catch it.
 */
export function LogOutButton(
  props: Omit<ComponentProps<typeof Button>, "children" | "onClick">,
) {
  const [isOpen, setIsOpen] = useState(false);
  const { data: list } = useModelList();
  const dictatesHere = useDictatesHere();
  const stopping = useStoppingChats(
    list?.connections.find(({ type }) => type === OUR_MODELS.providerType)?.id,
    isOpen,
  );
  return (
    <AlertDialog onOpenChange={setIsOpen} open={isOpen}>
      <AlertDialogTrigger asChild>
        <Button {...props}>Sign out</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader lead={<InstrumentLead />}>
          <AlertDialogTitle>Sign out of {APP_NAME}?</AlertDialogTitle>
          <AlertDialogDescription>
            You’ll need to sign in again to use {APP_NAME}’s AI models,{" "}
            {dictatesHere
              ? "web search and image generation"
              : "web search, dictation and image generation"}
            .
            {stopping.chats.length > 0 &&
              ` ${stoppingChatsClause(stopping.chats.length)} until you choose another model or sign in again.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <StoppingChats stopping={stopping} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              void logOut();
            }}
          >
            Sign out
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
