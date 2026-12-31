import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import {
  ProviderMoreMenu,
  DISABLED_LINE,
  DisableItem,
} from "@/client/components/settings/provider-switch";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsRow,
  SettingsRowLogo,
} from "@/client/components/settings/settings-layout";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import { type ProviderMetadata } from "@instrument-org/ai-gateway/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { AIProviderIcon } from "./ai-provider-icon";
import {
  StoppingChats,
  stoppingChatsClause,
  useStoppingChats,
} from "@/client/components/stopping-chats";
import { ProviderLead } from "./toast-brand-leads";

const formatCredits = (credits: number) => {
  return credits.toFixed(2);
};

/** The server a custom provider points at, without the path that follows. */
const hostOf = (url: string) => URL.parse(url)?.host ?? url;

/**
 * A provider added with a key, as a row of the Keys and local models card: its mark, its
 * name, one line (what is left to spend where the provider says, else where
 * it points or what it is), and at the right the more menu, then Manage.
 */
export function ProviderConfigListItem({
  className,
  config,
  metadata,
  off = false,
  onConfigure,
  onSetEnabled,
}: {
  className?: string;
  config: ClientAIProviderConfig;
  metadata?: ProviderMetadata;
  /** Disabled: grayed, saying so, with Enable after Manage. */
  off?: boolean;
  onConfigure: () => void;
  onSetEnabled: (enabled: boolean) => void;
}) {
  const { data: openRouterCredits, isLoading: isLoadingCredits } = useQuery({
    ...rpcClient.workspace.providerConfig.credits.queryOptions({
      input: { id: config.id },
    }),
    // Only OpenRouter supports credit querying right now
    enabled: config.type === "openrouter" && !off,
    refetchInterval: 30_000,
  });

  // Removing forgets the key, so it asks first.
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const displayName = config.displayName || metadata?.name;
  const label = displayName ?? "this provider";
  const originalName = metadata?.name;
  const showOriginalName =
    config.displayName && originalName && config.displayName !== originalName;

  // Only OpenRouter says what is left, and that says more than what it is.
  const line = off
    ? DISABLED_LINE
    : config.type === "openrouter"
      ? isLoadingCredits
        ? "Loading credits…"
        : openRouterCredits?.credits
          ? `$${formatCredits(openRouterCredits.credits.remaining)} remaining`
          : "Couldn’t load credits"
      : config.type === "openai-compatible" && config.baseURL
        ? hostOf(config.baseURL)
        : (metadata?.description ?? "Metadata not found");

  return (
    <>
      <SettingsRow
        // Disabled, the mark and the words gray and the buttons stay as they are.
        className={cn(
          off && "*:not-last:opacity-50 *:not-last:grayscale",
          className,
        )}
        description={
          off ? (
            line
          ) : (
            <span className="block truncate">
              {showOriginalName ? `${originalName} · ${line}` : line}
            </span>
          )
        }
        lead={
          <SettingsRowLogo>
            <AIProviderIcon type={config.type} />
          </SettingsRowLogo>
        }
        title={<span className="min-w-0 truncate">{displayName}</span>}
        {...settingAnchor(`provider:${config.id}`)}
      >
        <ProviderMoreMenu label={label}>
          {!off && (
            <DisableItem
              onSelect={() => {
                onSetEnabled(false);
              }}
            />
          )}
          <DropdownMenuItem
            onSelect={() => {
              setConfirmingRemove(true);
            }}
            variant="destructive"
          >
            Remove…
          </DropdownMenuItem>
        </ProviderMoreMenu>
        <Button
          onClick={onConfigure}
          size="sm"
          variant={off ? "ghost-muted" : "default"}
        >
          Manage
        </Button>
        {off && (
          <Button
            onClick={() => {
              onSetEnabled(true);
            }}
            size="sm"
          >
            Enable
          </Button>
        )}
      </SettingsRow>
      <ConfirmRemoveProvider
        hasKey={config.maskedApiKey !== ""}
        id={config.id}
        label={label}
        onOpenChange={setConfirmingRemove}
        open={confirmingRemove}
        type={config.type}
      />
    </>
  );
}

/** Asks before removing a saved key, since removing forgets it. */
export function ConfirmRemoveProvider({
  hasKey,
  id,
  label,
  onOpenChange,
  onRemoved,
  open,
  type,
}: {
  /** Whether a key is saved for it, which a local model has none of. */
  hasKey: boolean;
  id: ClientAIProviderConfig["id"];
  label: string;
  onOpenChange: (open: boolean) => void;
  onRemoved?: () => void;
  open: boolean;
  type: ClientAIProviderConfig["type"];
}) {
  const remove = useMutation(
    rpcClient.workspace.providerConfig.remove.mutationOptions(),
  );
  const stopping = useStoppingChats(id, open);
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader lead={<ProviderLead type={type} />}>
          <AlertDialogTitle>Remove {label}?</AlertDialogTitle>
          <AlertDialogDescription>
            {hasKey && "The saved key will be deleted. "}
            Chats using its models will need a different model.
            {stopping.chats.length > 0 &&
              ` ${stoppingChatsClause(stopping.chats.length)} until you choose one.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <StoppingChats stopping={stopping} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              remove.mutate(
                { id },
                {
                  onError: (error) => {
                    toast.error(`Couldn’t remove ${label}`, {
                      cause: error,
                    });
                  },
                  onSuccess: onRemoved,
                },
              );
            }}
            variant="destructive"
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
