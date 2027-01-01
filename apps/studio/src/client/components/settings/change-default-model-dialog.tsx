import {
  ModelMark,
  modelNameHere,
  ScheduledChatsList,
} from "@/client/components/scheduled-chats-list";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { useSignInAccounts } from "@/client/hooks/use-sign-in-accounts";
import { accountLabelOf } from "@/client/lib/sign-in-accounts";
import { type ScheduledChat } from "@/client/hooks/use-scheduled-chats-here";
import { type ModelsHere, reachModel } from "@/client/lib/model-status";
import { cn } from "@/client/lib/utils";
import { isSignInAccountType, SIGN_IN_ACCOUNT_NAMES } from "@/shared/notices";
import {
  type AIGatewayModelURI,
  modelNameFromURI,
} from "@instrument-org/ai-gateway/client";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { useId, useState } from "react";

/**
 * Asked before the default model changes while chats run on a schedule with
 * another model: a scheduled chat keeps its model unless the person says
 * otherwise, so each is listed with a box, checked to start with. Nothing is
 * saved until Change.
 */
export function ChangeDefaultModelDialog({
  chats,
  from,
  here,
  onCancel,
  onChange,
  to,
}: {
  /** The scheduled chats on another model than `to`. */
  chats: readonly ScheduledChat[];
  /** The default as it stands; none before one was chosen. */
  from: AIGatewayModelURI.Type | undefined;
  here: ModelsHere;
  onCancel: () => void;
  /** The chats to change along with the default. */
  onChange: (picked: readonly ScheduledChat[]) => void;
  to: AIGatewayModelURI.Type;
}) {
  const headingId = useId();
  const accounts = useSignInAccounts();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
      open
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Change your default model?</AlertDialogTitle>
          <AlertDialogDescription>
            New chats will start with {modelNameHere(here, to)}.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex shrink-0 items-center gap-2.5">
          {from && (
            <>
              <ModelCard
                accountLabel={accountLabelOf(accounts, from)}
                here={here}
                isLeaving
                label="Now"
                uri={from}
              />
              <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground" />
            </>
          )}
          <ModelCard
            accountLabel={accountLabelOf(accounts, to)}
            here={here}
            label="New"
            uri={to}
          />
        </div>
        <AlertDialogBody>
          <div aria-labelledby={headingId} role="group">
            <div className="mb-1.5 text-[13px] font-medium" id={headingId}>
              {chats.length === 1
                ? "Also change this scheduled chat"
                : "Also change these scheduled chats"}
            </div>
            <ScheduledChatsList
              accounts={accounts}
              chats={chats}
              here={here}
              pick={{
                isPicked: (id) => !left.has(id),
                onPick: (id, picked) => {
                  const next = new Set(left);
                  if (picked) {
                    next.delete(id);
                  } else {
                    next.add(id);
                  }
                  setLeft(next);
                },
              }}
            />
          </div>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onChange(chats.filter(({ chat }) => !left.has(chat.id)));
            }}
            variant="brand"
          >
            Change
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ModelCard({
  accountLabel,
  here,
  isLeaving = false,
  label,
  uri,
}: {
  /** What its account is called, where the subscription has several. */
  accountLabel: string | undefined;
  here: ModelsHere;
  isLeaving?: boolean;
  label: string;
  uri: AIGatewayModelURI.Type;
}) {
  const { model } = reachModel(here, uri);
  const provider = model?.params.provider;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-1 rounded-xl px-3 py-2.5 ring-1 ring-border",
        isLeaving && "text-muted-foreground",
      )}
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <ModelMark className="size-4" here={here} uri={uri} />
        <span className="truncate">
          {model?.name.trim() ?? modelNameFromURI(uri) ?? uri}
        </span>
      </span>
      {model && provider && (
        <span className="truncate text-xs text-muted-foreground">
          {accountLabel ??
            (isSignInAccountType(provider)
              ? `${SIGN_IN_ACCOUNT_NAMES[provider]} subscription`
              : model.providerName)}
        </span>
      )}
    </div>
  );
}
