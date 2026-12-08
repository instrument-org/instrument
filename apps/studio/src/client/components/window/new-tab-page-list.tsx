import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system-icons";
import { Favicon, PageFavicon } from "@/client/components/favicon";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { Kbd } from "@/client/components/ui/kbd";
import { shownTypedPath } from "@/client/lib/locate-typed-path";
import {
  webSearchEngineName,
  webSearchUrl,
} from "@/client/lib/resolve-url-or-search";
import { typedAddress } from "@/client/lib/typed-address";
import { typedFileName } from "@/client/lib/typed-path";
import { cn, osConventions } from "@/client/lib/utils";
import { ArrowUpIcon } from "@phosphor-icons/react/ArrowUp";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";

import { withoutWww } from "@instrument-org/shared";

import { AppIcon } from "./app-icon";
import { useAppsBySlug } from "./apps-by-slug";
import { type BoxOpens, type BoxRow } from "./new-tab-box";
import { type OfferedPage } from "./omnibar-match";
import { pageRowText, ResultRow } from "./result-row";
import { SwitchToTabButton } from "./switch-to-tab";
import { useShell } from "./shell-context";
import {
  isKnownSite,
  TypedAddressMark,
  typedAddressLabel,
  typedAddressName,
} from "./typed-address-row";

/**
 * The list under a new tab's box (`boxRows`): first what Return does from the
 * box, opening what it holds or starting a chat, then starting a chat under
 * an opening row, then the site of the service the word names and the pages
 * one word finds, in the rows the address
 * field and the command menu list them in, and at its foot the line that
 * searches the web. The one lit is what Return does: the row the arrows moved
 * to, the search line while the command key is down, or else the first row.
 * A page open in another tab ends with Switch to tab, which goes there,
 * while its row opens it in this tab.
 */
export function NewTabPageList({
  className,
  isCommandHeld,
  isSwitchKeyed,
  lit,
  onRow,
  onSwitch,
  pages,
  rows,
}: {
  className?: string;
  /** Whether the command key is down, which lights the search line. */
  isCommandHeld: boolean;
  /** Whether Tab has moved the keyboard onto the lit row's Switch to tab button. */
  isSwitchKeyed: boolean;
  /** The index of the lit row in `rows`. */
  lit: number;
  onRow: (row: BoxRow) => void;
  /** A press on a page row's Switch to tab button. */
  onSwitch: (row: BoxRow) => void;
  /** The pages the window knows, for whether a typed site wears its icon. */
  pages: OfferedPage[];
  rows: BoxRow[];
}) {
  return (
    <div
      className={cn(
        "flex flex-col rounded-xl bg-card p-1 shadow-xs ring-1 ring-foreground/6",
        className,
      )}
      data-slot="new-tab-pages"
      role="listbox"
    >
      {rows.map((row, index) => {
        const isLit = index === lit;
        const onOpen = () => {
          onRow(row);
        };
        switch (row.kind) {
          case "go": {
            return (
              <GoRow
                isLit={isLit}
                key="go"
                onGo={onOpen}
                opens={row.opens}
                pages={pages}
              />
            );
          }
          case "chat": {
            return (
              <ResultRow
                icon={
                  <span className="grid size-4 place-items-center rounded-full bg-brand-600 text-brand-foreground">
                    <ArrowUpIcon className="size-2.5" weight="bold" />
                  </span>
                }
                isLit={isLit}
                key="chat"
                name="Start a chat"
                onOpen={onOpen}
              />
            );
          }
          case "app": {
            return (
              <ResultRow
                icon={
                  <AppIcon icon={row.app.icon} name={row.app.name} size="sm" />
                }
                isLit={isLit}
                key="app"
                name={row.app.name}
                onOpen={onOpen}
                where={withoutWww(row.app.domain)}
              />
            );
          }
          case "page": {
            const text = pageRowText(row.row);
            return (
              <ResultRow
                {...text}
                {...(row.openTab
                  ? {
                      ending: (
                        <SwitchToTabButton
                          isKeyed={isLit && isSwitchKeyed}
                          onPress={() => {
                            onSwitch(row);
                          }}
                        />
                      ),
                      where: row.openTab.group,
                      whereRanges: null,
                    }
                  : {})}
                icon={
                  <PageFavicon
                    className="size-4"
                    favicon={row.row.page.favicon}
                    hasTooltip={false}
                    url={row.row.page.url}
                  />
                }
                isLit={isLit}
                key={row.row.address}
                onOpen={onOpen}
              />
            );
          }
          case "search": {
            return (
              <div
                className="-mx-1 mt-1 border-t border-foreground/6 px-1 pt-1"
                key="search"
              >
                <WebSearchLine
                  isCommandHeld={isCommandHeld}
                  isLit={isLit}
                  onSearch={onOpen}
                />
              </div>
            );
          }
        }
      })}
    </div>
  );
}

/**
 * Searching the web with the engine Settings chose, as the command key with
 * Return does from the box. Lit, with the engine's icon, while the arrows
 * are on it or the command key is down. Its keys are what goes with Return
 * from here: Return alone when the arrows lit it, and otherwise the command
 * key and Return, the command key drawn pressed while it is down.
 */
function WebSearchLine({
  isCommandHeld,
  isLit,
  onSearch,
}: {
  isCommandHeld: boolean;
  isLit: boolean;
  onSearch: () => void;
}) {
  return (
    <button
      aria-selected={isLit}
      className={cn(
        "flex h-7 w-full items-center gap-2 rounded-lg px-2.5 text-[13px]",
        isLit
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/50",
      )}
      data-slot="new-tab-search"
      onClick={onSearch}
      // The caret stays where the words are typed as the line is pressed.
      onPointerDown={(event) => {
        event.preventDefault();
      }}
      role="option"
      tabIndex={-1}
      type="button"
    >
      <span className="grid size-4 place-items-center">
        {isLit ? (
          <Favicon
            className="size-4"
            hasTooltip={false}
            url={webSearchUrl("")}
          />
        ) : (
          <MagnifyingGlassIcon className="size-3.5" />
        )}
      </span>
      <span className="flex-1 text-left">Search {webSearchEngineName()}</span>
      {isLit && !isCommandHeld ? (
        <Kbd aria-hidden>{osConventions().returnKey}</Kbd>
      ) : (
        <ShortcutKeys accelerator="CmdOrCtrl+Enter" isHeld={isCommandHeld} />
      )}
    </button>
  );
}

/**
 * The row for what Return opens from the box, as the command menu and the
 * address field show the same words: an address as Go to and its name, a
 * place on the computer by its path.
 */
function GoRow({
  isLit,
  onGo,
  opens,
  pages,
}: {
  isLit: boolean;
  onGo: () => void;
  opens: BoxOpens;
  pages: OfferedPage[];
}) {
  const appsBySlug = useAppsBySlug();
  const { chatTitles } = useShell();
  if (opens.kind === "path") {
    const fileName = typedFileName(opens.path);
    return (
      <ResultRow
        icon={
          fileName === undefined ? (
            <FileSystemFolderGlyph className="h-3 w-auto" />
          ) : (
            <FileTypeIcon className="size-4" fileName={fileName} />
          )
        }
        isLit={isLit}
        name={shownTypedPath(opens.path)}
        onOpen={onGo}
      />
    );
  }
  const address =
    opens.kind === "address" ? opens.address : typedAddress(opens.url);
  if (address === undefined) {
    return null;
  }
  return (
    <ResultRow
      icon={
        <TypedAddressMark
          address={address}
          className="size-4"
          isKnown={address.kind === "page" && isKnownSite(address.url, pages)}
        />
      }
      isLit={isLit}
      name={typedAddressLabel(
        typedAddressName(address, { appsBySlug, chatTitles }),
      )}
      onOpen={onGo}
    />
  );
}
