"use client";

import { cn } from "@/client/lib/utils";
import { foldWords, matchName } from "@/shared/name-match";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import * as React from "react";

/** What the field holds and which item is lit, read by every part. */
type Picking = { lit: string | undefined; search: string };

function createPicking(lit: string | undefined) {
  let picking: Picking = { lit, search: "" };
  const listeners = new Set<() => void>();
  return {
    get: () => picking,
    set: (next: Partial<Picking>) => {
      const merged = { ...picking, ...next };
      if (merged.lit === picking.lit && merged.search === picking.search) {
        return;
      }
      picking = merged;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const CommandContext = React.createContext<null | {
  /** Asks the list to check that an item is still lit. */
  itemsChanged: () => void;
  label: string | undefined;
  listId: string;
  listRef: React.RefObject<HTMLDivElement | null>;
  picking: ReturnType<typeof createPicking>;
  shouldFilter: boolean;
}>(null);

function useCommand() {
  const context = React.use(CommandContext);
  if (!context) {
    throw new Error("A command part has to be inside a Command.");
  }
  return context;
}

/** One reading of what is typed and lit; a part redraws when it changes. */
function usePicking<T extends boolean | string | undefined>(
  read: (picking: Picking) => T,
) {
  const { picking } = useCommand();
  return React.useSyncExternalStore(picking.subscribe, () =>
    read(picking.get()),
  );
}

const itemId = (listId: string, value: string) =>
  `${listId}-${encodeURIComponent(value)}`;

/** The items a key or a press can pick, in the order they are drawn. */
function pickableItems(root: HTMLElement | null) {
  return [
    ...(root?.querySelectorAll<HTMLElement>(
      '[data-slot="command-item"]:not([data-disabled="true"])',
    ) ?? []),
  ];
}

/**
 * A field over a list of items. One item is always lit, the first unless a
 * key or the pointer moved it, and Return picks it. With `shouldFilter` the
 * list keeps the items whose `value` the typed words find, the way names are
 * found everywhere else in the app.
 */
function Command({
  className,
  defaultValue,
  label,
  onKeyDown,
  shouldFilter = true,
  ...props
}: Omit<React.ComponentProps<"div">, "defaultValue"> & {
  /** The item lit as the list comes up. */
  defaultValue?: string;
  /** Names the field for a screen reader. */
  label?: string;
  shouldFilter?: boolean;
}) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const listId = React.useId();
  const [picking] = React.useState(() => createPicking(defaultValue));
  const [itemsVersion, setItemsVersion] = React.useState(0);
  const [itemsChanged] = React.useState(() => () => {
    setItemsVersion((version) => version + 1);
  });
  const search = React.useSyncExternalStore(
    picking.subscribe,
    () => picking.get().search,
  );
  const searchedRef = React.useRef(search);

  // The first item is lit after each change to the typed text, and whenever
  // the lit one is no longer in the list.
  React.useLayoutEffect(() => {
    const values = pickableItems(rootRef.current).map(
      (item) => item.dataset.value,
    );
    const typed = searchedRef.current !== search;
    searchedRef.current = search;
    if (typed || !values.includes(picking.get().lit)) {
      picking.set({ lit: values[0] });
    }
  }, [itemsVersion, picking, search]);

  const light = (item: HTMLElement | undefined) => {
    if (!item) {
      return;
    }
    picking.set({ lit: item.dataset.value });
    item.scrollIntoView({ block: "nearest" });
  };

  return (
    <CommandContext
      value={{ itemsChanged, label, listId, listRef, picking, shouldFilter }}
    >
      <div
        className={cn(
          "flex size-full flex-col overflow-hidden rounded-md bg-popover text-popover-foreground",
          className,
        )}
        data-slot="command"
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.nativeEvent.isComposing) {
            return;
          }
          const items = pickableItems(rootRef.current);
          const at = items.findIndex(
            (item) => item.dataset.value === picking.get().lit,
          );
          const letter = event.ctrlKey ? event.key : undefined;
          if (event.key === "ArrowDown" || letter === "n" || letter === "j") {
            event.preventDefault();
            light(event.metaKey ? items.at(-1) : (items[at + 1] ?? items[at]));
          } else if (
            event.key === "ArrowUp" ||
            letter === "p" ||
            letter === "k"
          ) {
            event.preventDefault();
            light(event.metaKey ? items[0] : (items[at - 1] ?? items[at]));
          } else if (event.key === "Home") {
            event.preventDefault();
            light(items[0]);
          } else if (event.key === "End") {
            event.preventDefault();
            light(items.at(-1));
          } else if (event.key === "Enter") {
            event.preventDefault();
            items[at]?.click();
          }
        }}
        ref={rootRef}
        {...props}
      />
    </CommandContext>
  );
}

function CommandEmpty({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "py-6 text-center text-sm group-has-[[data-slot=command-item]]/command-list:hidden",
        className,
      )}
      data-slot="command-empty"
      role="presentation"
      {...props}
    />
  );
}

function CommandGroup({
  children,
  className,
  heading,
  ...props
}: React.ComponentProps<"div"> & { heading?: React.ReactNode }) {
  const headingId = React.useId();
  return (
    <div
      className={cn(
        "overflow-hidden p-1 text-foreground not-has-[[data-slot=command-item]]:hidden",
        className,
      )}
      data-slot="command-group"
      role="presentation"
      {...props}
    >
      {heading ? (
        <div
          aria-hidden
          className="px-2 py-1.5 text-xs font-medium text-muted-foreground"
          id={headingId}
        >
          {heading}
        </div>
      ) : null}
      <div aria-labelledby={heading ? headingId : undefined} role="group">
        {children}
      </div>
    </div>
  );
}

function CommandInput({
  className,
  containerClassName,
  onValueChange,
  value,
  ...props
}: Omit<React.ComponentProps<"input">, "onChange" | "type" | "value"> & {
  containerClassName?: string;
  onValueChange?: (search: string) => void;
  value?: string;
}) {
  const { label, listId, listRef, picking } = useCommand();
  const lit = usePicking((held) => held.lit);
  const search = usePicking((held) => held.search);

  // A caller that holds the text itself can change it without a keystroke.
  React.useLayoutEffect(() => {
    if (value !== undefined) {
      picking.set({ search: value });
    }
  }, [picking, value]);

  return (
    <div
      className={cn("flex h-9 items-center gap-2 px-3", containerClassName)}
      data-slot="command-input-wrapper"
    >
      <MagnifyingGlassIcon className="size-4 shrink-0 opacity-50" />
      <input
        aria-activedescendant={
          lit === undefined ? undefined : itemId(listId, lit)
        }
        aria-autocomplete="list"
        aria-controls={listId}
        aria-expanded
        aria-label={label}
        autoComplete="off"
        autoCorrect="off"
        className={cn(
          "flex h-10 w-full rounded-md bg-transparent py-3 text-sm outline-hidden placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        data-slot="command-input"
        onChange={(event) => {
          picking.set({ search: event.target.value });
          onValueChange?.(event.target.value);
          listRef.current?.scrollTo({ behavior: "instant", top: 0 });
        }}
        role="combobox"
        spellCheck={false}
        type="text"
        value={value ?? search}
        {...props}
      />
    </div>
  );
}

function CommandItem({
  className,
  disabled = false,
  onClick,
  onPointerMove,
  onSelect,
  value,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  disabled?: boolean;
  onSelect?: (value: string) => void;
  /** What the typed words are matched against, and what names the item. */
  value: string;
}) {
  const { itemsChanged, listId, picking, shouldFilter } = useCommand();
  const isLit = usePicking((held) => held.lit === value);
  const search = usePicking((held) => held.search);
  const kept =
    !shouldFilter ||
    search.trim() === "" ||
    matchName(value, foldWords(search)) !== null;

  React.useLayoutEffect(() => {
    itemsChanged();
    return itemsChanged;
  }, [disabled, itemsChanged, kept, value]);

  if (!kept) {
    return null;
  }
  return (
    <div
      aria-disabled={disabled}
      aria-selected={isLit}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm px-3 py-1.5 text-sm outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        className,
      )}
      data-disabled={disabled}
      data-selected={isLit}
      data-value={value}
      id={itemId(listId, value)}
      onClick={(event) => {
        onClick?.(event);
        if (!disabled) {
          onSelect?.(value);
        }
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        if (!disabled) {
          picking.set({ lit: value });
        }
      }}
      role="option"
      {...props}
      // After the spread: a trigger wrapping the item (asChild) passes its
      // own data-slot, and pickableItems finds items by this one.
      data-slot="command-item"
    />
  );
}

function CommandList({ className, ...props }: React.ComponentProps<"div">) {
  const { listId, listRef } = useCommand();

  return (
    <div
      aria-label="Suggestions"
      className={cn(
        "group/command-list max-h-[300px] scroll-py-1 overflow-x-hidden overflow-y-auto scroll-fade-y",
        className,
      )}
      data-slot="command-list"
      id={listId}
      ref={listRef}
      role="listbox"
      {...props}
    />
  );
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const search = usePicking((held) => held.search);
  if (search !== "") {
    return null;
  }
  return (
    <div
      className={cn("-mx-1 h-px bg-border", className)}
      data-slot="command-separator"
      role="separator"
      {...props}
    />
  );
}

function CommandShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      className={cn("ml-auto text-xs text-muted-foreground", className)}
      data-slot="command-shortcut"
      {...props}
    />
  );
}

export {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
};
