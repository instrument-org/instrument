import { openSettings } from "@/client/atoms/settings-modal";
import {
  useFinishSetup,
  useIsSetupUp,
  useSetupState,
} from "@/client/components/setup/use-setup-state";
import { WORKSPACE_COLOR_HEX } from "@/client/components/window/workspace-colors";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { useMutation } from "@tanstack/react-query";
import { type ComponentProps } from "react";

import { DeveloperErrors } from "./developer-errors";
import { DeveloperMenu } from "./developer-menu";
import { STRIP_TIER } from "./strip-tiers";
import { useBuildFacts } from "./use-build-facts";

/**
 * The band along the foot of a preview or development build's window in
 * developer mode: which build this is, opening the developer's menu, the API
 * server where it isn't production, and anything that went wrong, with the
 * debug pages and developer tools a press away.
 */
export function DeveloperStrip({
  onOpenDebugPages,
}: {
  onOpenDebugPages?: () => void;
}) {
  const isSetupUp = useIsSetupUp();
  const setupState = useSetupState();
  // Finishing answers every step, but with no workspace the folder step stays
  // up whatever the record says (`currentSetupStep`), so until it places one
  // there is nothing to skip.
  const canSkipSetup = isSetupUp && setupState?.facts.hasWorkspace === true;
  const { otherApi } = useBuildFacts();
  const { mutate: toggleDevTools } = useMutation(
    rpcClient.debug.toggleDevTools.mutationOptions(),
  );
  const skipSetup = useFinishSetup();

  return (
    <div
      className="@container flex h-6 shrink-0 items-stretch overflow-hidden border-t border-white/8 bg-ink pr-4 font-mono text-[11px] leading-none text-white/90"
      data-developer-strip
    >
      {onOpenDebugPages && !isSetupUp ? (
        <DeveloperMenu onOpenDebugPages={onOpenDebugPages}>
          <BuildButton />
        </DeveloperMenu>
      ) : (
        <BuildButton disabled />
      )}
      {canSkipSetup && (
        <StripButton onClick={skipSetup}>Skip setup</StripButton>
      )}
      {otherApi !== undefined && (
        <StripButton
          className={STRIP_TIER.api}
          disabled={isSetupUp}
          onClick={() => {
            openSettings({ setting: "api-server", tab: "Developer" });
          }}
        >
          <span className="text-white/50">api</span>
          {otherApi}
        </StripButton>
      )}
      <div className="flex-1" />
      {onOpenDebugPages && !isSetupUp && (
        <StripButton className={STRIP_TIER.debug} onClick={onOpenDebugPages}>
          debug pages
        </StripButton>
      )}
      <StripButton
        className={STRIP_TIER.debug}
        onClick={() => {
          toggleDevTools();
        }}
      >
        devtools
      </StripButton>
      <DeveloperErrors />
    </div>
  );
}

function BuildButton(props: ComponentProps<"button">) {
  const { driveColor, env, name, version } = useBuildFacts();
  return (
    <button
      className="flex min-w-0 items-center gap-2 overflow-hidden bg-white/12 pr-3 pl-4 hover:bg-white/16 aria-expanded:bg-white/20"
      style={
        env === "preview"
          ? {
              backgroundColor: `color-mix(in oklab, ${WORKSPACE_COLOR_HEX.purple} 45%, transparent)`,
            }
          : undefined
      }
      type="button"
      {...props}
    >
      <span className="shrink-0 font-medium whitespace-nowrap text-white">
        {env}
      </span>
      {driveColor !== undefined && (
        <span
          className="size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: driveColor }}
        />
      )}
      {name ? (
        <span className="min-w-0 truncate text-white/75">{name}</span>
      ) : null}
      {version !== undefined && (
        <span
          className={cn(
            "shrink-0 whitespace-nowrap text-white/60",
            STRIP_TIER.version,
          )}
        >
          {version}
        </span>
      )}
    </button>
  );
}

/** A cell keeps its width: the build's name is what gives (`STRIP_TIER`). */
function StripButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      className={cn(
        "flex h-full shrink-0 items-center gap-1.5 px-2.5 whitespace-nowrap text-white/75 hover:bg-white/8 hover:text-white disabled:bg-transparent",
        className,
      )}
      type="button"
      {...props}
    />
  );
}
