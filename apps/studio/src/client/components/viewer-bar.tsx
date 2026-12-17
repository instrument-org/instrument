import { ViewerToolbar } from "@/client/components/document-viewers/viewer-toolbar";
import {
  TOOLBAR_CONTROL_CLASSNAME,
  TOOLBAR_ICON_BUTTON_CLASSNAME,
} from "@/client/components/toolbar-control";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { useDropToFit } from "@/client/hooks/use-drop-to-fit";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { cn, currentOs } from "@/client/lib/utils";
import {
  type ViewerBarControl,
  viewerKeyAccelerator,
} from "@/shared/viewer-bar";
import { BUILT_IN_VIEW, type ViewerInfo } from "@/shared/viewers";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { Fragment, useRef, useState } from "react";

import { ViewerMark } from "./window/viewer-mark";
import { InstrumentGlyph } from "./wordmark";

const WORD_BUTTON_CLASSNAME = cn(
  TOOLBAR_CONTROL_CLASSNAME,
  "h-7 px-2 text-[13px] aria-pressed:bg-foreground/8 aria-pressed:text-foreground",
);

/**
 * The bar over a viewer an agent wrote: the viewer's icon and name, whose menu picks
 * what the file's type is shown with (every viewer for it, then Default or
 * No Viewer) and asks for changes to the viewer, then the
 * controls the viewer set (`instrument.bar.set`, `shared/viewer-bar.ts`)
 * after a divider.
 * Each control's tooltip shows its key. Controls that don't fit fold from
 * the last into a ⋯ at the bar's end (`useDropToFit`), whose menu lists
 * them; the name never folds.
 */
export function ViewerBar({
  controls,
  hasOwnView,
  onChoose,
  onDetails,
  onImprove,
  onPress,
  viewer,
  viewers,
}: {
  controls: ViewerBarControl[];
  /** Whether the app has a view of the file's type, which the menu calls Default. */
  hasOwnView: boolean;
  /** Picks a viewer by its id, or the app's own view (`BUILT_IN_VIEW`), for every file of the type. */
  onChoose: (view: string) => void;
  onDetails: (() => void) | undefined;
  onImprove: (() => void) | undefined;
  onPress: (press: { id: string; value?: boolean | string }) => void;
  viewer: ViewerInfo;
  /** The viewers that open the file's type, the one shown among them. */
  viewers: readonly ViewerInfo[];
}) {
  const hintOf = (key: string | undefined) =>
    key === undefined ? undefined : viewerKeyAccelerator(key, currentOs());
  const keysOf = (key: string | undefined) => {
    const accelerator = hintOf(key);
    return accelerator === undefined ? null : (
      <DropdownMenuShortcut>
        {formatAcceleratorText(accelerator)}
      </DropdownMenuShortcut>
    );
  };
  const row = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useDropToFit({
    content,
    dropOrder: controls.map(
      (_, index) =>
        `[data-bar-control="${String(controls.length - 1 - index)}"]`,
    ),
    row,
    slot,
  });
  // The controls folded as the ⋯ menu last opened, by their place in the bar.
  const [folded, setFolded] = useState<number[]>([]);
  return (
    <ViewerToolbar>
      <div
        className="group/viewer-bar flex min-w-0 flex-1 items-center gap-1.5"
        ref={row}
      >
        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(
              TOOLBAR_CONTROL_CLASSNAME,
              "flex h-7 max-w-48 items-center gap-1 px-2 text-[13px] font-medium text-foreground",
            )}
          >
            <ViewerMark className="size-4 shrink-0" viewer={viewer} />
            <span className="truncate">{viewer.name}</span>
            <CaretDownIcon className="size-3 shrink-0 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {viewers.map((each) => (
              <DropdownMenuCheckboxItem
                checked={each.id === viewer.id}
                key={each.id}
                onCheckedChange={() => {
                  if (each.id !== viewer.id) {
                    onChoose(each.id);
                  }
                }}
              >
                {each.name}
              </DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuCheckboxItem
              checked={false}
              onCheckedChange={() => {
                onChoose(BUILT_IN_VIEW);
              }}
            >
              {hasOwnView ? "Default" : "No Viewer"}
            </DropdownMenuCheckboxItem>
            {(onImprove ?? onDetails) && <DropdownMenuSeparator />}
            {onImprove && (
              <DropdownMenuItem onClick={onImprove}>
                <InstrumentGlyph
                  className="text-brand-600 dark:text-brand-400"
                  size={14}
                />
                Improve {viewer.name}…
              </DropdownMenuItem>
            )}
            {onDetails && (
              <DropdownMenuItem onClick={onDetails}>
                {viewer.name} Details…
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {controls.length > 0 && (
          <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />
        )}
        <div className="relative min-w-0 flex-1" ref={slot}>
          <div className="flex w-max items-center gap-1.5" ref={content}>
            {controls.map((control, index) => {
              if (control.kind === "segmented") {
                return (
                  <div
                    aria-label={control.label}
                    className="flex shrink-0 items-center gap-0.5"
                    data-bar-control={index}
                    key={control.id}
                    role="group"
                  >
                    {control.options.map((option) => (
                      <ToolbarTooltip
                        accelerator={hintOf(option.key)}
                        key={option.value}
                        label={option.label}
                      >
                        <button
                          aria-pressed={option.value === control.value}
                          className={WORD_BUTTON_CLASSNAME}
                          disabled={control.disabled}
                          onClick={() => {
                            onPress({ id: control.id, value: option.value });
                          }}
                          type="button"
                        >
                          {option.label}
                        </button>
                      </ToolbarTooltip>
                    ))}
                  </div>
                );
              }
              return (
                <span
                  className="flex shrink-0"
                  data-bar-control={index}
                  key={control.id}
                >
                  <ToolbarTooltip
                    accelerator={hintOf(control.key)}
                    label={control.label}
                  >
                    <button
                      aria-pressed={
                        control.kind === "toggle" ? control.pressed : undefined
                      }
                      className={WORD_BUTTON_CLASSNAME}
                      disabled={control.disabled}
                      onClick={() => {
                        onPress(
                          control.kind === "toggle"
                            ? { id: control.id, value: !control.pressed }
                            : { id: control.id },
                        );
                      }}
                      type="button"
                    >
                      {control.label}
                    </button>
                  </ToolbarTooltip>
                </span>
              );
            })}
          </div>
        </div>
        {/* Laid out while nothing is folded too, unseen, so its room is
          always counted and the bar never folds and unfolds in a loop. */}
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) {
              setFolded(
                [
                  ...(row.current?.querySelectorAll<HTMLElement>(
                    "[data-bar-control][data-dropped]",
                  ) ?? []),
                ].map((element) => Number(element.dataset.barControl)),
              );
            }
          }}
        >
          <ToolbarTooltip label="More">
            <DropdownMenuTrigger
              aria-label="More controls"
              className={cn(
                TOOLBAR_ICON_BUTTON_CLASSNAME,
                "invisible shrink-0 group-has-[[data-dropped]]/viewer-bar:visible",
              )}
            >
              <DotsThreeIcon className="size-4" weight="bold" />
            </DropdownMenuTrigger>
          </ToolbarTooltip>
          <DropdownMenuContent align="end">
            {folded.map((at, place) => {
              const control = controls[at];
              if (!control) {
                return null;
              }
              if (control.kind === "segmented") {
                return (
                  <Fragment key={control.id}>
                    {place > 0 && <DropdownMenuSeparator />}
                    {control.options.map((option) => (
                      <DropdownMenuCheckboxItem
                        checked={option.value === control.value}
                        disabled={control.disabled}
                        key={option.value}
                        onCheckedChange={() => {
                          onPress({ id: control.id, value: option.value });
                        }}
                      >
                        {option.label}
                        {keysOf(option.key)}
                      </DropdownMenuCheckboxItem>
                    ))}
                    {place < folded.length - 1 && <DropdownMenuSeparator />}
                  </Fragment>
                );
              }
              if (control.kind === "toggle") {
                return (
                  <DropdownMenuCheckboxItem
                    checked={control.pressed}
                    disabled={control.disabled}
                    key={control.id}
                    onCheckedChange={() => {
                      onPress({ id: control.id, value: !control.pressed });
                    }}
                  >
                    {control.label}
                    {keysOf(control.key)}
                  </DropdownMenuCheckboxItem>
                );
              }
              return (
                <DropdownMenuItem
                  disabled={control.disabled}
                  key={control.id}
                  onSelect={() => {
                    onPress({ id: control.id });
                  }}
                >
                  {control.label}
                  {keysOf(control.key)}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </ViewerToolbar>
  );
}
