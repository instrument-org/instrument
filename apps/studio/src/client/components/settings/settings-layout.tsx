import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { FeatureBadge } from "@/client/components/settings/feature-badge";
import { isDeveloperFeature } from "@/client/components/settings/settings-index";
import { DeveloperModeBadge } from "@/client/components/tool-part/developer-mode-badge";
import { SearchField } from "@/client/components/window/search-field";
import { cn } from "@/client/lib/utils";
import { type FeatureName } from "@/shared/features";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { Slot } from "@radix-ui/react-slot";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
} from "react";
import { createPortal } from "react-dom";

/**
 * What every page of Settings is built from, so they all read as one: a page
 * head, sections under a label, a card whose rows are ruled apart, and a row
 * with its words on the left and its control on the right. A page is a
 * {@link SettingsPageBody} of these and nothing else.
 */

/**
 * Where a page's foot is drawn: an element at the foot of the pane the page
 * scrolls in, which Settings hands down (`settings-page.tsx`). None where a
 * page is drawn alone, as a test draws one.
 */
export const SettingsFootContext = createContext<HTMLElement | null>(null);

/**
 * What stays at the foot of the window while the page scrolls under it: the
 * bar of a list's checked rows. Pinned to the pane, not to the section that
 * owns it, so it is in the same place whether the page is longer than the
 * window or shorter, and whichever section the checking was in. The page
 * gets room under its last row to scroll clear of it. Drawn where it is
 * written, sticking to the foot of what is around it, where no pane has
 * given a place for it.
 */
export function SettingsPageFoot({ children }: { children: ReactNode }) {
  const foot = useContext(SettingsFootContext);
  return foot ? (
    createPortal(children, foot)
  ) : (
    <div className="sticky bottom-6 z-10">{children}</div>
  );
}

/** A page of Settings: its head, then its sections, 36px apart. */
export function SettingsPageBody({
  className,
  ...props
}: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-9", className)} {...props} />;
}

/**
 * A page's head: its title in the app's serif, the page's own actions across
 * from it, and at most one line under both, which runs the column's width.
 */
export function SettingsPageHead({
  actions,
  back,
  children,
  developerOnly,
  feature,
  title,
}: {
  /** The page's own buttons, the main one last, at the column's edge. */
  actions?: ReactNode;
  /** The page this one is inside, named over the title as the way back to it. */
  back?: { label: string; onClick: () => void };
  /** One line saying what the page is for, where its title does not. */
  children?: ReactNode;
  developerOnly?: boolean;
  /** The flag it shows only while on, which its badge names. */
  feature?: FeatureName;
  title: ReactNode;
}) {
  return (
    // 32px to the first section, where sections stand 36px apart.
    <header className="-mb-1">
      {back ? (
        <button
          className="mb-3 -ml-0.5 flex items-center gap-1 rounded-sm text-[13px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={back.onClick}
          type="button"
        >
          <CaretLeftIcon className="size-3" />
          {back.label}
        </button>
      ) : null}
      <div className="flex min-h-8 items-center gap-4">
        <h1
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2.5 font-serif text-[26px] leading-8 font-medium tracking-[-0.01em]",
            (developerOnly || isDeveloperFeature(feature)) &&
              "text-dev-700 dark:text-dev-300",
          )}
        >
          {title}
          {feature && (
            <span className="flex font-sans text-sm leading-none tracking-normal">
              <FeatureBadge feature={feature} />
            </span>
          )}
          {developerOnly && (
            <span className="flex font-sans text-sm leading-none tracking-normal">
              <DeveloperModeBadge />
            </span>
          )}
        </h1>
        {actions ? (
          <div
            className="flex shrink-0 items-center gap-2"
            {...{ [FOLLOWS_SLIDE]: "end" }}
          >
            {actions}
          </div>
        ) : null}
      </div>
      {children ? (
        // 12px under the title's row, so the line clears the page's buttons.
        <p className="mt-3 text-sm leading-5 text-pretty text-muted-foreground">
          {children}
        </p>
      ) : null}
    </header>
  );
}

/**
 * A section of a page: its label, a count of what it lists, one line under
 * the label, and the section's own actions across from it, then its card.
 */
export function SettingsSection({
  actions,
  children,
  className,
  count,
  description,
  developerOnly,
  feature,
  title,
}: {
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** How many things the section lists, or how much they take, said after its label. */
  count?: ReactNode;
  description?: ReactNode;
  developerOnly?: boolean;
  /** The flag it shows only while on, which its badge names. */
  feature?: FeatureName;
  title: ReactNode;
}) {
  return (
    <section className={className}>
      <div className="mb-2.5 flex min-h-6 items-end justify-between gap-3 px-0.5">
        <div className="min-w-0">
          <h2
            className={cn(
              "flex items-center gap-2 text-[15px] leading-5 font-medium",
              (developerOnly || isDeveloperFeature(feature)) &&
                "text-dev-700 dark:text-dev-300",
            )}
          >
            <span>
              {title}
              {count === undefined ? null : (
                <>
                  {" "}
                  <span
                    className="ml-0.5 font-normal text-muted-foreground tabular-nums"
                    data-slot="section-count"
                  >
                    {count}
                  </span>
                </>
              )}
            </span>
            {feature && <FeatureBadge feature={feature} />}
            {developerOnly && <DeveloperModeBadge />}
          </h2>
          {description ? (
            <p className="mt-1 text-caption text-pretty text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        ) : null}
      </div>
      {/* What a section has besides its card (a note, a link under it) sits
          12px from it. */}
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

/**
 * A card: the hairline and the faint shadow of `shadow-xs` on white, 12px
 * corners, and a rule between each of its rows.
 */
export function SettingsCard({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "divide-y divide-foreground/6 overflow-hidden rounded-xl bg-card text-card-foreground shadow-xs",
        className,
      )}
      data-slot="settings-card"
      {...props}
    />
  );
}

/** A row's sides: 16px in from the card's edges, 14px between its parts. */
const ROW_SIDES = "gap-3.5 px-4";

/** What a row is: at least 56px, its parts centered across it. */
export const SETTINGS_ROW_CLASS = `flex min-h-14 items-center py-3 ${ROW_SIDES}`;

/** The box a row's lead stands in, an icon's tile or a logo: 28px. */
const LEAD_BOX = "size-7";

/** A row that is one press: lighter under the pointer, ringed for the keyboard. */
const PRESSABLE_ROW =
  "w-full text-left hover:bg-foreground/3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

type RowProps = {
  /** The row's control, at its right edge: a switch, a select, a button. */
  children?: ReactNode;
  className?: string;
  /** One line under the title, a full sentence. */
  description?: ReactNode;
  /** What stands before the words: an icon on its tile, a logo. */
  lead?: ReactNode;
  title: ReactNode;
};

/**
 * A row of a card: its title over one grey line, and its control centered
 * across from them. Where that would leave the words under 9rem, or less
 * than they need, the control goes on a line of its own under them, past the
 * lead's box. Spread `settingAnchor(id)` on it for the search to find.
 */
export function SettingsRow({
  children,
  className,
  description,
  lead,
  title,
  ...props
}: RowProps & Omit<ComponentProps<"div">, keyof RowProps>) {
  return (
    <div
      className={cn(
        SETTINGS_ROW_CLASS,
        "flex-wrap gap-y-3",
        // The lead's box and the gap after it, which the lead stands in.
        lead && "pl-14.5",
        className,
      )}
      {...props}
    >
      <div
        className={cn(
          "flex min-w-0 grow items-center gap-3.5",
          lead
            ? "-ml-10.5 w-[calc-size(max-content,min(size,11.625rem))]"
            : "w-[calc-size(max-content,min(size,9rem))]",
        )}
      >
        <SettingsRowWords description={description} lead={lead} title={title} />
      </div>
      {children ? (
        <div className="flex min-w-0 items-center gap-2">{children}</div>
      ) : null}
    </div>
  );
}

/**
 * A row that is a label for the one control in it, a switch, so a press
 * anywhere on the row flips it.
 */
export function SettingsSwitchRow({
  children,
  className,
  description,
  lead,
  title,
  ...props
}: RowProps & Omit<ComponentProps<"label">, keyof RowProps>) {
  return (
    <label className={cn(SETTINGS_ROW_CLASS, className)} {...props}>
      <SettingsRowWords description={description} lead={lead} title={title} />
      <span className="flex shrink-0 items-center gap-2">{children}</span>
    </label>
  );
}

function SettingsRowWords({
  description,
  lead,
  title,
}: Pick<RowProps, "description" | "lead" | "title">) {
  return (
    <>
      {lead}
      <span className="block min-w-0 flex-1">
        {/* A `Label` here keeps the row's line, not its own tight one. */}
        <span className="flex items-center gap-2 text-sm leading-5 font-medium *:data-[slot=label]:leading-5">
          {title}
        </span>
        {description ? (
          <span className="mt-0.5 block text-caption text-pretty text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
    </>
  );
}

/**
 * A row that is one button, such as the head of a part of the card that
 * folds open: its words, and at its end the mark of what a press does (a
 * caret). Takes `asChild` from a trigger that renders it.
 */
export function SettingsButtonRow({
  children,
  className,
  description,
  lead,
  title,
  ...props
}: RowProps & Omit<ComponentProps<"button">, keyof RowProps>) {
  return (
    <button
      className={cn(SETTINGS_ROW_CLASS, PRESSABLE_ROW, className)}
      type="button"
      {...props}
    >
      <SettingsRowWords description={description} lead={lead} title={title} />
      {children}
    </button>
  );
}

/**
 * A row whose words are a field to type in: its lead, the field, and the
 * button that sends it, as a form.
 */
export function SettingsFieldRow({
  className,
  ...props
}: ComponentProps<"form">) {
  return <form className={cn(SETTINGS_ROW_CLASS, className)} {...props} />;
}

/**
 * A row of a card that is one link, 48px: its words, and at its end the
 * mark of where it goes. `asChild` makes the link itself the row.
 */
export function SettingsLinkRow({
  asChild = false,
  className,
  ...props
}: ComponentProps<"button"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      className={cn(
        "flex h-12 w-full items-center gap-3 px-4 text-left text-sm font-medium outline-none not-disabled:hover:bg-foreground/3 focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-ring/50 focus-visible:[outline-style:solid] disabled:opacity-50",
        className,
      )}
      {...(asChild ? {} : { type: "button" as const })}
      {...props}
    />
  );
}

/**
 * What a row shows under its words, past its lead (a meter, a line of an
 * account): it starts where the words do and runs to the row's end.
 */
export function SettingsRowUnder({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex", ROW_SIDES, className)}>
      {/* As wide as the lead's box. */}
      <span aria-hidden className="w-7 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/**
 * What a card has that is not a row (a field, a few lines, a question to
 * confirm), at a row's inset.
 */
export function SettingsCardPart({
  className,
  ...props
}: ComponentProps<"div">) {
  return <div className={cn("px-4 py-3", className)} {...props} />;
}

/**
 * A row of a list in a card (a memory, a skill): an optional `lead` such as
 * its box, a body of its own words that `button` makes one press, and a `menu`
 * (its ⋯) at the end, shown under the pointer, with the keyboard in the row,
 * or while its menu is open. `revealLead` shows the lead only the same way.
 * `selected` tints it.
 */
export function SettingsListRow({
  button,
  children,
  className,
  lead,
  leadOnTitle = false,
  menu,
  revealLead = false,
  selected = false,
  ...props
}: {
  /** Makes the body a button, with these props, lighter under the pointer. */
  button?: Omit<ComponentProps<"button">, "children" | "className">;
  /** The row's words. */
  children: ReactNode;
  lead?: ReactNode;
  /** Centers a 16px `lead` on the row's first line, its title, rather than on the whole row. */
  leadOnTitle?: boolean;
  menu?: ReactNode;
  revealLead?: boolean;
  selected?: boolean;
} & Omit<ComponentProps<"div">, "children">) {
  const bodyClass = cn(
    "block min-w-0 flex-1 py-2.5 text-left",
    lead ? "pl-3" : "pl-4",
    menu ? "pr-1" : "pr-4",
  );
  return (
    <div
      className={cn(
        "group/list-row flex items-center",
        selected ? "bg-brand-500/7" : button && "hover:bg-foreground/3",
        className,
      )}
      {...props}
    >
      {lead ? (
        <span
          className={cn(
            "flex shrink-0 pl-4 transition-opacity",
            // The body's 10px above a 20px line, less half the lead's 16px.
            leadOnTitle && "self-start pt-3",
            revealLead &&
              "opacity-0 group-focus-within/list-row:opacity-100 group-hover/list-row:opacity-100",
          )}
        >
          {lead}
        </span>
      ) : null}
      {button ? (
        <button
          className={cn(
            bodyClass,
            "rounded-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          )}
          type="button"
          {...button}
        >
          {children}
        </button>
      ) : (
        <div className={bodyClass}>{children}</div>
      )}
      {menu ? (
        <span className="shrink-0 pr-2 opacity-0 group-focus-within/list-row:opacity-100 group-hover/list-row:opacity-100 has-data-[state=open]:opacity-100">
          {menu}
        </span>
      ) : null}
    </div>
  );
}

/** A row's icon on a small grey tile, 28px, where the row has no logo of its own. */
export function SettingsRowIcon({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        LEAD_BOX,
        "grid shrink-0 place-items-center rounded-md bg-foreground/5 text-muted-foreground [&>svg]:size-4",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A row's logo, in the same 28px box an icon's tile takes. */
export function SettingsRowLogo({ children }: { children: ReactNode }) {
  return (
    <span className={cn(LEAD_BOX, "grid shrink-0 place-items-center")}>
      {children}
    </span>
  );
}

/** A list with nothing in it: one line, what to do about it, and its buttons, in the list's own card. */
export function SettingsEmpty({
  children,
  description,
  title,
}: {
  /** The buttons under the words. */
  children?: ReactNode;
  description?: ReactNode;
  title: ReactNode;
}) {
  return (
    <SettingsCard>
      <div className="flex flex-col items-center px-6 py-10 text-center">
        <p className="text-sm font-medium">{title}</p>
        {description ? (
          <p className="mt-1 text-caption text-muted-foreground">
            {description}
          </p>
        ) : null}
        {children ? <div className="mt-4 flex gap-2">{children}</div> : null}
      </div>
    </SettingsCard>
  );
}

/**
 * The search box over a page's list, as wide as the column and white like
 * the cards under it: what is typed narrows the list, and the x or Escape
 * empties it.
 */
export function SettingsSearch({
  onChange,
  placeholder,
  value,
}: {
  onChange: (value: string) => void;
  /** The act in a few words, which also names the box: “Search skills”. */
  placeholder: string;
  value: string;
}) {
  return (
    <SearchField
      className="flex-none bg-card shadow-xs focus-within:bg-card hover:bg-card dark:bg-input/30 dark:hover:bg-input/30"
      onChange={onChange}
      placeholder={placeholder}
      value={value}
    />
  );
}
