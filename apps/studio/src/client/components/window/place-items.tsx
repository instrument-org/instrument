import { DuplicateIcon } from "@/client/components/icons/duplicate-icon";
import { NewTabIcon } from "@/client/components/icons/new-tab-icon";
import { RevealInFolderIcon } from "@/client/components/icons/reveal-in-folder";
import { TabGroupIcon } from "@/client/components/icons/tab-group-icon";
import { type MenuComponents } from "@/client/components/ui/menu-components";
import { type OpenDestination } from "@/client/hooks/use-open-target";
import { type LinkMenuRowId } from "@/shared/link-menu";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { ArrowLineDownIcon } from "@phosphor-icons/react/ArrowLineDown";
import { ArrowSquareInIcon } from "@phosphor-icons/react/ArrowSquareIn";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { ChatTextIcon } from "@phosphor-icons/react/ChatText";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { ExportIcon } from "@phosphor-icons/react/Export";
import { EyeIcon } from "@phosphor-icons/react/Eye";
import { FolderOpenIcon } from "@phosphor-icons/react/FolderOpen";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { PlusCircleIcon } from "@phosphor-icons/react/PlusCircle";
import { ScissorsIcon } from "@phosphor-icons/react/Scissors";
import { SquareSplitHorizontalIcon } from "@phosphor-icons/react/SquareSplitHorizontal";
import { StarIcon } from "@phosphor-icons/react/Star";
import { TextTIcon } from "@phosphor-icons/react/TextT";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { Fragment, type ComponentType, type ReactNode } from "react";

/** What each row of the shared link list (`linkMenuRows`) wears in a menu the app draws. */
const LINK_ROW_ICONS: Record<
  LinkMenuRowId,
  ComponentType<{ className?: string }>
> = {
  addToChat: ChatTextIcon,
  bookmark: StarIcon,
  copy: CopyIcon,
  copyItem: CopyIcon,
  copyText: TextTIcon,
  cut: ScissorsIcon,
  download: ArrowLineDownIcon,
  downloadAs: ArrowLineDownIcon,
  duplicate: DuplicateIcon,
  favorite: PlusCircleIcon,
  info: InfoIcon,
  open: ArrowSquareInIcon,
  openBrowser: GlobeIcon,
  openNewGroup: TabGroupIcon,
  openNewTab: NewTabIcon,
  openNewWindow: AppWindowIcon,
  openSplit: SquareSplitHorizontalIcon,
  openWith: ArrowSquareOutIcon,
  preview: EyeIcon,
  rename: PencilSimpleIcon,
  saveAs: ArrowLineDownIcon,
  share: ExportIcon,
  showInChat: ChatCircleIcon,
  showInFileManager: RevealInFolderIcon,
  showInFiles: RevealInFolderIcon,
  showPackageContents: FolderOpenIcon,
  trash: TrashIcon,
};

/**
 * The rows of a menu the app draws over a link or a file, from the list the
 * OS's own menu shows elsewhere (`useWindowPlaces`, `useBookmarkRow`), so
 * both read the same.
 */
export function PlaceItems({
  components,
  destinations,
}: {
  components: MenuComponents;
  destinations: OpenDestination[];
}) {
  return <LinkRowItems components={components} destinations={destinations} />;
}

/**
 * Rows of the shared link list drawn as a menu's items, a line above each
 * group after the first, each with its icon (`LINK_ROW_ICONS`). A surface
 * hands what it draws its own way: an icon (`icons`), the keys beside a row
 * (`shortcuts`), a row turned off (`disabled`), or a whole row drawn by it,
 * as Open With's submenu is (`render`).
 */
export function LinkRowItems({
  components: { Item, Separator, Shortcut },
  destinations,
  disabled = {},
  icons = {},
  render = {},
  shortcuts = {},
}: {
  components: MenuComponents;
  destinations: OpenDestination[];
  disabled?: Partial<Record<LinkMenuRowId, boolean>>;
  icons?: Partial<Record<LinkMenuRowId, ReactNode>>;
  render?: Partial<Record<LinkMenuRowId, ReactNode>>;
  shortcuts?: Partial<Record<LinkMenuRowId, null | string | undefined>>;
}) {
  return destinations.map((destination, index) => {
    const Icon = LINK_ROW_ICONS[destination.id];
    const shortcut = shortcuts[destination.id];
    const own = render[destination.id];
    return (
      <Fragment key={destination.id}>
        {destination.startsGroup && index > 0 ? <Separator /> : null}
        {own ?? (
          <Item
            disabled={disabled[destination.id] === true}
            onClick={destination.run}
            {...(destination.id === "trash"
              ? { variant: "destructive" as const }
              : {})}
          >
            {icons[destination.id] ?? <Icon className="size-4" />}
            <span>{destination.label}</span>
            {shortcut ? <Shortcut>{shortcut}</Shortcut> : null}
          </Item>
        )}
      </Fragment>
    );
  });
}
