import {
  type SharedTip,
  type SharedTooltipLook,
  useSharedTooltips,
  useSharedTooltipTrigger,
} from "@/client/components/toolbar-tooltip-surface";
import { showsFocusRing } from "@/client/lib/focus-ring";
import { rpcClient } from "@/client/rpc/client";
import { groupPictureKey } from "@/shared/hover-pictures";
import { safe } from "@orpc/client";
import {
  type FocusEvent,
  type PointerEvent,
  useId,
  useRef,
  useState,
} from "react";

import { type ClosedGroup } from "./closed-groups";
import { HoverPicture } from "./hover-picture";
import { GROUP_SHOWS } from "./hover-pictures";

/**
 * The last picture of a closed group, in the shared tooltip its row or card
 * stands under, as an open group's row shows its own. It is read only as the
 * pointer or a visible focus comes to the row, so a long list reads none.
 * With none there is no card. Answers the trigger's handlers.
 */
export function useClosedGroupPicture(
  { sides }: ClosedGroup,
  look: SharedTooltipLook,
) {
  const group = sides[0].up.group;
  const id = useId();
  const tooltips = useSharedTooltips();
  const [picture, setPicture] = useState<string>();
  /** The row while the pointer or the focus is on it. */
  const reached = useRef<HTMLElement>(null);
  const trigger = useSharedTooltipTrigger(
    tooltips,
    id,
    picture === undefined ? null : tipOf(picture, look),
  );
  const read = async (row: HTMLElement, at: "focus" | "pointer") => {
    reached.current = row;
    if (group === undefined) {
      return;
    }
    const { data } = await safe(
      rpcClient.hoverPictures.read.call({
        wanted: [{ key: groupPictureKey(group), shows: GROUP_SHOWS }],
      }),
    );
    const url = data?.[0]?.url;
    const shown = url !== undefined && (await loads(url)) ? url : undefined;
    setPicture(shown);
    // A pointer that came to rest meanwhile sends no move to show it by.
    if (shown !== undefined && reached.current === row) {
      tooltips?.reach(id, row, tipOf(shown, look), at);
    }
  };
  return {
    ...trigger,
    onBlur: () => {
      reached.current = null;
      trigger.onBlur?.();
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      trigger.onFocus?.(event);
      if (showsFocusRing(event.currentTarget)) {
        void read(event.currentTarget, "focus");
      }
    },
    onPointerDown: () => {
      reached.current = null;
      trigger.onPointerDown?.();
    },
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "touch" && event.buttons === 0) {
        void read(event.currentTarget, "pointer");
      }
    },
    onPointerLeave: () => {
      reached.current = null;
      trigger.onPointerLeave?.();
    },
  };
}

function tipOf(url: string, look: SharedTooltipLook): SharedTip {
  return {
    content: (
      <div className="w-80">
        <HoverPicture url={url} />
      </div>
    ),
    look,
  };
}

/** Loads a picture ahead of its card, so the card opens at its shape; false for one that is gone. */
function loads(url: string) {
  return new Promise<boolean>((resolve) => {
    const image = new Image();
    image.addEventListener("load", () => {
      resolve(true);
    });
    image.addEventListener("error", () => {
      resolve(false);
    });
    image.src = url;
  });
}
