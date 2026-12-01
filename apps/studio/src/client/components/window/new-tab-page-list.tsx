import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system";
import { Favicon, PageFavicon } from "@/client/components/favicon";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { shownTypedPath } from "@/client/lib/locate-typed-path";
import {
  webSearchEngineName,
  webSearchUrl,
} from "@/client/lib/resolve-url-or-search";
import { typedAddress } from "@/client/lib/typed-address";
import { typedFileName } from "@/client/lib/typed-path";
import { cn } from "@/client/lib/utils";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";

import { useAppsBySlug } from "./apps-by-slug";
import { type BoxOpens } from "./new-tab-box";
import { type OfferedPage } from "./omnibar-match";
import { type PageRow } from "./page-rows";
import { pageRowText, ResultRow } from "./result-row";
import { useShell } from "./shell-context";
import {
  isKnownSite,
  TypedAddressMark,
  typedAddressLabel,
  typedAddressName,
} from "./typed-address-row";

/**
 * The list under a new tab's box: first what Return opens, when it opens
 * something, then the pages one word finds, in the rows the address field
 * and the command menu list them in, and at its foot the line that says the
 * command key with Return searches the web. With no rows, the line stands
 * under the box alone. The one lit is the one the arrows moved to, or else
 * the row Return opens.
 */
export function NewTabPageList({
  className,
  lit,
  onGo,
  onOpen,
  opens,
  pages,
  rows,
  search,
}: {
  className?: string;
  /** The row the arrows moved to; -1 is none. */
  lit: number;
  onGo: () => void;
  onOpen: (row: PageRow) => void;
  /** What Return opens from the box, the list's first row; none leaves it out. */
  opens: BoxOpens | undefined;
  /** The pages the window knows, for whether a typed site wears its icon. */
  pages: OfferedPage[];
  rows: PageRow[];
  /** The web search line at the list's foot; none leaves it out. */
  search: SearchLine | undefined;
}) {
  if (opens === undefined && rows.length === 0) {
    return search === undefined ? null : (
      <div className={className} data-slot="new-tab-pages">
        <WebSearchLine {...search} />
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex flex-col rounded-xl bg-card p-1 shadow-xs ring-1 ring-foreground/6",
        className,
      )}
      data-slot="new-tab-pages"
      role="listbox"
    >
      {opens !== undefined && (
        <GoRow isLit={lit === -1} onGo={onGo} opens={opens} pages={pages} />
      )}
      {rows.map((row, index) => (
        <ResultRow
          {...pageRowText(row)}
          icon={
            <PageFavicon
              className="size-4"
              favicon={row.page.favicon}
              hasTooltip={false}
              url={row.page.url}
            />
          }
          isLit={index === lit}
          key={row.address}
          onOpen={() => {
            onOpen(row);
          }}
        />
      ))}
      {search !== undefined && (
        <div className="-mx-1 mt-1 border-t border-foreground/6 px-1 pt-1">
          <WebSearchLine {...search} />
        </div>
      )}
    </div>
  );
}

type SearchLine = {
  /** Whether the command key is down, so Return with it searches. */
  isHeld: boolean;
  onSearch: () => void;
};

/**
 * What the command key with Return does from the box, searching the web with
 * the engine Settings chose, as a button that does it too. Lit, with the
 * engine's icon, while the command key is down.
 */
function WebSearchLine({ isHeld, onSearch }: SearchLine) {
  return (
    <button
      className={cn(
        "flex h-7 w-max items-center gap-2 rounded-lg px-2.5 text-[13px]",
        isHeld
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/50",
      )}
      data-held={isHeld || undefined}
      data-slot="new-tab-search"
      onClick={onSearch}
      // The caret stays where the words are typed as the line is pressed.
      onPointerDown={(event) => {
        event.preventDefault();
      }}
      tabIndex={-1}
      type="button"
    >
      <span className="grid size-4 place-items-center">
        {isHeld ? (
          <Favicon
            className="size-4"
            hasTooltip={false}
            url={webSearchUrl("")}
          />
        ) : (
          <MagnifyingGlassIcon className="size-3.5" />
        )}
      </span>
      Search {webSearchEngineName()}
      <ShortcutKeys accelerator="CmdOrCtrl+Enter" />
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
