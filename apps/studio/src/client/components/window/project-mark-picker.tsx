import { noResultsFor } from "@/client/lib/no-results";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { Input } from "@/client/components/ui/input";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import {
  isPaleProjectColor,
  PROJECT_COLORS,
} from "@/client/components/window/project-colors";
import {
  PROJECT_ICON_GROUPS,
  type ProjectIcon,
  searchProjectIcons,
  suggestProjectIcons,
} from "@/client/components/window/project-icons";
import { projectTint } from "@/client/components/window/project-tint";
import { cn } from "@/client/lib/utils";
import { type ReactNode, useState } from "react";

import { EmojiGrid } from "./emoji-grid";

/**
 * The tints, one of them chosen: a pale one and a deep one of every hue, in
 * that order, so the two rows read as two families rather than as sixteen
 * neighbors. Each swatch is drawn in the rebuilt color rather than the raw hex,
 * since only the hue of a palette entry survives the tint and two entries that
 * look different here would otherwise come out the same on a mark.
 */
export function ColorRow({
  onPick,
  value,
}: {
  onPick: (color: string) => void;
  value?: string;
}) {
  return (
    // Eight to a row on a faint tray, the pale row square over the deep one
    // so the two read as two families. The one picked wears a check.
    <div className="grid grid-cols-8 justify-items-center gap-y-2.5 rounded-xl bg-foreground/4 py-4 short:py-3">
      {PROJECT_COLORS.map((color) => (
        <button
          aria-label={`Color ${color}`}
          aria-pressed={color === value}
          className={cn(
            "grid size-7 place-items-center rounded-full bg-(--project-tint-base) ring-1 ring-black/10 transition-transform project-tint ring-inset not-aria-pressed:hover:scale-110 focus-visible:outline-offset-2",
            isPaleProjectColor(color) ? "text-black/70" : "text-white",
          )}
          key={color}
          onClick={() => {
            onPick(color);
          }}
          style={projectTint(color)}
          type="button"
        >
          {color === value && (
            // Drawn here rather than taken from the icon set, whose
            // boldest check is still thin at this size.
            <svg
              aria-hidden
              className="size-4 animate-in duration-200 zoom-in-50"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2.5"
              viewBox="0 0 16 16"
            >
              <path d="M3.5 8.5l3 3 6-7" />
            </svg>
          )}
        </button>
      ))}
    </div>
  );
}

/**
 * The mark a project is known by, and the popover that changes it: an icon
 * from a curated set or any emoji, each with a search field, and icons
 * suggested for the name, so the mark that makes a project findable in a row of others
 * is chosen in one place. It opens on Emoji for a project marked with one,
 * else on Icon.
 */
export function ProjectMarkPicker({
  children,
  color,
  context,
  emoji,
  icon,
  onEmoji,
  onIcon,
  onOpenChange,
  open,
}: {
  /** The trigger: the mark as it stands. */
  children: ReactNode;
  /** The project's color, which the icons are drawn in. */
  color: string;
  /** The name being marked, which the picker suggests icons for. */
  context?: string;
  /** The emoji the project wears now, if it wears one. */
  emoji?: string;
  /** The icon the project wears now, if it wears one. */
  icon?: string;
  onEmoji: (emoji: string) => void;
  onIcon: (icon: string) => void;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
}) {
  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-76 p-0"
        side="bottom"
        sideOffset={6}
      >
        <MarkTabs initial={emoji ? "emoji" : "icon"} tabs={["icon", "emoji"]}>
          <TabsContent value="icon">
            <IconGrid
              color={color}
              context={context}
              onPick={(picked) => {
                onIcon(picked);
                onOpenChange?.(false);
              }}
              value={icon}
            />
          </TabsContent>
          <TabsContent value="emoji">
            <EmojiGrid
              onPick={(picked) => {
                onEmoji(picked);
                onOpenChange?.(false);
              }}
            />
          </TabsContent>
        </MarkTabs>
      </PopoverContent>
    </Popover>
  );
}

const MARK_TABS = { emoji: "Emoji", icon: "Icon", picture: "Picture" } as const;

type MarkTab = keyof typeof MARK_TABS;

/**
 * The kinds of mark as tabs, each panel's search taking the caret as it
 * comes up. A press on a tab switches it without focusing it: the browser
 * focuses a pressed button after the press, which would take the caret
 * back from the search that just took it.
 */
export function MarkTabs({
  children,
  initial,
  tabs,
}: {
  children: ReactNode;
  initial: MarkTab;
  tabs: readonly MarkTab[];
}) {
  const [tab, setTab] = useState(initial);
  const trigger = (value: MarkTab) => (
    <TabsTrigger
      key={value}
      onMouseDown={(event) => {
        if (event.button === 0 && !event.ctrlKey) {
          event.preventDefault();
          setTab(value);
        }
      }}
      value={value}
    >
      {MARK_TABS[value]}
    </TabsTrigger>
  );
  return (
    <Tabs
      className="gap-0"
      onValueChange={(value) => {
        const picked = tabs.find((each) => each === value);
        if (picked !== undefined) {
          setTab(picked);
        }
      }}
      value={tab}
    >
      <div className="px-2 pt-2">
        <TabsList className="w-full">{tabs.map(trigger)}</TabsList>
      </div>
      {children}
    </Tabs>
  );
}

/**
 * The curated icons, searchable by the words a person would guess. With no
 * query they sit in their groups under the ones that fit the name being
 * marked; a query replaces them with a flat list of matches. Each is drawn
 * in the project's color, as the mark would wear it.
 */
export function IconGrid({
  color,
  context,
  onPick,
  value,
}: {
  color: string;
  context?: string;
  onPick: (icon: string) => void;
  value?: string;
}) {
  const [query, setQuery] = useState("");
  const words = query.trim();
  const about = context?.trim() ?? "";
  const suggested = suggestProjectIcons(about);
  const matches = words ? searchProjectIcons(words) : [];
  return (
    <div className="flex h-80 flex-col project-tint" style={projectTint(color)}>
      <div className="p-2 pb-1">
        <Input
          autoFocus
          size="sm"
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          placeholder="Search icons"
          value={query}
        />
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2 scroll-fade-none">
        {words ? (
          matches.length === 0 ? (
            <p className="px-1 pt-2 text-xs text-muted-foreground">
              {noResultsFor(words)}
            </p>
          ) : (
            <div className="pt-2">
              <IconCells icons={matches} onPick={onPick} value={value} />
            </div>
          )
        ) : (
          <>
            {suggested.length > 0 && (
              <IconSection label={`Suggested for “${about}”`}>
                <IconCells icons={suggested} onPick={onPick} value={value} />
              </IconSection>
            )}
            {PROJECT_ICON_GROUPS.map((group) => (
              <IconSection key={group.label} label={group.label}>
                <IconCells icons={group.icons} onPick={onPick} value={value} />
              </IconSection>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function IconSection({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <section aria-label={label}>
      <h3 className="sticky top-0 z-10 truncate bg-popover px-1 pt-2 pb-1 text-xs font-medium text-muted-foreground">
        {label}
      </h3>
      {children}
    </section>
  );
}

function IconCells({
  icons,
  onPick,
  value,
}: {
  icons: readonly ProjectIcon[];
  onPick: (icon: string) => void;
  value?: string;
}) {
  return (
    <div className="grid grid-cols-8 gap-0.5">
      {icons.map(({ Icon, name }) => (
        <button
          aria-label={name.replaceAll("-", " ")}
          aria-pressed={name === value}
          className={cn(
            "grid size-8 place-items-center rounded-md text-(--project-tint-ink) hover:bg-accent",
            name === value && "bg-accent",
          )}
          key={name}
          onClick={() => {
            onPick(name);
          }}
          title={name.replaceAll("-", " ")}
          type="button"
        >
          <Icon className="size-5" weight="fill" />
        </button>
      ))}
    </div>
  );
}
