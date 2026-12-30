import { useIconOnGround } from "@/client/lib/dark-icon";
import { cn } from "@/client/lib/utils";
import { type ComponentProps } from "react";

/**
 * A site's or page's icon, lightened on a dark ground where it is too dark to
 * see there: light and dark trade places and the hue stays.
 */
export function LegibleIcon({
  alt,
  className,
  src,
  theme,
  ...props
}: Omit<ComponentProps<"img">, "crossOrigin" | "src"> & {
  src: string;
  /** The theme of what the icon sits on, where it is not the screen's. */
  theme?: "dark" | "light" | undefined;
}) {
  const shown = useIconOnGround(src, theme);
  return (
    <img
      alt={alt}
      {...props}
      className={cn(
        className,
        shown?.isLightened && "hue-rotate-180 invert",
        !shown && "opacity-0",
      )}
      // Asked for as the reading asks, so both are one load.
      crossOrigin="anonymous"
      src={shown?.src ?? src}
    />
  );
}
