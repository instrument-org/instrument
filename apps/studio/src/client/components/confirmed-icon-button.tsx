import { useTimedFlag } from "@/client/hooks/use-timed-flag";
import { type ComponentProps } from "react";

import { CopyCheckIcon } from "./icons/two-state-icons";
import { IconButton } from "./icon-button";

/**
 * A copy icon button that says it copied: its icon folds into a check for a
 * moment once what the click started has worked, and the tooltip says what
 * was done. The same moment the copy button keeps, from the same
 * timer, so a second click starts it over and an unmount ends it.
 */
export function ConfirmedIconButton({
  onClick,
  successTooltip = "Done!",
  tooltip,
  ...rest
}: Omit<ComponentProps<typeof IconButton>, "icon" | "onClick"> & {
  /** A rejection leaves the check off. */
  onClick: () => Promise<void> | void;
  successTooltip?: string;
}) {
  const { active: showCheck, trigger } = useTimedFlag();

  const handleClick = async () => {
    await onClick();
    trigger();
  };

  return (
    <IconButton
      icon={<CopyCheckIcon className="size-3.5" isCopied={showCheck} />}
      onClick={() => void handleClick()}
      tooltip={showCheck ? successTooltip : tooltip}
      {...rest}
    />
  );
}
