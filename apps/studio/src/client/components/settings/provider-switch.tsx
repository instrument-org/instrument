import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type AIProviderConfigId, APP_NAME } from "@instrument-org/shared";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";

/** What a row says in place of its line while its provider is off. */
export const DISABLED_LINE = `Disabled, so ${APP_NAME} won’t use it until you enable it again.`;

/**
 * Which providers are disabled, and the switch. Disabling one is kept
 * behind each row's more menu, since few people need it; enabling it again
 * is a button on the grayed row.
 */
export function useProviderSwitch() {
  const { data: disabled } = useQuery(
    rpcClient.workspace.providerConfig.live.disabled.experimental_liveOptions(),
  );
  // Taken apart, since the result is a new object every render and `mutate`
  // is the same function throughout.
  const { mutate: saveEnabled } = useMutation(
    rpcClient.workspace.providerConfig.setEnabled.mutationOptions(),
  );
  return {
    /** Whether which are disabled has been read. */
    isRead: disabled !== undefined,
    isOff: (id: string) => disabled?.some((entry) => entry === id) ?? false,
    setEnabled: (id: AIProviderConfigId, enabled: boolean) => {
      saveEnabled({ enabled, id });
    },
  };
}

/** Enables a disabled provider from wherever it is listed, then goes on with it. */
export function EnableProvider({
  id,
  name,
  onEnabled,
}: {
  id: AIProviderConfigId;
  name: string;
  onEnabled: () => Promise<void> | void;
}) {
  const enable = useMutation(
    rpcClient.workspace.providerConfig.setEnabled.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t enable ${name}`, { cause: error });
      },
      // Given here rather than to `mutate`: the list the button is in reads
      // the provider as enabled first, which takes the button away.
      onSuccess: () => onEnabled(),
    }),
  );
  return (
    <Button
      aria-label={`Enable ${name}`}
      disabled={enable.isPending}
      onClick={() => {
        enable.mutate({ enabled: true, id });
      }}
      size="sm"
    >
      Enable
    </Button>
  );
}

/**
 * The "⋯" button of a provider's row, opening `children` as its items. It
 * goes before the row's button, so the buttons of every row line up at the
 * card's edge.
 */
export function ProviderMoreMenu({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost-muted">
          <DotsThreeIcon className="size-4" />
          <span className="sr-only">{`More for ${label}`}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DisableItem({ onSelect }: { onSelect: () => void }) {
  return <DropdownMenuItem onSelect={onSelect}>Disable</DropdownMenuItem>;
}
