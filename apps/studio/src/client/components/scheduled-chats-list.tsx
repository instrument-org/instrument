import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { Checkbox } from "@/client/components/ui/checkbox";
import {
  accountLabelOf,
  type AccountLabels,
} from "@/client/hooks/use-account-labels";
import { ChatTypeIcon } from "@/client/components/window/chat-glyph";
import { type ScheduledChat } from "@/client/hooks/use-scheduled-chats-here";
import { type ModelsHere, reachModel } from "@/client/lib/model-status";
import { howOftenWords } from "@/client/lib/schedule-times";
import { cn } from "@/client/lib/utils";
import {
  type AIGatewayModelURI,
  modelNameFromURI,
  readModelURI,
} from "@instrument-org/ai-gateway/client";
import { APP_NAME, OUR_MODELS } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";

/** The scheduled chats a dialog is about, each with how often it runs and its model, and a box where the person picks among them. */
export function ScheduledChatsList({
  accountLabels,
  chats,
  here,
  pick,
}: {
  /** The accounts to name after a chat's model, where the dialog is about which account it runs on. */
  accountLabels?: AccountLabels;
  chats: readonly ScheduledChat[];
  here: ModelsHere;
  pick?: {
    isPicked: (id: ChatId) => boolean;
    onPick: (id: ChatId, picked: boolean) => void;
  };
}) {
  return (
    <ul className="flex flex-col rounded-xl bg-foreground/4 px-3 py-1">
      {chats.map(({ chat, modelURI, schedule }) => {
        const { id, title } = chat;
        const accountLabel =
          accountLabels &&
          accountLabelOf(accountLabels, reachModel(here, modelURI).uri);
        const row = (
          <>
            {pick && (
              <Checkbox
                aria-label={title}
                checked={pick.isPicked(id)}
                onCheckedChange={(value) => {
                  pick.onPick(id, value === true);
                }}
              />
            )}
            <ChatTypeIcon
              chat={chat}
              className="size-3.75 shrink-0 text-foreground/65"
            />
            <span className="min-w-0 flex-1 truncate font-medium">
              {title}
              <span className="ml-2 font-normal text-muted-foreground">
                {howOftenWords(schedule.rule)}
              </span>
            </span>
            <span className="flex max-w-1/2 min-w-0 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <ModelMark className="size-3.5" here={here} uri={modelURI} />
              <span className="truncate">
                {modelNameHere(here, modelURI)}
                {accountLabel && ` · ${accountLabel}`}
              </span>
            </span>
          </>
        );
        const className = "flex h-9 items-center gap-3 text-[13px]";
        return (
          <li key={id}>
            {pick ? (
              <label className={cn(className, "cursor-default")}>{row}</label>
            ) : (
              <div className={className}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A model's name in a sentence or a list, where the picker's "Auto" says too little on its own. */
export function modelNameHere(here: ModelsHere, uri: AIGatewayModelURI.Type) {
  const { model } = reachModel(here, uri);
  return model?.providerId === OUR_MODELS.text.id
    ? `${APP_NAME} Auto`
    : (model?.name.trim() ?? modelNameFromURI(uri) ?? uri);
}

/** The mark of what a model is reached through, as the picker's button shows it. */
export function ModelMark({
  className,
  here,
  uri,
}: {
  className: string;
  here: ModelsHere;
  uri: AIGatewayModelURI.Type;
}) {
  const provider =
    reachModel(here, uri).model?.params.provider ?? readModelURI(uri)?.provider;
  return (
    provider && (
      <AIProviderIcon className={cn("shrink-0", className)} type={provider} />
    )
  );
}
