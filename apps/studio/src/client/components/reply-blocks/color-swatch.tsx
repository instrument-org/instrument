import type { ReactNode } from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { useTimedFlag } from "@/client/hooks/use-timed-flag";
import {
  hexOf,
  hslOf,
  oklchOf,
  type Rgba,
  rgbOf,
} from "@/client/lib/css-color";
import { cn } from "@/client/lib/utils";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { CopyIcon } from "@phosphor-icons/react/Copy";

// A see-through color is laid over a checkerboard, so its alpha shows.
const CHECKERBOARD =
  "repeating-conic-gradient(#d4d4d4 0 25%, #fff 0 50%) 0 0 / 6px 6px";

/**
 * A square painted with a color as written, so a color outside sRGB shows as
 * itself on a display that has it. The hairline keeps white visible on a light
 * page and black on a dark one.
 */
export function ColorSwatch({
  className,
  css,
}: {
  className?: string;
  css: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block shrink-0 rounded-[0.1875em] ring-1 ring-foreground/15 ring-inset",
        className,
      )}
      style={{ background: `linear-gradient(${css}, ${css}), ${CHECKERBOARD}` }}
    />
  );
}

function ValueRow({ label, value }: { label: string; value: string }) {
  const { active: copied, trigger } = useTimedFlag();
  return (
    <button
      aria-label={`Copy ${value}`}
      className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-hidden"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(trigger);
      }}
      type="button"
    >
      <span className="w-12 shrink-0 text-xs text-muted-foreground">
        {label}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]">
        {value}
      </span>
      {copied ? (
        <CheckIcon className="shrink-0 text-muted-foreground" size={14} />
      ) : (
        <CopyIcon className="shrink-0 text-muted-foreground" size={14} />
      )}
    </button>
  );
}

/**
 * A color opened from its swatch: large, with its value in the notations
 * people paste, each copied by a click.
 */
function ColorCard({ color, css }: { color: Rgba; css: string }) {
  return (
    <>
      <ColorSwatch className="mb-2 block h-20 w-full rounded-lg" css={css} />
      <ValueRow label="Hex" value={hexOf(color)} />
      <ValueRow label="RGB" value={rgbOf(color)} />
      <ValueRow label="HSL" value={hslOf(color)} />
      <ValueRow label="OKLCH" value={oklchOf(color)} />
    </>
  );
}

/** Makes `children` the button that opens a color's card. */
export function ColorPopover({
  children,
  className,
  color,
  css,
}: {
  children: ReactNode;
  className?: string;
  color: Rgba;
  css: string;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          aria-label={`Show ${css}`}
          className={cn("outline-hidden", className)}
          type="button"
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="p-2">
        <ColorCard color={color} css={css} />
      </PopoverContent>
    </Popover>
  );
}
