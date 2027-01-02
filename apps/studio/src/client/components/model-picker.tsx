import { noResultsFor } from "@/client/lib/no-results";
import { ExternalLink } from "@/client/components/external-link";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { useOpenSettings } from "@/client/components/window/use-open-settings";
import { Button } from "@/client/components/ui/button";
import { selectTriggerStyles } from "@/client/components/ui/select";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/client/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import {
  accountNameOf,
  chosenModelOn,
  isFoldedAway,
  isOurOwnModel,
  type PickerRow,
  type RailGroup,
  railGroups,
  rowsForConnection,
  rowsForSearch,
} from "@/client/lib/model-picker-rows";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { openReportDialog } from "@/client/atoms/report-dialog";
import {
  autoIncludedLine,
  describeWhen,
  modelsHeldBack,
  type NextStep,
  type NoticeAction,
} from "@/client/lib/billing";
import {
  openAccount,
  openPlans,
  openWebsitePage,
} from "@/client/lib/billing-website";
import {
  type AccountUsage,
  claudeUsageOptions,
  readingOf,
  RUNNING_LOW_PERCENT,
} from "@/client/lib/claude-usage";
import { contactReport } from "@/client/lib/problem-reports";
import {
  accountLine,
  CLAUDE_LIMITS,
  railEntries,
  type RailEntry,
} from "@/client/lib/model-picker-rail";
import {
  listFailureNotice,
  type ModelAction,
  type ModelNotice,
} from "@/client/lib/model-status";
import { readChoice } from "@/client/lib/model-choice";
import { IconButton } from "@/client/components/icon-button";
import { providerSettingsRequest } from "@/client/lib/provider-settings";
import { cn } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { type SignedOutAccount } from "@/shared/notices";
import { type ConnectPhase } from "@/client/hooks/use-connect-flow";
import { type PlanProvider } from "@/client/hooks/use-connected-plans";
import { CONNECT_NAMES } from "@/client/lib/connect-copy";
import { useManageConnection } from "@/client/hooks/use-manage-connection";
import {
  useOpenPageBeside,
  useOpenUsagePage,
} from "@/client/hooks/use-open-usage-page";
import {
  type AIGatewayModel,
  type AIGatewayModelURI,
  type ModelChoice,
  modelNameFromURI,
  readModelURI,
} from "@instrument-org/ai-gateway/client";
import {
  AIProviderConfigIdSchema,
  type AIProviderType,
  APP_NAME,
  APP_URL,
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  GROK_ACCOUNT_PROVIDER_CONFIG,
  OUR_MODELS,
} from "@instrument-org/shared";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CaretUpDownIcon } from "@phosphor-icons/react/CaretUpDown";
import { CaretUpIcon } from "@phosphor-icons/react/CaretUp";
import { LightningIcon } from "@phosphor-icons/react/Lightning";
import { ShieldCheckIcon } from "@phosphor-icons/react/ShieldCheck";
import { SlidersHorizontalIcon } from "@phosphor-icons/react/SlidersHorizontal";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type PointerEvent,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { capitalize } from "radashi";

import { AIProviderIcon } from "./ai-provider-icon";
import { ActionLabel } from "./action-label";
import { FuzzyHighlight } from "./fuzzy-highlight";
import { ModelChoiceMenu } from "./model-choice-menu";
import { dayOfYear, timeOfDay } from "@/client/lib/date-words";
import { ModelDetailsCard } from "./model-details-card";
import { ModelMakerIcon } from "./model-maker-icon";
import { ShortcutKeys } from "./shortcut-keys";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Delayed } from "./ui/delayed";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "./ui/hover-card";
import { Spinner } from "./ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { usePendingGrokCode } from "./window/plan-sign-in";
import { SignInWaitingLine, WaitingLine } from "./window/sign-in-button";
import { usePlanConnect } from "./window/use-plan-connect";
import { type SignInDestinationOrLink } from "./window/use-sign-in-landing";

/**
 * The size the panel asks for before the window has a say: a rail of
 * connections and a list wide enough to read a model's name and the line
 * under it, and tall enough that a provider's list reads as a list. Fixed
 * rather than fitted to the list, so moving between connections does not
 * resize the panel under the pointer.
 */
const PANEL_WIDTH_REM = 42.5;
const PANEL_WIDTH = `${String(PANEL_WIDTH_REM)}rem`;
const PANEL_HEIGHT_REM = 32.5;
const PANEL_HEIGHT = `${String(PANEL_HEIGHT_REM)}rem`;
/** The narrower panel shown while there is nothing to pick. */
const EMPTY_PANEL_WIDTH = "23.75rem";

/** The chosen model's row, the same pressed state the inbox's filters use. */
export const CHOSEN = "bg-accent text-accent-foreground";

/** How a model's choices are set after its name in the button. */
const WORDS = "flex shrink-0 items-center gap-1 text-xs leading-4 font-medium";

type ModelList = RPCOutput["workspace"]["models"]["list"];

export function ModelPicker({
  align = "start",
  choice,
  className = "",
  connections,
  disabled = false,
  errors,
  hasShortcut = false,
  images,
  isError = false,
  isLoading = false,
  isOtherComputer = false,
  look = "composer",
  models,
  modelURI,
  notice,
  onAccountChange,
  onAction,
  onAddProvider,
  onChoiceChange,
  onChoiceClosed,
  onClose,
  onOpenChange,
  onValueChange,
  open: openProp,
  selectedModel,
  signedOut,
  usageThere,
}: {
  /** Which edge of the trigger the panel lines up with: the end for a trigger at the right of its row. */
  align?: "end" | "start";
  /** What was chosen for the model: how hard it thinks, and Fast. */
  choice?: ModelChoice;
  className?: string;
  /** This computer's connections, which the rail lists whether or not they list any models. */
  connections?: ModelList["connections"];
  disabled?: boolean;
  errors?: ModelList["errors"];
  /** Answers Choose Model's chord, so the tooltip shows its keys: the composer's picker, not Settings'. */
  hasShortcut?: boolean;
  /**
   * The composer's Images tab beside Chat, for the image model every chat
   * makes images with. The panel opens on Chat each time.
   */
  images?: {
    /** Whether a search finds any image model, which a Chat search that finds no chat model then offers. */
    finds: (query: string) => boolean;
    /** The tab's panel: `lead` (the tabs) before its search, and `query` to open on. */
    panel: (tab: {
      lead: React.ReactNode;
      onClose: () => void;
      query: string;
    }) => React.ReactNode;
  };
  isError?: boolean;
  isLoading?: boolean;
  /**
   * Lists another computer's models, through that computer's connections:
   * no Add a provider and no way to Settings, which are this computer's.
   */
  isOtherComputer?: boolean;
  /** How the button looks: a quiet word in a chat's composer, or a select, as Settings' dropdowns are. */
  look?: "composer" | "select";
  models?: AIGatewayModel.Type[];
  /** The current selection, which the models list may no longer resolve. */
  modelURI?: AIGatewayModelURI.Type;
  /** What the composer is saying about the chosen model, repeated over the list. */
  notice?: ModelNotice | null;
  /**
   * Hears the chosen model on another account of its plan, with its choice, as
   * that account is chosen in the panel, which stays up. `onValueChange` hears
   * it where this isn't given.
   */
  onAccountChange?: (
    value: AIGatewayModelURI.Type,
    picked: { choice: ModelChoice | undefined },
  ) => void;
  onAction?: (action: ModelAction) => void;
  onAddProvider?: () => void;
  onChoiceChange?: (choice: ModelChoice | undefined) => void;
  /** Takes the focus after the choices have been opened from the button. */
  onChoiceClosed?: () => void;
  onClose?: () => void;
  onOpenChange?: (open: boolean) => void;
  /** `picked` is there when the model was picked with a level or Fast from its row, which goes with it. */
  onValueChange: (
    value: AIGatewayModelURI.Type,
    picked?: { choice: ModelChoice | undefined },
  ) => void;
  /** Open from outside, for a surface that offers the picker from a menu rather than its own button. */
  open?: boolean;
  selectedModel?: AIGatewayModel.Type;
  /** The accounts signed out without the person asking, which the rail offers to sign in to again. */
  signedOut?: readonly SignedOutAccount[];
  /** How much of each account's plan is used, by connection id, as another computer last said (`isOtherComputer`). */
  usageThere?: ReadonlyMap<string, AccountUsage>;
}) {
  const [open, setOpen] = useState(false);
  const isOpen = openProp ?? open;
  // Whether the choices are open from the words in the button.
  const [choicesOpen, setChoicesOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  // The tab shown, and the search Images opens on when a Chat search sent it.
  const [tab, setTab] = useState<{ query?: string; shows: PickerTab }>(
    CHAT_TAB,
  );
  // Each opening starts on Chat, whatever tab the last one closed on.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setTab(CHAT_TAB);
    }
  }

  const closePopover = () => {
    setOpen(false);
    onClose?.();
  };

  const isProblem = notice?.tone === "problem";
  const chosen = readChoice(selectedModel, choice);
  // The level the model runs at on Default goes unsaid, picked by name or not.
  const pickedLabel = chosen.effort?.label;
  const defaultLabel = selectedModel?.choices?.defaultLabel;
  const chosenLabel = pickedLabel === defaultLabel ? undefined : pickedLabel;
  // The open menu hangs from the words, so they stay until it closes.
  const staysForMenu = choicesOpen && !chosenLabel && !chosen.fast;
  const effortLabel = staysForMenu ? (pickedLabel ?? "Default") : chosenLabel;
  // What was chosen, after the model's name, while it differs from Default.
  const words = (effortLabel || chosen.fast) && (
    <>
      {effortLabel}
      {chosen.fast && (
        <LightningIcon aria-hidden className="size-3" weight="fill" />
      )}
    </>
  );
  const selectedName =
    selectedModel?.name.trim() ??
    (modelURI ? (modelNameFromURI(modelURI) ?? null) : null);
  // "Sonnet 5.6" is as clear without it, where "GPT" or "Grok" is most of a name.
  const maker = /^Claude (?=\S)/.exec(selectedName ?? "")?.[0] ?? "";
  // Nothing connected yet: the panel is only a way to connect something, with
  // no search or provider rail around an empty list.
  const rail = railEntries({ connections, errors, models, notice, signedOut });
  const isEmpty =
    !isOtherComputer && !isLoading && !isError && rail.length === 0;
  const account = useChosenAccount(rail, connectionOf(selectedModel, modelURI));
  const isListing =
    isLoading || (!models?.length && rail.some((entry) => entry.isLoading));
  const placeholderText = isListing
    ? "Loading models…"
    : isError
      ? "Couldn’t load models"
      : models?.length
        ? "Select a model"
        : "No models available";

  // The words of the button, in the composer's small type or a select's.
  const text = look === "select" ? undefined : "text-xs leading-4 font-medium";
  const withTooltip = (named: React.ReactElement) => (
    <Tooltip>
      <TooltipTrigger asChild>{named}</TooltipTrigger>
      <TooltipContent>
        <p className="flex items-center gap-2">
          {isProblem ? (
            notice.text
          ) : account ? (
            <AccountAndAddress account={account} />
          ) : (
            selectedModel?.providerName
          )}
          {hasShortcut && (
            <ShortcutKeys
              accelerator={WINDOW_SHORTCUTS.chooseModel.accelerator}
              aria-hidden
            />
          )}
        </p>
        {isProblem && account && (
          <p>
            <AccountAndAddress account={account} />
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  );
  const mark = (
    <span className="flex shrink-0">
      {selectedModel && !isProblem ? (
        <AIProviderIcon
          className="size-4"
          type={selectedModel.params.provider}
        />
      ) : (
        <WarningIcon className="size-4" />
      )}
    </span>
  );
  const named = selectedName && (
    <span className={cn("flex min-w-0 items-center gap-2", text)}>
      {account ? mark : withTooltip(mark)}
      {/* `data-fold` marks what a narrow composer drops (`ComposerActions`). */}
      <span className="min-w-0 flex-1 truncate" data-fold="model-name">
        {maker && (
          // The space kept, so it is as wide dropped as shown.
          <span className="whitespace-pre" data-fold="model-maker">
            {maker}
          </span>
        )}
        {selectedName.slice(maker.length)}
        {account && (
          <span
            className="whitespace-pre opacity-75"
            data-fold="model-account"
          >{` · ${account.label}`}</span>
        )}
      </span>
    </span>
  );
  const trigger = (
    <>
      {named ? (
        // The whole of it with an account, which a narrow composer drops.
        account ? (
          withTooltip(named)
        ) : (
          named
        )
      ) : isEmpty ? (
        <span className={cn("flex items-center gap-1.5", text)}>
          <InfoIcon className="size-4 shrink-0" />
          Add a provider
        </span>
      ) : (
        <span className={cn(text, "opacity-50")}>{placeholderText}</span>
      )}
      {words && (
        // Room for the words, which are a button of their own laid over it.
        <span
          aria-hidden
          className={cn(WORDS, "invisible")}
          data-fold="model-choice"
        >
          {words}
        </span>
      )}
      {look === "select" ? (
        <CaretDownIcon className="size-4 opacity-50" />
      ) : (
        <span className="shrink-0" data-fold="model-caret">
          <CaretDownIcon className="size-3" />
        </span>
      )}
    </>
  );

  // Only where both tabs can show: with no chat model the panel is only a way to connect one.
  const tabs = images && !isEmpty && (
    <PickerTabs
      onChange={(shows) => {
        setTab({ shows });
      }}
      shows={tab.shows}
    />
  );

  return (
    <Popover
      onOpenChange={(next) => {
        if (next) {
          setOpen(true);
        } else {
          closePopover();
        }
        onOpenChange?.(next);
      }}
      open={isOpen}
    >
      <span className={cn("group/model relative flex max-w-full", className)}>
        <PopoverTrigger asChild>
          {look === "select" ? (
            <button
              aria-expanded={isOpen}
              aria-label="Model"
              className={cn(
                selectTriggerStyles,
                "max-w-full min-w-0 text-left",
              )}
              data-size="sm"
              disabled={disabled || isLoading}
              role="combobox"
              type="button"
            >
              {trigger}
            </button>
          ) : (
            <Button
              aria-expanded={isOpen}
              aria-label="Model"
              className={cn(
                "flex h-auto max-w-full min-w-0 items-center justify-between gap-2 rounded-lg px-1.5! py-1 text-left",
                "text-gray-400 hover:text-gray-400 dark:text-gray-500 dark:hover:text-gray-500",
                isProblem &&
                  "text-yellow-700 hover:text-yellow-700 dark:text-yellow-300 dark:hover:text-yellow-300",
                // An invitation to connect something rather than a fault.
                isEmpty &&
                  "text-brand-700 not-disabled:hover:text-brand-700 dark:text-brand-300 dark:not-disabled:hover:text-brand-300",
              )}
              disabled={disabled || isLoading}
              role="combobox"
              size="sm"
              variant="ghost"
            >
              {trigger}
            </Button>
          )}
        </PopoverTrigger>
        {words && selectedModel && onChoiceChange && (
          <ModelChoiceMenu
            choice={choice}
            model={selectedModel}
            onChange={onChoiceChange}
            onClosed={onChoiceClosed}
            onOpenChange={setChoicesOpen}
            side="top"
            tooltip="Change effort and speed"
          >
            <button
              aria-label={`Effort and speed: ${[effortLabel, chosen.fast && "Fast"].filter(Boolean).join(", ")}`}
              // Past the caret, the gap before it and the button's padding.
              className={cn(
                WORDS,
                "absolute top-1/2 -translate-y-1/2 rounded-sm text-gray-400 outline-offset-2 hover:text-foreground data-[state=open]:text-foreground dark:text-gray-500 dark:hover:text-foreground",
                look === "select"
                  ? "right-9"
                  : "right-6.5 group-has-[[data-fold=model-caret][data-dropped]]/model:right-1.5 group-has-[[data-fold=model-choice][data-dropped]]/model:hidden",
              )}
              disabled={disabled}
              type="button"
            >
              {words}
            </button>
          </ModelChoiceMenu>
        )}
      </span>
      <PickerPanelFrame align={align} isEmpty={isEmpty} ref={panelRef}>
        {isOpen &&
          images &&
          tab.shows === "images" &&
          images.panel({
            lead: tabs,
            onClose: closePopover,
            query: tab.query ?? "",
          })}
        {isOpen && isEmpty && (
          <NoModelsYet
            onAddProvider={() => {
              closePopover();
              onAddProvider?.();
            }}
          />
        )}
        {isOpen && !isEmpty && tab.shows === "chat" && (
          <PickerPanel
            isError={isError}
            isOtherComputer={isOtherComputer}
            usageThere={usageThere}
            lead={tabs}
            models={models ?? []}
            modelURI={modelURI}
            notice={notice}
            onAccountChange={(model) => {
              (onAccountChange ?? onValueChange)(model.uri, { choice });
            }}
            onAction={(action) => {
              // Before the action, whose dialog may take the focus.
              if (action.kind !== "retry") {
                closePopover();
              }
              onAction?.(action);
            }}
            onAddProvider={() => {
              closePopover();
              onAddProvider?.();
            }}
            onOpenLink={closePopover}
            onPick={(model) => {
              onValueChange(model.uri);
              closePopover();
            }}
            onSearchImages={
              images &&
              ((query) =>
                images.finds(query)
                  ? () => {
                      setTab({ query, shows: "images" });
                    }
                  : undefined)
            }
            rail={rail}
            rowChoices={
              onChoiceChange && {
                choice,
                onChoose: (model, next) => {
                  if (model.uri === selectedModel?.uri) {
                    onChoiceChange(next);
                  } else {
                    onValueChange(model.uri, { choice: next });
                  }
                },
                onLevelChosen: closePopover,
              }
            }
            selectedModel={selectedModel}
          />
        )}
      </PickerPanelFrame>
    </Popover>
  );
}

type PickerTab = "chat" | "images";

const CHAT_TAB = { shows: "chat" } as const;

/**
 * Chat and Images at the head of the composer's panel. The panel's list
 * answers the arrow keys and Return wherever the focus is in it, so the tabs
 * keep their keys to themselves, all but Escape, which closes the panel.
 */
function PickerTabs({
  onChange,
  shows,
}: {
  onChange: (shows: PickerTab) => void;
  shows: PickerTab;
}) {
  return (
    <Tabs
      className="shrink-0"
      onKeyDown={(event) => {
        if (event.key !== "Escape") {
          event.stopPropagation();
        }
      }}
      onValueChange={(value) => {
        onChange(value === "images" ? "images" : "chat");
      }}
      value={shows}
    >
      <TabsList className="h-8 rounded-xl bg-black/[0.04] p-0.5 before:rounded-[10px] dark:bg-white/[0.06]">
        <TabsTrigger className="rounded-[10px] px-3 text-[13px]" value="chat">
          Chat
        </TabsTrigger>
        <TabsTrigger className="rounded-[10px] px-3 text-[13px]" value="images">
          Images
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

/** The room Radix finds for the panel. */
const PANEL_AVAILABLE_WIDTH = "var(--radix-popover-content-available-width)";

/**
 * The panel the picker opens, at the size it asks for, or narrower while
 * there is nothing to pick.
 */
export function PickerPanelFrame({
  align,
  children,
  isEmpty,
  ref,
}: {
  align: "end" | "start";
  children: React.ReactNode;
  isEmpty: boolean;
  ref?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <PopoverContent
      align={align}
      // The composer's corner, which its menus wear too. What sits inside
      // is 8px in, so it rounds at 12px and curves alongside it.
      className="flex flex-col rounded-[20px] p-0"
      maxHeight={PANEL_HEIGHT}
      ref={ref}
      style={
        isEmpty
          ? {
              maxWidth: PANEL_AVAILABLE_WIDTH,
              width: EMPTY_PANEL_WIDTH,
            }
          : {
              height: PANEL_HEIGHT,
              maxWidth: PANEL_AVAILABLE_WIDTH,
              width: PANEL_WIDTH,
            }
      }
    >
      {children}
    </PopoverContent>
  );
}

/** What the picker offers a row for choosing its model's level and Fast. */
type RowChoices = {
  /** The chosen model's choice; any other row starts on Default. */
  choice: ModelChoice | undefined;
  /** A row's choice, which picks its model when another is chosen. */
  onChoose: (
    model: AIGatewayModel.Type,
    choice: ModelChoice | undefined,
  ) => void;
  /** A level closes the picker; Fast leaves it up. */
  onLevelChosen: () => void;
};

/** RowChoices, with the one row whose levels are open and where the focus goes when they close. */
type RowLevels = RowChoices & {
  onClosed: () => void;
  openFor: string | undefined;
  setOpenFor: (uri: string | undefined) => void;
};

/**
 * The panel's insides, mounted only while it is open, so each opening starts
 * on the chosen model's connection with an empty search.
 */
function PickerPanel({
  isError,
  isOtherComputer,
  usageThere,
  lead,
  models,
  modelURI,
  notice,
  onAccountChange,
  onAction,
  onAddProvider,
  onOpenLink,
  onPick,
  onSearchImages,
  rail,
  rowChoices,
  selectedModel,
}: {
  isError: boolean;
  isOtherComputer: boolean;
  usageThere: ReadonlyMap<string, AccountUsage> | undefined;
  /** Before the search: the composer's tabs. */
  lead?: React.ReactNode;
  models: AIGatewayModel.Type[];
  modelURI?: AIGatewayModelURI.Type;
  notice?: ModelNotice | null;
  /** Hears the chosen model on another account of its plan, as that account is chosen. */
  onAccountChange: (model: AIGatewayModel.Type) => void;
  onAction: (action: ModelAction) => void;
  onAddProvider: () => void;
  /** Closes the panel as a link in it opens a page. */
  onOpenLink: () => void;
  onPick: (model: AIGatewayModel.Type) => void;
  /** For a search, what opens Images on it, where the search finds image models there. */
  onSearchImages?: (query: string) => (() => void) | undefined;
  rail: RailEntry[];
  /** Lets a row choose its model's level and Fast. */
  rowChoices?: RowChoices;
  selectedModel?: AIGatewayModel.Type;
}) {
  const chosenConnection = connectionOf(selectedModel, modelURI);
  const chosenName =
    selectedModel?.name.trim() ??
    (modelURI ? modelNameFromURI(modelURI) : undefined);
  const [openId, setOpenId] = useState(
    () =>
      rail.find((entry) => entry.id === chosenConnection)?.id ?? rail[0]?.id,
  );
  const [query, setQuery] = useState("");
  // The row whose levels are open, which → opens from the search.
  const [levelsFor, setLevelsFor] = useState<string>();
  const searchRef = useRef<HTMLDivElement>(null);
  // A chosen model the recommendations leave out opens the whole list,
  // since the picker's first answer is what is chosen.
  const [showAll, setShowAll] = useState(
    () =>
      selectedModel !== undefined &&
      selectedModel.params.providerConfigId === openId &&
      isFoldedAway(models, selectedModel),
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const engaged = usePanelEngaged();
  const detailsCard = useDetailsCard();

  const { data: billingStatus } = useBillingStatus();
  const heldBack = modelsHeldBack(billingStatus, new Date());
  const opened = rail.find((entry) => entry.id === openId) ?? rail[0];
  const groups = railGroups(rail);
  const openedGroup = groups.find((group) =>
    group.members.some((entry) => entry === opened),
  );
  const searching = query.trim().length > 0;
  const searchImages = searching ? onSearchImages?.(query) : undefined;
  const rows: PickerRow[] = searching
    ? rowsForSearch({
        models: heldBack
          ? models.filter(
              (model) => model.params.provider !== OUR_MODELS.providerType,
            )
          : models,
        query,
      })
    : opened && !opened.failed
      ? rowsForConnection({ connectionId: opened.id, models, showAll })
      : [];
  // A newer release of the chosen model is offered on the chosen row itself,
  // beside what replaced it, rather than in a banner of its own.
  const offer =
    notice?.tone === "offer" && notice.action?.kind === "switch"
      ? notice.action
      : undefined;
  // Auto alone is the answer rather than a list of one.
  const autoOnly =
    !searching && rows.length === 1 && rows[0]?.type === "auto"
      ? rows[0]
      : undefined;
  // Instrument's own models run on Instrument's servers, the only ones the app
  // can promise about, so only their list ends on what happens to a chat there.
  const listsOurModels =
    !searching &&
    !isError &&
    !heldBack &&
    opened?.isOurs === true &&
    !opened.failed &&
    !opened.missing &&
    rows.length > 0;

  return (
    <Command
      {...engaged}
      label="Search models"
      onKeyDown={(event) => {
        if (!movesHighlight(event.nativeEvent)) {
          detailsCard.showForKeys(undefined);
        }
        if (event.key !== "ArrowRight" || !rowChoices) {
          return;
        }
        // Only past the end of the search, so → still moves the caret in it.
        const field = event.target;
        if (
          field instanceof HTMLInputElement &&
          (field.selectionStart !== field.value.length ||
            field.selectionEnd !== field.value.length)
        ) {
          return;
        }
        const uri = event.currentTarget
          .querySelector('[data-slot="command-item"][data-selected="true"]')
          ?.getAttribute("data-value");
        if (models.find((model) => model.uri === uri)?.choices) {
          event.preventDefault();
          setLevelsFor(uri ?? undefined);
        }
      }}
      onKeyUp={(event) => {
        if (movesHighlight(event.nativeEvent)) {
          const uri = event.currentTarget
            .querySelector('[data-slot="command-item"][data-selected="true"]')
            ?.getAttribute("data-value");
          // Auto and Show all models have no card.
          detailsCard.showForKeys(
            rows.find((row) => row.type === "model" && row.model.uri === uri) &&
              (uri ?? undefined),
          );
        }
      }}
      onPointerMove={() => {
        detailsCard.showForKeys(undefined);
      }}
      shouldFilter={false}
    >
      <PickerSearch
        lead={lead}
        onValueChange={setQuery}
        placeholder="Search models"
        ref={searchRef}
        value={query}
      />
      <div className="flex min-h-0 flex-1">
        <ProviderRail
          chosenConnection={chosenConnection}
          chosenName={chosenName}
          groups={groups}
          onAddProvider={isOtherComputer ? undefined : onAddProvider}
          onOpen={(id) => {
            setOpenId(id);
            setQuery("");
            setShowAll(false);
          }}
          onOpenLink={isOtherComputer ? undefined : onOpenLink}
          openedGroup={searching ? undefined : openedGroup}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!searching && openedGroup && openedGroup.members.length > 1 && (
            <AccountMenu
              accounts={openedGroup.members}
              canManage={!isOtherComputer}
              onChoose={(id) => {
                setOpenId(id);
                const moved = chosenModelOn({
                  accountId: id,
                  chosen: selectedModel?.uri ?? modelURI,
                  models,
                });
                setShowAll(moved !== undefined && isFoldedAway(models, moved));
                if (moved) {
                  onAccountChange(moved);
                }
              }}
              openId={opened?.id}
              provider={openedGroup.provider}
              usageThere={usageThere}
            />
          )}
          <div
            className="relative min-h-0 min-w-0 flex-1 overflow-y-auto scroll-fade-y"
            data-slot="model-picker-scroll"
            ref={scrollRef}
          >
            <CommandList className="max-h-none! overflow-visible! p-2">
              {opened?.failed && !searching ? (
                <FailedConnection
                  entry={opened}
                  failure={opened.failed}
                  onOpenLink={onOpenLink}
                  onRetry={() => {
                    onAction(RETRY);
                  }}
                />
              ) : opened?.missing && !searching ? (
                <MissingConnection
                  // The account menu above names it where it shows.
                  account={
                    openedGroup && openedGroup.members.length > 1
                      ? undefined
                      : opened.missing.account
                  }
                  notice={opened.missing}
                  onAction={onAction}
                />
              ) : isError ? (
                <EmptyMessage text="Couldn’t load models">
                  <Button
                    onClick={() => {
                      onAction(RETRY);
                    }}
                    size="sm"
                    variant="outline"
                  >
                    Try again
                  </Button>
                </EmptyMessage>
              ) : rows.length === 0 && !searching && opened ? (
                <NothingListed
                  entry={opened}
                  onRetry={() => {
                    onAction(RETRY);
                  }}
                />
              ) : rows.length === 0 ? (
                <EmptyMessage text={noResultsFor(query)}>
                  {searchImages ? (
                    <Button onClick={searchImages} size="sm" variant="outline">
                      Search in Images
                    </Button>
                  ) : (
                    !isOtherComputer &&
                    !rail.some(problemOf) && (
                      <AddProviderButton onClick={onAddProvider} />
                    )
                  )}
                </EmptyMessage>
              ) : heldBack &&
                !searching &&
                opened?.provider === OUR_MODELS.providerType ? (
                <PlanNeeded
                  models={rows.flatMap((row) =>
                    row.type === "auto" || row.type === "model"
                      ? [row.model.name.trim()]
                      : [],
                  )}
                  step={heldBack}
                />
              ) : autoOnly ? (
                <AutoOnly
                  chosen={selectedModel?.uri === autoOnly.model.uri}
                  model={autoOnly.model}
                  onPick={onPick}
                />
              ) : (
                <VirtualRows
                  detailsCard={detailsCard}
                  offer={offer}
                  onAction={onAction}
                  onOpenLink={onOpenLink}
                  onPick={onPick}
                  onShowAll={setShowAll}
                  rowLevels={
                    rowChoices && {
                      ...rowChoices,
                      // Back to the search, where the panel's keys are: on the
                      // button, its tooltip would take the next Escape.
                      onClosed: () => {
                        searchRef.current?.querySelector("input")?.focus();
                      },
                      openFor: levelsFor,
                      setOpenFor: setLevelsFor,
                    }
                  }
                  rows={rows}
                  scrollRef={scrollRef}
                  selectedModel={selectedModel}
                />
              )}
              {searching && (
                <UnsearchedConnections
                  groups={groups}
                  onAction={onAction}
                  onOpenLink={onOpenLink}
                />
              )}
            </CommandList>
          </div>
          {listsOurModels && <OurModelsPrivacy onOpenLink={onOpenLink} />}
          {!searching &&
            opened &&
            !opened.failed &&
            !opened.missing &&
            rows.length > 0 &&
            (opened.provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type ? (
              isOtherComputer ? (
                <UsageBand reading={usageThere?.get(opened.id)} />
              ) : (
                <ClaudeUsage accountId={opened.id} />
              )
            ) : !isOtherComputer &&
              opened.provider === CHATGPT_ACCOUNT_PROVIDER_CONFIG.type ? (
              <ChatGPTUsage onOpenLink={onOpenLink} />
            ) : !isOtherComputer && opened.billingURL ? (
              <KeyBalance
                billingURL={opened.billingURL}
                connectionId={opened.id}
                onOpenLink={onOpenLink}
                provider={opened.provider}
              />
            ) : null)}
        </div>
      </div>
    </Command>
  );
}

/**
 * The panel's rail: each connection, a plan's accounts as one entry, with
 * the chosen model named under the one that has it, then Add a provider. The
 * open entry has the way to its place in Settings.
 */
export function ProviderRail({
  chosenConnection,
  chosenName,
  groups,
  onAddProvider,
  onOpen,
  onOpenLink,
  openedGroup,
}: {
  chosenConnection: string | undefined;
  chosenName: null | string | undefined;
  groups: RailGroup<RailEntry>[];
  /** Ends the rail with Add a provider, where given. */
  onAddProvider?: () => void;
  /** Opens a connection's list, by its id. */
  onOpen: (id: string | undefined) => void;
  /** Closes the picker before Settings opens; without it, no entry offers Settings. */
  onOpenLink?: (() => void) | undefined;
  /** The entry whose list shows, none while a search does. */
  openedGroup: RailGroup<RailEntry> | undefined;
}) {
  return (
    <div className="flex w-50 shrink-0 flex-col border-r bg-muted/40">
      <nav
        aria-label="AI providers"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto scroll-fade-y p-2"
      >
        {groups.map((group) => {
          const isOpen = group === openedGroup;
          const held = group.members.find(
            (entry) => entry.id === chosenConnection,
          );
          const isTroubled = group.members.some(problemOf);
          const isChosenMissing = held?.missing !== undefined;
          const canManage =
            isOpen &&
            onOpenLink !== undefined &&
            group.members.some((entry) => !entry.missing);
          return (
            <div className="relative flex shrink-0" key={group.id}>
              <button
                aria-current={isOpen ? "true" : undefined}
                className={cn(
                  "flex min-h-8 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1 text-left text-sm hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
                  isOpen && "bg-black/[0.06] font-medium dark:bg-white/10",
                  canManage && "pr-9",
                )}
                onClick={() => {
                  // A plan's accounts open on the one with the chosen model.
                  onOpen((held ?? group.members[0])?.id);
                }}
                // A click leaves the caret in the search.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                type="button"
              >
                <AIProviderIcon
                  className="size-4 shrink-0"
                  colored
                  type={group.provider}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">
                    {group.name}
                    {/* Named for what pressing it shows, so the accessibility
                        tree says where the rest of the models are while the
                        list holds one connection's. */}
                    <span className="sr-only"> models</span>
                  </span>
                  {/* Where the chosen model lives, named under its
                      connection, so browsing another connection does not
                      lose it and the connection's own name keeps its room. */}
                  {held && !held.failed && !held.missing && (
                    <>
                      {chosenName && (
                        <span
                          aria-hidden
                          className="truncate text-xs font-normal text-muted-foreground"
                        >
                          {chosenName}
                        </span>
                      )}
                      <span className="sr-only">(has the chosen model)</span>
                    </>
                  )}
                </span>
                {group.members.some((entry) => entry.isLoading) ? (
                  <Delayed placeholder={isTroubled && <TroubleMark />}>
                    <Spinner
                      className="size-3.5 text-muted-foreground"
                      delay={0}
                    />
                  </Delayed>
                ) : (
                  isTroubled && <TroubleMark />
                )}
                {isChosenMissing && (
                  <span className="sr-only">(has the chosen model)</span>
                )}
              </button>
              {canManage && (
                <ManageButton
                  className="absolute top-1/2 right-1.5 -translate-y-1/2"
                  configId={group.members[0]?.id}
                  name={group.name}
                  onOpenLink={onOpenLink}
                  provider={group.provider}
                />
              )}
            </div>
          );
        })}
        <span className="flex-1" />
        {onAddProvider && (
          <button
            className="flex min-h-8 items-center gap-2.5 rounded-xl px-2 text-left text-sm text-muted-foreground hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]"
            onClick={onAddProvider}
            type="button"
          >
            <PlusIcon className="size-4 shrink-0" />
            Add a provider
          </button>
        )}
      </nav>
    </div>
  );
}

/** Beside a connection whose models can't be used until something is done about it. */
function TroubleMark() {
  return (
    <WarningCircleIcon
      aria-label="Needs attention"
      className="size-4 shrink-0 text-yellow-700 dark:text-yellow-300"
    />
  );
}

/**
 * What the panel's list takes so it lights no row before it is used: the
 * list always lights an item, the first if nothing else, so a panel that had
 * not been touched opened with one row looking pointed at. The light is not
 * drawn until a key is pressed or the pointer reaches a row, which the list
 * lights as it passes; a pointer crossing the provider rail would otherwise
 * light the first row while another is chosen.
 */
export function usePanelEngaged() {
  const [engaged, setEngaged] = useState(false);
  return {
    className:
      "flex min-h-0 flex-1 flex-col [&:not([data-engaged])_[data-levels]:not([data-chosen])]:hidden [&:not([data-engaged])_[data-selected=true]:not([data-chosen]):not([data-solid])]:bg-transparent",
    "data-engaged": engaged || undefined,
    onKeyDownCapture: () => {
      setEngaged(true);
    },
    onPointerMoveCapture: (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('[data-slot="command-item"]')
      ) {
        setEngaged(true);
      }
    },
  };
}

/** The search over the panel's rail and list, with `lead` before it (the composer's tabs). */
export function PickerSearch({
  lead,
  onValueChange,
  placeholder,
  ref,
  value,
}: {
  lead?: React.ReactNode;
  onValueChange: (value: string) => void;
  placeholder: string;
  ref?: RefObject<HTMLDivElement | null>;
  value: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b p-2" ref={ref}>
      {lead}
      <CommandInput
        autoFocus
        className="h-8 py-0"
        containerClassName="h-8 min-w-0 flex-1 rounded-xl bg-black/[0.04] px-2.5 dark:bg-white/[0.06]"
        onValueChange={onValueChange}
        placeholder={placeholder}
        value={value}
      />
    </div>
  );
}

/** A reading older than this says when it was read: another computer's can be, while that one sleeps. */
const USAGE_SAYS_WHEN_READ_AFTER_MS = 60 * 60_000;

/** The plan each account type signs in to. */
const PLAN_OF: Partial<Record<AIProviderType, PlanProvider>> = {
  [CHATGPT_ACCOUNT_PROVIDER_CONFIG.type]: "chatgpt",
  [CLAUDE_ACCOUNT_PROVIDER_CONFIG.type]: "claude",
  [GROK_ACCOUNT_PROVIDER_CONFIG.type]: "grok",
};

/** The connection the chosen model is on, by id. */
function connectionOf(
  selectedModel: AIGatewayModel.Type | undefined,
  modelURI: AIGatewayModelURI.Type | undefined,
) {
  return (
    selectedModel?.params.providerConfigId ??
    (modelURI ? readModelURI(modelURI)?.providerConfigId : undefined)
  );
}

type ChosenAccount = { id: string; label: string; provider: AIProviderType };

/**
 * The account the chosen model's connection is, where the rail has several of
 * its plan: the only one there goes unsaid, whatever the connection is called.
 * The model list names it, so it shows with the model; one turned off is in no
 * list, and is named once its provider's status is read.
 */
function useChosenAccount(
  rail: RailEntry[],
  connectionId: string | undefined,
): ChosenAccount | undefined {
  const entry = rail.find(({ id }) => id === connectionId);
  const details = useAccountDetails(
    entry?.missing ? entry.provider : undefined,
  );
  const isOneOfSeveral =
    details.size > 1 ||
    rail.filter(({ provider }) => provider === entry?.provider).length > 1;
  if (!entry || !isOneOfSeveral) {
    return undefined;
  }
  const label = accountNameOf(entry) ?? details.get(entry.id)?.label;
  return label ? { id: entry.id, label, provider: entry.provider } : undefined;
}

/** An account's label, with its address after it where the label is a name. */
function AccountAndAddress({
  account: { id, label, provider },
}: {
  account: ChosenAccount;
}) {
  const email = useAccountDetails(provider).get(id)?.email;
  return email && !label.includes(email) ? `${label} · ${email}` : label;
}

/** Each account of `provider` by id: its label and address, and its plan where the provider names one. */
function useAccountDetails(provider: AIProviderType | undefined) {
  const isChatGPT = provider === CHATGPT_ACCOUNT_PROVIDER_CONFIG.type;
  const isClaude = provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type;
  const isGrok = provider === GROK_ACCOUNT_PROVIDER_CONFIG.type;
  const { data: chatgpt } = useQuery(
    rpcClient.workspace.chatgptAccount.live.status.experimental_liveOptions({
      input: isChatGPT ? undefined : skipToken,
    }),
  );
  const { data: claude } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions({
      input: isClaude ? undefined : skipToken,
    }),
  );
  const { data: grok } = useQuery(
    rpcClient.workspace.grokAccount.live.status.experimental_liveOptions({
      input: isGrok ? undefined : skipToken,
    }),
  );
  // A skipped read still has what another component loaded, since `skipToken`
  // leaves no trace in the cache key, so each is taken only for its provider.
  return new Map<string, { email?: string; label: string; plan?: string }>([
    ...((isChatGPT && chatgpt?.accounts) || []).map(
      ({ email, id, label }) => [id, { email, label }] as const,
    ),
    ...((isClaude && claude?.accounts) || []).map(
      (account) =>
        [
          account.id,
          {
            label: account.label,
            // Claude Code writes some of its plans in lowercase.
            ...(account.kind === "signed-in" && {
              email: account.email,
              ...(account.plan && { plan: capitalize(account.plan) }),
            }),
          },
        ] as const,
    ),
    ...((isGrok && grok?.accounts) || []).map(
      ({ email, id, label, plan }) =>
        [id, { email, label, ...(plan && { plan }) }] as const,
    ),
  ]);
}

/**
 * Which of a plan's accounts the list shows, when the plan has several: their
 * one rail entry opens on one of them, and this changes it. Adding another
 * signs in right here, and the line under the menu says so while it waits.
 */
export function AccountMenu({
  accounts,
  canManage = true,
  onChoose,
  openId,
  provider,
  usageThere,
}: {
  accounts: RailEntry[];
  /** Whether the accounts are this computer's, with a place in its Settings. */
  canManage?: boolean;
  onChoose: (id: string) => void;
  openId: string | undefined;
  /** The plan's account type, which names its row in Settings. */
  provider: AIProviderType;
  /** Another computer's readings of its accounts' usage, by connection id. */
  usageThere?: ReadonlyMap<string, AccountUsage>;
}) {
  const connect = usePlanConnect();
  const details = useAccountDetails(canManage ? provider : undefined);
  const plan = PLAN_OF[provider];
  const isSigningIn = plan !== undefined && connect.phase(plan) !== "idle";
  const reportsUsage =
    canManage && provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type;
  const opened = accounts.find((account) => account.id === openId);
  const openedLabel =
    (opened && details.get(opened.id)?.label) ?? opened?.name ?? "";
  const isAnotherTroubled = accounts.some(
    (account) => account !== opened && problemOf(account),
  );
  return (
    <>
      {/* The label starts where the list's headings do. */}
      <div className="flex shrink-0 items-center px-3 pt-2">
        {/* The list's keys stay with the list: the menu's events end here. */}
        <span
          className="contents"
          onClick={stopEvent}
          onKeyDown={stopEvent}
          onPointerDown={stopEvent}
          onPointerMove={stopEvent}
          role="presentation"
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                aria-label={`Account: ${openedLabel}${isAnotherTroubled ? ", another account needs attention" : ""}`}
                className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-foreground/80 hover:bg-black/[0.04] data-[state=open]:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                type="button"
              >
                <span className="truncate">{openedLabel}</span>
                {isAnotherTroubled && <TroubleMark />}
                <CaretUpDownIcon className="size-3 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            {/* Fits a limit that resets on a Wednesday, so usage arriving never widens it. */}
            <DropdownMenuContent align="start" className="w-84">
              {accounts.map((account) => (
                <AccountItem
                  account={account}
                  checked={account.id === openId}
                  details={details.get(account.id)}
                  key={account.id}
                  onChoose={onChoose}
                  reportsUsage={reportsUsage}
                  usageThere={usageThere?.get(account.id)}
                />
              ))}
              {canManage && plan && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={isSigningIn}
                    onSelect={() => {
                      connect.start(plan, {
                        another: true,
                        asksDefaultModel: false,
                        where: "external",
                      });
                    }}
                  >
                    <PlusIcon />
                    Add Another Account…
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      {canManage && plan && isSigningIn && (
        <SigningIn
          onCancel={() => {
            connect.cancel(plan);
          }}
          phase={connect.phase(plan)}
          plan={plan}
          where={connect.waitingIn(plan) ?? "external"}
        />
      )}
    </>
  );
}

/**
 * An account in the menu, with its plan and usage under its label. A line
 * waiting on usage has its height from the start.
 */
function AccountItem({
  account,
  checked,
  details,
  onChoose,
  reportsUsage,
  usageThere,
}: {
  account: RailEntry;
  checked: boolean;
  details: { label: string; plan?: string } | undefined;
  onChoose: (id: string) => void;
  /** Whether this computer reads the account's usage. */
  reportsUsage: boolean;
  usageThere: AccountUsage | undefined;
}) {
  const { data: usageHere } = useQuery({
    ...claudeUsageOptions(account.id),
    enabled: reportsUsage && !account.missing,
  });
  const line = account.missing
    ? ""
    : accountLine({
        now: new Date(),
        plan: details?.plan,
        usage: usageThere ?? readingOf(usageHere),
      });
  return (
    <DropdownMenuCheckboxItem
      checked={checked}
      onSelect={() => {
        onChoose(account.id);
      }}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{details?.label ?? account.name}</span>
        {(line || (reportsUsage && !account.missing)) && (
          <span className="h-4 truncate text-xs/4 text-muted-foreground">
            {line}
          </span>
        )}
      </span>
      {account.missing?.action?.kind === "sign-in" ? (
        <span className="shrink-0 text-xs text-yellow-700 dark:text-yellow-300">
          Signed out
        </span>
      ) : (
        problemOf(account) && <TroubleMark />
      )}
    </DropdownMenuCheckboxItem>
  );
}

/** Where a sign-in to one of the plan's accounts stands, over the list, with the way to give it up. */
function SigningIn({
  onCancel,
  phase,
  plan,
  where,
}: {
  onCancel: () => void;
  phase: ConnectPhase;
  plan: PlanProvider;
  where: SignInDestinationOrLink;
}) {
  const grokCode = usePendingGrokCode();
  return (
    <div
      className="mx-3 flex shrink-0 items-center justify-between gap-2 pt-1 pl-2.5 text-xs text-muted-foreground"
      role="status"
    >
      {phase === "checking" ? (
        <WaitingLine>
          Checking your {CONNECT_NAMES[plan]} subscription
        </WaitingLine>
      ) : plan === "grok" && where !== "app" && grokCode ? (
        <WaitingLine>
          Enter{" "}
          <span className="font-mono font-medium text-foreground select-all">
            {grokCode.userCode}
          </span>{" "}
          on the page that opened in your browser.
        </WaitingLine>
      ) : (
        <SignInWaitingLine where={where} />
      )}
      <Button
        onClick={onCancel}
        // The list takes Enter for its lit row.
        onKeyDown={stopEvent}
        size="xs"
        variant="ghost"
      >
        Cancel
      </Button>
    </div>
  );
}

/** The gear beside a connection or a plan's accounts, to their place in Settings. */
function ManageButton({
  className,
  configId,
  name,
  onOpenLink,
  provider,
}: {
  className?: string;
  configId: string | undefined;
  /** What it manages, for its tooltip and its label. */
  name: string;
  /** Closes the picker, whose panel would sit over Settings. */
  onOpenLink: () => void;
  provider: AIProviderType;
}) {
  const openSettings = useOpenSettings();
  const label =
    provider === OUR_MODELS.providerType
      ? "Account settings"
      : `Manage ${name}`;
  return (
    <IconButton
      aria-label={label}
      className={cn("size-6 p-0 text-muted-foreground", className)}
      icon={GearSixIcon}
      onClick={() => {
        onOpenLink();
        openSettings(providerSettingsRequest({ configId, provider }));
      }}
      // The list takes Enter for its lit row.
      onKeyDown={stopEvent}
      tooltip={label}
    />
  );
}

function stopEvent(event: SyntheticEvent) {
  event.stopPropagation();
}

/** A Claude account of this computer's usage, under its models. Shows nothing when it can't be read. */
function ClaudeUsage({ accountId }: { accountId: string }) {
  const usage = useQuery(claudeUsageOptions(accountId));
  return (
    <UsageBand isPending={usage.isPending} reading={readingOf(usage.data)} />
  );
}

/**
 * A Claude account's session and weekly limits under its models, side by
 * side, each with how much is used and when it resets. An account reports
 * only the limits its plan has, so the first read keeps the band's height
 * with nothing drawn. A window that has started over since the reading is
 * left out: what is used of it now is not known.
 */
function UsageBand({
  isPending = false,
  reading,
}: {
  isPending?: boolean;
  reading: AccountUsage | undefined;
}) {
  const now = new Date();
  const limits = CLAUDE_LIMITS.flatMap(({ label, name }) => {
    const window = reading?.windows.find(
      (entry) =>
        entry.label === label &&
        (entry.resetsAt === undefined || new Date(entry.resetsAt) > now),
    );
    return isPending || window ? [{ name, window }] : [];
  });
  if (limits.length === 0) {
    return null;
  }
  const readAt = reading && new Date(reading.readAt);
  const isOld =
    readAt && now.getTime() - readAt.getTime() > USAGE_SAYS_WHEN_READ_AFTER_MS;
  return (
    <div
      className={cn(
        LIST_FOOT,
        "flex flex-wrap gap-x-5",
        isPending && "invisible",
      )}
    >
      {limits.map(({ name, window }) => {
        const used = window && Math.min(100, Math.round(window.used));
        return (
          <div className="flex min-w-0 flex-1 flex-col gap-1" key={name}>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{name}</span>
              {used !== undefined && (
                <span
                  className={cn(
                    "font-medium",
                    used >= 100
                      ? "text-destructive"
                      : used >= RUNNING_LOW_PERCENT &&
                          "text-warning-700 dark:text-warning-300",
                  )}
                >
                  {used}% used
                </span>
              )}
            </div>
            <div
              aria-label={`${name} usage`}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={used}
              className="h-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"
              role="meter"
            >
              {used !== undefined && (
                <div
                  className={cn(
                    "h-full rounded-full bg-foreground/50",
                    used >= 100
                      ? "bg-destructive"
                      : used >= RUNNING_LOW_PERCENT && "bg-warning-500",
                  )}
                  style={{ width: `${String(used)}%` }}
                />
              )}
            </div>
            <span className="h-4 text-[11px] leading-4 text-muted-foreground">
              {window?.resetsAt &&
                `Resets ${describeWhen(new Date(window.resetsAt), now)}`}
            </span>
          </div>
        );
      })}
      {isOld && (
        <span className="w-full text-[11px] leading-4 text-muted-foreground">
          Updated{" "}
          {readAt.toDateString() === now.toDateString()
            ? timeOfDay(readAt)
            : dayOfYear(readAt, now)}
        </span>
      )}
    </div>
  );
}

/** What stands under a connection's list: a rule across the panel, as under the search, and words in line with the rows' icons. */
const LIST_FOOT = "shrink-0 border-t px-4.5 py-2.5";

const DOLLARS = new Intl.NumberFormat("en-US", {
  currency: "USD",
  style: "currency",
});

/**
 * The way to what an API key has left, on its provider's own page. Only
 * OpenRouter tells the app the amount, so its list says it too.
 */
function KeyBalance({
  billingURL,
  connectionId,
  onOpenLink,
  provider,
}: {
  billingURL: string;
  connectionId: RailEntry["id"];
  onOpenLink: () => void;
  provider: RailEntry["provider"];
}) {
  const openPage = useOpenPageBeside();
  const { data: balance } = useQuery({
    ...rpcClient.workspace.providerConfig.credits.queryOptions({
      input: { id: AIProviderConfigIdSchema.parse(connectionId) },
    }),
    enabled: provider === "openrouter",
  });
  return (
    <div className={cn(LIST_FOOT, "flex items-center justify-end gap-3 pr-3")}>
      {balance && (
        <span className="min-w-0 flex-1 truncate text-[13px]/4.5 font-medium tabular-nums">
          {DOLLARS.format(balance.credits.remaining)} remaining
        </span>
      )}
      <Button
        onClick={() => {
          onOpenLink();
          openPage(billingURL);
        }}
        size="compact"
        variant="outline"
      >
        View balance
      </Button>
    </div>
  );
}

/** ChatGPT reports no usage to other apps, so its list ends on ChatGPT’s own page for it. */
function ChatGPTUsage({ onOpenLink }: { onOpenLink: () => void }) {
  const openUsage = useOpenUsagePage("chatgpt");
  return (
    <div className={cn(LIST_FOOT, "flex items-center justify-end pr-3")}>
      <Button
        onClick={() => {
          onOpenLink();
          openUsage();
        }}
        size="compact"
        variant="outline"
      >
        View your ChatGPT usage
      </Button>
    </div>
  );
}

/** What Instrument's servers do with a chat, under Instrument's own models. */
function OurModelsPrivacy({ onOpenLink }: { onOpenLink: () => void }) {
  return (
    <div className={LIST_FOOT}>
      <p className="flex items-start gap-1.5 text-xs/4.5 text-muted-foreground">
        <ShieldCheckIcon className="mt-0.5 size-3.25 shrink-0" />
        <span className="min-w-0 flex-1 text-pretty">
          {`Chats aren’t stored on ${APP_NAME} servers or used to train AI. `}
          <ExternalLink
            className="font-medium text-foreground/70 underline underline-offset-2"
            href={`${APP_URL}/privacy`}
            onClick={onOpenLink}
          >
            Privacy
          </ExternalLink>
        </span>
      </p>
    </div>
  );
}

function VirtualRows({
  detailsCard,
  offer,
  onAction,
  onOpenLink,
  onPick,
  onShowAll,
  rowLevels,
  rows,
  scrollRef,
  selectedModel,
}: {
  detailsCard: DetailsCard;
  offer?: ModelAction;
  onAction: (action: ModelAction) => void;
  onOpenLink: () => void;
  onPick: (model: AIGatewayModel.Type) => void;
  onShowAll: (showAll: boolean) => void;
  rowLevels?: RowLevels;
  rows: PickerRow[];
  /** The list's scroll, which also holds the notice above the rows. */
  scrollRef: RefObject<HTMLDivElement | null>;
  selectedModel?: AIGatewayModel.Type;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  // Where the rows start within the scroll, read after every render: what
  // moves them is the notice above them coming and going, and
  // each of those is already a render of this component. The equality guard
  // keeps a position that has not moved from writing anything.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs after every render on purpose; the equality guard stops a write
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list) {
      setScrollMargin((current) =>
        current === list.offsetTop ? current : list.offsetTop,
      );
    }
  });

  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    estimateSize: (index) => {
      const row = rows[index];
      return row?.type === "header"
        ? 28
        : row?.type === "model" && row.sub
          ? 48
          : 36;
    },
    getScrollElement: () => scrollRef.current,
    // `offsetHeight`, not `getBoundingClientRect()`: the picker scales as it
    // opens, which a rect has in it and the row offsets and spacer height this
    // feeds do not.
    measureElement: (element) => element.offsetHeight,
    // Same unit, for the scrollport this reads its visible range from.
    observeElementRect: (instance, callback) => {
      const element = instance.scrollElement;
      if (!element) {
        return;
      }
      const measure = () => {
        callback({ height: element.offsetHeight, width: element.offsetWidth });
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => {
        observer.disconnect();
      };
    },
    overscan: 8,
    scrollMargin,
  });

  // Opens with the chosen model in view, wherever it falls in a long list:
  // the picker's first answer is what is chosen, and the highlight that
  // starts on it is no use below the fold. Once per opening, so it never
  // fights a scroll the user started.
  const chosenIndex = rows.findIndex(
    (row) =>
      (row.type === "auto" || row.type === "model") &&
      row.model.uri === selectedModel?.uri,
  );
  const scrolledToChosen = useRef(false);
  // Every render until it lands: the panel measures itself after its first
  // paint, and a scroll asked of a box with no height yet goes nowhere.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (
      scrolledToChosen.current ||
      chosenIndex <= 0 ||
      !scroll ||
      scroll.clientHeight === 0
    ) {
      return;
    }
    scrolledToChosen.current = true;
    virtualizer.scrollToIndex(chosenIndex, { align: "center" });
  });

  const detailsIndex = rows.findIndex(
    (row) => row.type === "model" && row.model.uri === detailsCard.shown?.uri,
  );
  const detailsRow = rows[detailsIndex];
  const detailsItem = virtualizer
    .getVirtualItems()
    .find((item) => item.index === detailsIndex);

  return (
    <div
      className="relative w-full"
      data-slot="model-list"
      ref={listRef}
      style={{ height: `${String(virtualizer.getTotalSize())}px` }}
    >
      {virtualizer.getVirtualItems().map((item) => {
        const row = rows[item.index];
        if (!row) {
          return null;
        }
        return (
          <div
            className="absolute top-0 right-0 left-0"
            data-index={item.index}
            key={item.key}
            ref={virtualizer.measureElement}
            style={{
              transform: `translateY(${String(item.start - scrollMargin)}px)`,
            }}
          >
            {row.type === "header" ? (
              <div className="flex min-w-0 items-baseline gap-1.5 px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">
                <span className="shrink-0">{row.label}</span>
                {row.account && (
                  <span className="min-w-0 truncate font-normal opacity-80">
                    {row.account}
                  </span>
                )}
              </div>
            ) : row.type === "auto" ? (
              <AutoRow
                chosen={selectedModel?.uri === row.model.uri}
                model={row.model}
                onPick={onPick}
              />
            ) : row.type === "show-all" || row.type === "show-fewer" ? (
              <CommandItem
                className="flex min-h-9 items-center gap-2.5 rounded-xl px-2.5 text-sm text-muted-foreground"
                // A click leaves the caret in the search.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onSelect={() => {
                  onShowAll(row.type === "show-all");
                }}
                value={row.type}
              >
                {row.type === "show-all" ? (
                  <CaretDownIcon className="size-4 shrink-0" />
                ) : (
                  <CaretUpIcon className="size-4 shrink-0" />
                )}
                {row.type === "show-all" ? "Show all models" : "Show fewer"}
              </CommandItem>
            ) : (
              <ModelRow
                chosen={selectedModel?.uri === row.model.uri}
                detailsCard={detailsCard}
                offer={selectedModel?.uri === row.model.uri ? offer : undefined}
                onAction={onAction}
                onPick={onPick}
                row={row}
                rowLevels={rowLevels}
              />
            )}
          </div>
        );
      })}
      {detailsRow?.type === "model" && detailsItem && (
        <HoverCard
          onOpenChange={(open) => {
            if (!open) {
              detailsCard.dismiss();
            }
          }}
          open
        >
          {/* Stands over the card's row, so the card moves without remounting. */}
          <HoverCardTrigger asChild>
            <span
              aria-hidden
              className="pointer-events-none absolute top-0 right-0 left-0"
              style={{
                height: `${String(detailsItem.size)}px`,
                transform: `translateY(${String(detailsItem.start - scrollMargin)}px)`,
              }}
            />
          </HoverCardTrigger>
          {/* Off the picker's right edge, level with the row. */}
          <HoverCardContent
            align="start"
            alignOffset={-12}
            className="w-68 rounded-2xl p-3"
            data-glides={detailsCard.shown?.glides || undefined}
            // The list's timers decide when it goes; prevented, Radix's own
            // don't run beside them.
            onPointerEnter={(event) => {
              event.preventDefault();
              detailsCard.enterCard();
            }}
            onPointerLeave={(event) => {
              event.preventDefault();
              const selection = document.getSelection();
              const selecting =
                event.buttons !== 0 ||
                (selection?.isCollapsed === false &&
                  event.currentTarget.contains(selection.anchorNode));
              if (!selecting) {
                detailsCard.leaveCard();
              }
            }}
            side="right"
            sideOffset={20}
            // The row it stands beside changes while it is up.
            updatePositionStrategy="always"
          >
            <ModelDetailsCard
              key={detailsRow.model.uri}
              model={detailsRow.model}
              onOpenLink={onOpenLink}
            />
          </HoverCardContent>
        </HoverCard>
      )}
    </div>
  );
}

/**
 * Auto, the way Instrument is meant to be used: a row like every model's,
 * first in its connection's list, set apart only by the recommendation in
 * the brand color after its name.
 */
function AutoRow({
  chosen,
  model,
  onPick,
}: {
  chosen: boolean;
  model: AIGatewayModel.Type;
  onPick: (model: AIGatewayModel.Type) => void;
}) {
  const { note } = model;
  return (
    <CommandItem
      data-chosen={chosen || undefined}
      className={cn(
        "flex min-h-9 items-center gap-2.5 rounded-xl px-2.5",
        chosen && CHOSEN,
      )}
      onSelect={() => {
        onPick(model);
      }}
      value={model.uri}
    >
      <AIProviderIcon
        className="size-4 shrink-0"
        colored
        type={OUR_MODELS.providerType}
      />
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={cn("shrink-0 text-sm", chosen && "font-medium")}>
          Auto
        </span>
        {model.tags.includes("recommended") && (
          <span className="shrink-0 text-xs font-medium text-brand-700 dark:text-brand-300">
            Recommended
          </span>
        )}
        {note && (
          <span
            className={cn(
              "truncate text-xs",
              chosen ? "opacity-80" : "text-muted-foreground",
            )}
          >
            {note}
          </span>
        )}
      </span>
      {chosen && (
        <>
          <CheckIcon aria-hidden className="size-4 shrink-0 text-foreground" />
          <span className="sr-only">(chosen)</span>
        </>
      )}
    </CommandItem>
  );
}

/**
 * The line beside Auto: the lineup's own note for it, or what includes it
 * for this account, which is nothing while the account has no plan or trial.
 */
function useAutoNote(model: AIGatewayModel.Type) {
  const { data: status, isSignedIn } = useBillingStatus();
  return model.note ?? (isSignedIn ? autoIncludedLine(status) : undefined);
}

/**
 * Auto when it is all a connection offers, as Instrument does at launch: a
 * single row alone in the pane read as a list with nothing in it, so the
 * one option is drawn as the answer, centered, with the one thing to do
 * about it. Still an item of the list, so the keyboard reaches it.
 */
function AutoOnly({
  chosen,
  model,
  onPick,
}: {
  chosen: boolean;
  model: AIGatewayModel.Type;
  onPick: (model: AIGatewayModel.Type) => void;
}) {
  const note = useAutoNote(model);
  return (
    <div className="flex flex-col items-center gap-3 px-6 pt-16 pb-10 text-center">
      <AIProviderIcon
        className="size-9"
        colored
        type={OUR_MODELS.providerType}
      />
      <div className="flex flex-col items-center gap-1">
        <span className="flex items-center gap-2 text-base font-medium">
          Auto
          {model.tags.includes("recommended") && (
            <span className="text-xs font-medium text-brand-700 dark:text-brand-300">
              Recommended
            </span>
          )}
        </span>
        {note && <span className="text-sm text-muted-foreground">{note}</span>}
      </div>
      <CommandItem
        data-solid
        data-chosen={chosen || undefined}
        aria-label={chosen ? "Auto (chosen)" : "Use Auto"}
        className={cn(
          "mt-1 flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium",
          chosen
            ? "text-foreground"
            : "bg-brand-600 text-white data-[selected=true]:bg-brand-700 data-[selected=true]:text-white dark:bg-brand-500 dark:data-[selected=true]:bg-brand-600",
        )}
        onSelect={() => {
          onPick(model);
        }}
        value={model.uri}
      >
        {chosen ? (
          <>
            <CheckIcon aria-hidden className="size-4" />
            In use
          </>
        ) : (
          "Use Auto"
        )}
      </CommandItem>
    </div>
  );
}

/** How long the pointer or the keys rest on a row before its details card opens. */
const DETAILS_OPEN_DELAY_MS = 300;
/** How long after the card closes the next row's opens at once. */
const DETAILS_WARM_MS = 500;
/** How long the card stays after the pointer leaves, to cross the gap to it. */
const DETAILS_LINGER_MS = 100;

/** The keys that move the list's highlight, after which its row shows its card. */
function movesHighlight(event: KeyboardEvent) {
  const letter = event.ctrlKey ? event.key : undefined;
  return (
    ["ArrowDown", "ArrowUp", "End", "Home"].includes(event.key) ||
    (letter !== undefined && ["j", "k", "n", "p"].includes(letter))
  );
}

type DetailsCard = ReturnType<typeof useDetailsCard>;

interface ShownDetails {
  /** What put the card on this row, and so what takes it down. */
  by: "keys" | "pointer";
  /** Whether it slides from the row it was on before. */
  glides: boolean;
  uri: string;
}

/**
 * The list's one details card, and the row it is on: the one the pointer rests
 * on, or the one the arrow keys stopped on, whichever came last. The first
 * waits, and while it is up or just closed the next row's shows at once.
 */
function useDetailsCard() {
  const [shown, setShown] = useState<ShownDetails>();
  const shownRef = useRef<ShownDetails>(undefined);
  const pending = useRef<Pick<ShownDetails, "by" | "uri">>(undefined);
  const openTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hiddenAt = useRef(-Infinity);
  // The row under the pointer, and whether its card was dismissed there.
  const over = useRef<{ dismissed: boolean; uri: string }>(undefined);

  const clearTimers = () => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
    pending.current = undefined;
  };
  const put = (next: ShownDetails | undefined) => {
    shownRef.current = next;
    setShown(next);
  };
  const show = (uri: string, by: ShownDetails["by"]) => {
    clearTimers();
    put({ by, glides: shownRef.current !== undefined, uri });
  };
  const hide = () => {
    clearTimers();
    if (shownRef.current) {
      hiddenAt.current = performance.now();
      put(undefined);
    }
  };
  const reach = (uri: string, by: ShownDetails["by"]) => {
    const now = shownRef.current;
    if (now?.uri === uri) {
      clearTimeout(closeTimer.current);
      if (now.by !== by) {
        put({ ...now, by });
      }
    } else if (now || performance.now() - hiddenAt.current < DETAILS_WARM_MS) {
      show(uri, by);
    } else if (pending.current?.uri !== uri || pending.current.by !== by) {
      clearTimers();
      pending.current = { by, uri };
      openTimer.current = setTimeout(() => {
        show(uri, by);
      }, DETAILS_OPEN_DELAY_MS);
    }
  };
  const leave = () => {
    if (pending.current?.by === "pointer") {
      clearTimers();
    }
    if (shownRef.current?.by === "pointer") {
      clearTimeout(closeTimer.current);
      closeTimer.current = setTimeout(hide, DETAILS_LINGER_MS);
    }
  };

  const [actions] = useState(() => ({
    /** Escape, or a press outside the card: it stays away until the pointer leaves the row. */
    dismiss: () => {
      if (over.current) {
        over.current.dismissed = true;
      }
      hide();
    },
    enterCard: () => {
      if (shownRef.current) {
        reach(shownRef.current.uri, "pointer");
      }
    },
    leaveCard: leave,
    leaveRow: () => {
      over.current = undefined;
      leave();
    },
    pointAt: (uri: string) => {
      if (over.current?.uri !== uri) {
        over.current = { dismissed: false, uri };
      }
      if (!over.current.dismissed) {
        reach(uri, "pointer");
      }
    },
    /** The row at `uri` left the list, which sends no pointer leave. */
    rowGone: (uri: string) => {
      if (over.current?.uri === uri) {
        over.current = undefined;
      }
      if (shownRef.current?.uri === uri || pending.current?.uri === uri) {
        hide();
      }
    },
    /** The row the keys stopped on, or none once the pointer or another key takes over. */
    showForKeys: (uri: string | undefined) => {
      if (uri !== undefined) {
        reach(uri, "keys");
      } else if (
        shownRef.current?.by === "keys" ||
        pending.current?.by === "keys"
      ) {
        hide();
      }
    },
  }));
  useEffect(() => clearTimers, []);

  return { ...actions, shown };
}

function ModelRow({
  chosen,
  detailsCard,
  offer,
  onAction,
  onPick,
  row,
  rowLevels,
}: {
  chosen: boolean;
  detailsCard: DetailsCard;
  /** On the chosen row, the newer release to switch to, beside what replaced it. */
  offer?: ModelAction;
  onAction: (action: ModelAction) => void;
  onPick: (model: AIGatewayModel.Type) => void;
  row: Extract<PickerRow, { type: "model" }>;
  rowLevels?: RowLevels;
}) {
  const { model } = row;
  // Other models show their recommendations as a group of their own; our
  // lineup is listed whole in the order the gateway gives, so a model it
  // recommends says so on its row, as Auto does.
  const recommended =
    isOurOwnModel(model) && model.tags.includes("recommended");
  const { rowGone } = detailsCard;
  useEffect(
    () => () => {
      rowGone(model.uri);
    },
    [model.uri, rowGone],
  );
  return (
    <CommandItem
      data-chosen={chosen || undefined}
      className={cn(
        "group/row flex items-center gap-2.5 rounded-xl px-2.5",
        row.sub ? "py-1.5" : "min-h-9",
        chosen && CHOSEN,
      )}
      disabled={Boolean(model.restricted)}
      onSelect={() => {
        onPick(model);
      }}
      onPointerLeave={detailsCard.leaveRow}
      onPointerMove={(event) => {
        // The row's effort menu is a portal, whose moves reach here too.
        if (
          event.pointerType !== "touch" &&
          event.target instanceof Node &&
          event.currentTarget.contains(event.target)
        ) {
          detailsCard.pointAt(model.uri);
        }
      }}
      value={model.uri}
    >
      <ModelMakerIcon author={model.maker ?? model.author} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className={cn("truncate text-sm", chosen && "font-medium")}>
            <FuzzyHighlight
              ranges={row.nameRanges ?? null}
              text={model.name.trim()}
            />
          </span>
          {recommended && (
            <span className="shrink-0 text-xs font-medium text-brand-700 dark:text-brand-300">
              Recommended
            </span>
          )}
          {model.note && (
            <span
              className={cn(
                "truncate text-xs",
                chosen ? "opacity-80" : "text-muted-foreground",
              )}
            >
              {model.note}
            </span>
          )}
        </span>
        {row.sub && (
          <span className="flex min-w-0 items-center gap-2 text-xs">
            <span
              className={cn(
                "truncate",
                chosen ? "opacity-80" : "text-muted-foreground",
              )}
            >
              {row.sub}
            </span>
            {offer && (
              <button
                className="shrink-0 font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-300"
                onClick={(event) => {
                  // The row picks the model it names; this picks its successor.
                  event.stopPropagation();
                  onAction(offer);
                }}
                onPointerDown={(event) => {
                  event.stopPropagation();
                }}
                type="button"
              >
                {offer.label}
              </button>
            )}
          </span>
        )}
      </span>
      {rowLevels && model.choices && (
        <>
          <ModelChoiceMenu
            choice={chosen ? rowLevels.choice : undefined}
            model={model}
            onChange={(next) => {
              rowLevels.onChoose(model, next);
            }}
            onClosed={rowLevels.onClosed}
            onLevelChosen={rowLevels.onLevelChosen}
            onOpenChange={(open) => {
              rowLevels.setOpenFor(open ? model.uri : undefined);
            }}
            open={rowLevels.openFor === model.uri}
            side="bottom"
            tooltip={
              <span className="flex items-center gap-2">
                Change effort and speed
                <ShortcutKeys accelerator="Right" aria-hidden />
              </span>
            }
          >
            <button
              aria-label={`Change effort and speed for ${model.name.trim()}`}
              className={cn(
                "size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-black/5 hover:text-foreground data-[state=open]:grid data-[state=open]:text-foreground dark:hover:bg-white/10",
                chosen ? "grid" : "hidden group-data-[selected=true]/row:grid",
              )}
              data-chosen={chosen || undefined}
              data-levels
              type="button"
            >
              <SlidersHorizontalIcon className="size-4" />
            </button>
          </ModelChoiceMenu>
        </>
      )}
      {chosen && (
        <>
          <CheckIcon aria-hidden className="size-4 shrink-0 text-foreground" />
          <span className="sr-only">(chosen)</span>
        </>
      )}
    </CommandItem>
  );
}

/** What the composer's notice says and offers, in place of the models its connection would list. */
function MissingConnection({
  account,
  notice,
  onAction,
}: {
  /** The account the notice is about, where nothing above says which. */
  account: string | undefined;
  notice: ModelNotice;
  onAction: (action: ModelAction) => void;
}) {
  return (
    <EmptyMessage detail={account} text={notice.text}>
      {notice.action && (
        <Button
          onClick={() => {
            if (notice.action) {
              onAction(notice.action);
            }
          }}
          size="sm"
          variant="brand"
        >
          {notice.action.label}
        </Button>
      )}
    </EmptyMessage>
  );
}

const RETRY = {
  kind: "retry",
  label: "Try again",
} as const satisfies ModelAction;

/** What stands between a connection and its models, and the way past it. */
function problemOf(entry: RailEntry): ModelNotice | undefined {
  return (
    entry.missing ?? (entry.failed && listFailureNotice(entry.failed, entry))
  );
}

/** A connection's failed list: what went wrong, trying again, and where to fix it. */
export function FailedConnection({
  entry,
  failure,
  onOpenLink,
  onRetry,
}: {
  entry: RailEntry;
  failure: NonNullable<RailEntry["failed"]>;
  /** Closes the picker, whose panel would sit over what opens. */
  onOpenLink: () => void;
  onRetry: () => void;
}) {
  const openSettings = useOpenSettings();
  const manageConnection = useManageConnection();
  const { action, detail, text } = listFailureNotice(failure, entry);
  const replacesKey = action?.kind === "replace-key";
  const retry = (
    <Button
      disabled={entry.isLoading}
      onClick={onRetry}
      size="sm"
      variant={replacesKey ? "outline" : "brand"}
    >
      <ActionLabel action={{ ...RETRY, isBusy: entry.isLoading }} />
    </Button>
  );
  return (
    <EmptyMessage detail={detail} text={text}>
      <div className="flex gap-2">
        {replacesKey && retry}
        <Button
          onClick={() => {
            onOpenLink();
            if (entry.isOurs) {
              openSettings({ tab: "Account" });
            } else {
              manageConnection(entry.id, { replacesKey });
            }
          }}
          size="sm"
          variant={replacesKey ? "brand" : "outline"}
        >
          {replacesKey
            ? action.label
            : entry.isOurs
              ? "Check account"
              : "Manage"}
        </Button>
        {!replacesKey && retry}
      </div>
    </EmptyMessage>
  );
}

/** A connection with nothing in its list: still being asked, or without any models. */
export function NothingListed({
  entry,
  onRetry,
}: {
  entry: RailEntry;
  onRetry: () => void;
}) {
  if (entry.isLoading) {
    return (
      <Delayed>
        <EmptyMessage text="Loading models…" />
      </Delayed>
    );
  }
  return entry.isLocal ? (
    <EmptyMessage
      detail={`Download a model in ${entry.name}, then try again.`}
      text="No models yet"
    >
      <Button onClick={onRetry} size="sm" variant="outline">
        Try again
      </Button>
    </EmptyMessage>
  ) : (
    <EmptyMessage text={`${entry.name} has no models`} />
  );
}

/**
 * Under a search's results, the connections whose models it could not look
 * through, each with what is wrong and its fix.
 */
export function UnsearchedConnections({
  groups,
  onAction,
  onOpenLink,
}: {
  groups: RailGroup<RailEntry>[];
  onAction: (action: ModelAction) => void;
  onOpenLink: () => void;
}) {
  const manageConnection = useManageConnection();
  return groups.flatMap((group) =>
    group.members.map((entry) => {
      const problem = problemOf(entry);
      if (!problem) {
        return null;
      }
      const { action } = problem;
      return (
        <section aria-label={entry.name} key={entry.id}>
          <div className="flex min-w-0 items-baseline gap-1.5 px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">
            <span className="shrink-0">{group.name}</span>
            {group.members.length > 1 && (
              <span className="min-w-0 truncate font-normal opacity-80">
                {entry.name}
              </span>
            )}
          </div>
          <div className="flex min-h-9 items-center gap-2.5 px-2.5 text-sm">
            <WarningCircleIcon className="size-4 shrink-0 text-yellow-700 dark:text-yellow-300" />
            <span className="min-w-0 flex-1 text-muted-foreground">
              {problem.text}
            </span>
            {action && (
              <Button
                disabled={action.kind === "retry" && action.isBusy}
                onClick={() => {
                  if (action.kind === "replace-key") {
                    onOpenLink();
                    manageConnection(action.id, { replacesKey: true });
                  } else {
                    onAction(action);
                  }
                }}
                size="sm"
                variant="outline"
              >
                <ActionLabel action={action} />
              </Button>
            )}
          </div>
        </section>
      );
    }),
  );
}

/**
 * In place of Instrument's models while the account has no way to use them:
 * what stands in the way and the platform's next step, naming the models it
 * opens up. Nothing to pick, since every turn on one would be refused.
 */
export function PlanNeeded({
  models,
  step,
}: {
  models: string[];
  step: NextStep;
}) {
  const named = (type: "conjunction" | "disjunction") =>
    new Intl.ListFormat("en", { type }).format(models);
  // A title that already says what the button does ("Choose a plan to…")
  // leaves the line to name what a plan includes.
  const titleAsks =
    step.action !== undefined && step.title.startsWith(step.action.label);
  // copy: neil
  const line =
    step.line ??
    (models.length === 0
      ? undefined
      : step.action?.kind === "start-trial"
        ? `Use ${APP_NAME} ${named("disjunction")} during your trial period.`
        : step.action?.kind === "choose-plan"
          ? titleAsks
            ? `Every plan includes ${APP_NAME} ${named("conjunction")}.`
            : `Choose a plan to use ${APP_NAME} ${named("conjunction")} in ${APP_NAME}.`
          : undefined);
  return (
    <div
      className="flex flex-col items-center px-6 py-8 text-center"
      data-billing-picker="plan-needed"
    >
      <div aria-hidden className="mb-3">
        <AIProviderIcon
          className="size-7"
          colored
          type={OUR_MODELS.providerType}
        />
      </div>
      <p className="text-base leading-snug font-medium text-balance">
        {step.title}
      </p>
      {line && (
        <p className="mt-1 text-sm text-balance text-muted-foreground">
          {line}
        </p>
      )}
      {step.action && (
        <Button
          className="mt-4"
          onClick={() => {
            if (step.action) {
              actOnPlan(step.action);
            }
          }}
          size="sm"
        >
          {step.action.label}
        </Button>
      )}
    </div>
  );
}

function actOnPlan(action: NoticeAction) {
  switch (action.kind) {
    case "choose-plan":
    case "start-trial":
    case "upgrade": {
      openPlans(action.plan, { isTrial: action.kind === "start-trial" });
      break;
    }
    case "contact": {
      openReportDialog(contactReport(action));
      break;
    }
    case "update-card": {
      openAccount();
      break;
    }
    case "website": {
      if (action.page) {
        openWebsitePage(action.page, action.plan);
      }
      break;
    }
    case "continue":
    case "sign-in": {
      break;
    }
    default: {
      action.kind satisfies never;
    }
  }
}

/**
 * What the picker opens to while no provider is connected: the kinds of
 * account that bring models, and the one way to connect one, which opens the
 * sign-in dialog.
 */
function NoModelsYet({ onAddProvider }: { onAddProvider: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-8 py-8 text-center">
      <div aria-hidden className="flex items-center gap-1.5">
        <AIProviderIcon
          className="size-7"
          colored
          type={OUR_MODELS.providerType}
        />
        <AIProviderIcon className="size-7" colored type="chatgpt-account" />
        <AIProviderIcon className="size-7" colored type="claude-account" />
        <AIProviderIcon className="size-7" colored type="grok-account" />
      </div>
      <p className="text-base font-medium">No AI provider yet</p>
      <p className="text-sm text-muted-foreground">
        {/* copy: neil */}
        Sign in to {APP_NAME} for a free trial, or bring your own paid ChatGPT,
        Claude or Grok subscription.
      </p>
      <Button autoFocus onClick={onAddProvider} variant="brand">
        <PlusIcon className="size-4" />
        Add a provider
      </Button>
    </div>
  );
}

export function EmptyMessage({
  children,
  detail,
  text,
}: {
  children?: React.ReactNode;
  detail?: string;
  text: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <p className="text-sm text-muted-foreground">{text}</p>
      {detail && (
        <p className="line-clamp-3 max-w-80 text-xs text-muted-foreground select-text">
          {detail}
        </p>
      )}
      {children}
    </div>
  );
}

function AddProviderButton({ onClick }: { onClick: () => void }) {
  return (
    <Button onClick={onClick} size="sm" variant="outline">
      <PlusIcon className="mr-2 size-4" />
      Add a provider
    </Button>
  );
}
