import { DuplicateIcon } from "@/client/components/icons/duplicate-icon";
import { NewTabIcon } from "@/client/components/icons/new-tab-icon";
import { RevealInFolderIcon } from "@/client/components/icons/reveal-in-folder";
import { TabGroupIcon } from "@/client/components/icons/tab-group-icon";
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
import { type LinkMenuRowId } from "@/shared/link-menu";
import { type ComponentType } from "react";

/** What each row of the shared link list (`linkMenuRows`) wears in a menu the app draws, a ⋯ menu and a right-click menu alike. */
export const LINK_ROW_ICONS: Record<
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
