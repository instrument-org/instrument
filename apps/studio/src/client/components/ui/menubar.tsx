import { useAppZoomStyle } from "@/client/hooks/use-app-zoom";
import { useChromeCollisionPadding } from "@/client/hooks/use-chrome-inset";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import { cn } from "@/client/lib/utils";
import { rememberFocus, returnFocus } from "@/client/components/ui/layer-focus";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CheckIcon } from "@phosphor-icons/react/Check";
import * as MenubarPrimitive from "@radix-ui/react-menubar";
import * as React from "react";

/** The rows' look, the dropdown menu's, so a menu from the bar reads as every other menu in the app. */
const ROW =
  "relative flex cursor-default items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-foreground outline-hidden select-none focus:bg-foreground/6 data-disabled:cursor-not-allowed data-disabled:opacity-50 dark:focus:bg-foreground/8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-foreground/60";

const SURFACE =
  "z-(--layer-menu) min-w-56 overflow-x-hidden overflow-y-auto rounded-xl bg-popover p-1 text-popover-foreground shadow-float-sm scroll-fade-none";

function Menubar({
  className,
  ...props
}: React.ComponentProps<typeof MenubarPrimitive.Root>) {
  return (
    <MenubarPrimitive.Root
      className={cn("flex items-center gap-0.5", className)}
      data-slot="menubar"
      {...props}
    />
  );
}

function MenubarMenu(
  props: React.ComponentProps<typeof MenubarPrimitive.Menu>,
) {
  return <MenubarPrimitive.Menu data-slot="menubar-menu" {...props} />;
}

function MenubarTrigger({
  className,
  ...props
}: React.ComponentProps<typeof MenubarPrimitive.Trigger>) {
  return (
    <MenubarPrimitive.Trigger
      className={cn(
        "flex h-6 cursor-default items-center rounded-md px-2.5 text-[13px] text-foreground/80 outline-hidden select-none hover:bg-foreground/5 focus-visible:bg-foreground/8 data-[state=open]:bg-foreground/8 data-[state=open]:text-foreground",
        className,
      )}
      data-slot="menubar-trigger"
      {...props}
    />
  );
}

function MenubarContent({
  className,
  collisionPadding,
  onCloseAutoFocus,
  ref,
  sideOffset = 2,
  style,
  ...props
}: React.ComponentProps<typeof MenubarPrimitive.Content>) {
  const container = usePortalContainer();
  const chromeCollisionPadding = useChromeCollisionPadding(collisionPadding);
  return (
    <MenubarPrimitive.Portal container={container}>
      <MenubarPrimitive.Content
        align="start"
        className={cn(
          // `--content-zoom` cancels Radix's zoomed-px available height
          // against the content's own CSS `zoom`, as the dropdown's does.
          "max-h-[calc(var(--radix-menubar-content-available-height)/var(--content-zoom))]",
          SURFACE,
          className,
        )}
        collisionPadding={chromeCollisionPadding}
        data-slot="menubar-content"
        onCloseAutoFocus={(event) => {
          returnFocus(event, onCloseAutoFocus);
        }}
        ref={(element) => rememberFocus(element, ref)}
        sideOffset={sideOffset}
        style={useAppZoomStyle(style)}
        {...props}
      />
    </MenubarPrimitive.Portal>
  );
}

function MenubarItem({
  className,
  ...props
}: React.ComponentProps<typeof MenubarPrimitive.Item>) {
  return (
    <MenubarPrimitive.Item
      className={cn(ROW, className)}
      data-slot="menubar-item"
      {...props}
    />
  );
}

function MenubarCheckboxItem({
  checked,
  children,
  className,
  ...props
}: React.ComponentProps<typeof MenubarPrimitive.CheckboxItem>) {
  return (
    <MenubarPrimitive.CheckboxItem
      checked={checked}
      // The tick on the left, as a system menu puts it beside a window's
      // name, with room kept for it.
      className={cn(ROW, "pl-8", className)}
      data-slot="menubar-checkbox-item"
      {...props}
    >
      <span className="pointer-events-none absolute left-2.5 flex size-3.5 items-center justify-center">
        <MenubarPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </MenubarPrimitive.ItemIndicator>
      </span>
      {children}
    </MenubarPrimitive.CheckboxItem>
  );
}

function MenubarSeparator({
  className,
  ...props
}: React.ComponentProps<typeof MenubarPrimitive.Separator>) {
  return (
    <MenubarPrimitive.Separator
      className={cn("-mx-1 my-1 h-px bg-black/5 dark:bg-white/5", className)}
      data-slot="menubar-separator"
      {...props}
    />
  );
}

function MenubarShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      className={cn("ml-auto pl-6 text-xs text-muted-foreground", className)}
      data-slot="menubar-shortcut"
      {...props}
    />
  );
}

function MenubarSub(props: React.ComponentProps<typeof MenubarPrimitive.Sub>) {
  return <MenubarPrimitive.Sub data-slot="menubar-sub" {...props} />;
}

function MenubarSubTrigger({
  children,
  className,
  ...props
}: React.ComponentProps<typeof MenubarPrimitive.SubTrigger>) {
  return (
    <MenubarPrimitive.SubTrigger
      className={cn(
        ROW,
        "data-[state=open]:bg-foreground/6 dark:data-[state=open]:bg-foreground/8",
        className,
      )}
      data-slot="menubar-sub-trigger"
      {...props}
    >
      {children}
      <CaretRightIcon className="ml-auto size-4" />
    </MenubarPrimitive.SubTrigger>
  );
}

function MenubarSubContent({
  className,
  collisionPadding,
  style,
  ...props
}: React.ComponentProps<typeof MenubarPrimitive.SubContent>) {
  const container = usePortalContainer();
  const chromeCollisionPadding = useChromeCollisionPadding(collisionPadding);
  return (
    // Portalled outside the parent content, so its zoom does not compound
    // with the parent's.
    <MenubarPrimitive.Portal container={container}>
      <MenubarPrimitive.SubContent
        className={cn(SURFACE, className)}
        collisionPadding={chromeCollisionPadding}
        data-slot="menubar-sub-content"
        style={useAppZoomStyle(style)}
        {...props}
      />
    </MenubarPrimitive.Portal>
  );
}

export {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarShortcut,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
};
