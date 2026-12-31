import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { Button } from "@/client/components/ui/button";
import {
  CommandItem,
  CommandList,
  Command,
} from "@/client/components/ui/command";
import { Popover, PopoverTrigger } from "@/client/components/ui/popover";
import { selectTriggerStyles } from "@/client/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { boundedFuzzy } from "@/shared/bounded-fuzzy";
import { modelsHeldBack } from "@/client/lib/billing";
import { noResultsFor } from "@/client/lib/no-results";
import { type RailEntry } from "@/client/lib/model-picker-rail";
import {
  chosenModelOn,
  type RailGroup,
  railGroups,
} from "@/client/lib/model-picker-rows";
import { cn } from "@/client/lib/utils";
import { type RPCOutput } from "@/client/rpc/client";
import {
  type AIGatewayModelURI,
  modelNameFromURI,
  readModelURI,
} from "@instrument-org/ai-gateway/client";
import {
  type AIProviderType,
  OUR_IMAGE_MODELS,
  OUR_MODELS,
} from "@instrument-org/shared";
import { type MediaKind } from "@/client/lib/media-kind";
import { type MediaModel } from "@/client/lib/media-models";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useAtomValue } from "jotai";
import { fork } from "radashi";
import { useState } from "react";

import { AIProviderIcon } from "./ai-provider-icon";
import {
  AccountMenu,
  hasAccountMenu,
  CHOSEN,
  EmptyMessage,
  FailedConnection,
  PickerPanelFrame,
  PickerSearch,
  PlanNeeded,
  NothingListed,
  ProviderRail,
  UnsearchedConnections,
  usePanelEngaged,
} from "./model-picker";
import { ModelMakerIcon } from "./model-maker-icon";

type ImageList = RPCOutput["workspace"]["imageModels"]["list"];

/** What each kind's picker says. */
const WORDS: Record<
  MediaKind,
  { label: string; needsProvider: string; none: string; search: string }
> = {
  image: {
    label: "Image model",
    needsProvider: "Add a provider to use image generation.",
    none: "No image model yet",
    search: "Search image models",
  },
  video: {
    label: "Video model",
    needsProvider: "Add a provider to use video generation.",
    none: "No video model yet",
    search: "Search video models",
  },
};

/** Some of the providers that make each, for the panel with none connected. */
const MAKERS: Record<MediaKind, AIProviderType[]> = {
  image: [OUR_MODELS.providerType, "google", "grok-account"],
  video: ["grok-account", "google", "openrouter"],
};

/** A model's row, or under a search, a connection's heading over its matches. */
type MediaRow =
  | { account?: string; label: string; type: "header" }
  | { model: MediaModel; type: "model" };

const fuzzy = boundedFuzzy({ intraMode: 1 });

/** What Settings' pickers and the composer's Images tab show (`useImageModel`'s and `useVideoModel`'s `picker`). */
type MediaModelsProps = {
  connections: ImageList["connections"];
  errors: ImageList["errors"];
  isError: boolean;
  isLoading: boolean;
  /** The connections whose lists failed are being asked again. */
  isRetrying: boolean;
  kind: MediaKind;
  models: MediaModel[];
  /** The model they are made with. */
  modelURI: AIGatewayModelURI.Type | undefined;
  onAddProvider: () => void;
  onRetry: () => void;
  onValueChange: (uri: AIGatewayModelURI.Type) => void;
  /** Instrument's offer while signed out: the trial, or a log-in. */
  trial?: { label: string; line: string; onStart: () => void };
};

/**
 * Settings' image and video model pickers: the chat model picker's panel over
 * the connections that make them, each one's models in its list, one line a
 * model. Nothing makes any: the row reads None, and the panel offers Add a
 * provider, and for images the trial.
 */
export function MediaModelPicker({
  disabled = false,
  ...props
}: MediaModelsProps & { disabled?: boolean }) {
  const { isError, isLoading, kind, models, modelURI, onValueChange } = props;
  const [open, setOpen] = useState(false);
  const rail = useMediaRail(props);
  const selected = models.find((model) => model.uri === modelURI);
  const chosen = modelURI ? readModelURI(modelURI) : null;
  const chosenName =
    selected?.name ?? (modelURI ? modelNameFromURI(modelURI) : null);
  const chosenConnection = rail.find(
    (entry) => entry.id === chosen?.providerConfigId,
  );
  const isEmpty = !isLoading && !isError && rail.length === 0;

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-expanded={open}
          aria-label={WORDS[kind].label}
          className={cn(selectTriggerStyles, "max-w-72 min-w-0 text-left")}
          data-size="sm"
          disabled={disabled || isLoading}
          role="combobox"
          type="button"
        >
          {chosenName && chosen ? (
            <span className="flex min-w-0 items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="flex shrink-0">
                    {selected ? (
                      <AIProviderIcon
                        className="size-4"
                        type={chosen.provider}
                      />
                    ) : (
                      <WarningIcon className="size-4" />
                    )}
                  </span>
                </TooltipTrigger>
                {chosenConnection && (
                  <TooltipContent>{chosenConnection.name}</TooltipContent>
                )}
              </Tooltip>
              <span className="min-w-0 flex-1 truncate">{chosenName}</span>
            </span>
          ) : (
            // With anything connected that makes them the next one has a
            // model, which only waits to be read.
            <span className="opacity-50">
              {isEmpty
                ? "None"
                : isError
                  ? "Couldn’t load models"
                  : "Loading models…"}
            </span>
          )}
          <CaretDownIcon className="size-4 opacity-50" />
        </button>
      </PopoverTrigger>
      <PickerPanelFrame align="end" isEmpty={isEmpty}>
        {open && (
          <MediaModelsPanel
            {...props}
            onClose={() => {
              setOpen(false);
            }}
            onPick={(uri) => {
              onValueChange(uri);
              setOpen(false);
            }}
          />
        )}
      </PickerPanelFrame>
    </Popover>
  );
}

/** The connections that make them as the panel's rail lists them, Instrument first. */
function useMediaRail({
  connections,
  errors,
  isRetrying,
}: Pick<
  MediaModelsProps,
  "connections" | "errors" | "isRetrying"
>): RailEntry[] {
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  return connections
    .map((connection) => {
      const failed = errors.find((error) => error.config.id === connection.id);
      return {
        failed,
        id: connection.id,
        isLoading: isRetrying && failed !== undefined,
        isOurs: connection.type === OUR_MODELS.providerType,
        name:
          connection.displayName ||
          (providerMetadataMap.get(connection.type)?.name ?? connection.type),
        provider: connection.type,
      };
    })
    .toSorted((a, b) => Number(b.isOurs) - Number(a.isOurs));
}

/**
 * The image or video models' panel, as Settings' picker opens it and as the
 * composer's Images tab shows it: the rail and list, or with nothing that
 * makes any, the trial and Add a provider. `lead` goes before the search
 * (the composer's tabs), and over the empty state where there is no search.
 * A pick goes to `onPick`, which decides whether the panel closes; the same
 * model on another account goes to `onValueChange`, and the panel stays up.
 */
export function MediaModelsPanel({
  initialQuery = "",
  lead,
  onClose,
  onPick,
  ...props
}: MediaModelsProps & {
  /** The search the list opens on, taken along from another tab. */
  initialQuery?: string;
  lead?: React.ReactNode;
  /** Closes the panel as a link or Add a provider leaves it. */
  onClose: () => void;
  onPick: (uri: AIGatewayModelURI.Type) => void;
}) {
  const { isError, isLoading, kind, models, modelURI, onAddProvider, trial } =
    props;
  const rail = useMediaRail(props);
  const chosen = modelURI ? readModelURI(modelURI) : null;
  const chosenName =
    models.find((model) => model.uri === modelURI)?.name ??
    (modelURI ? modelNameFromURI(modelURI) : null);
  const addProvider = () => {
    onClose();
    onAddProvider();
  };

  // Mounted on the list, so the panel opens on the chosen model's connection.
  if (isLoading) {
    return lead ? <PanelHead lead={lead} /> : null;
  }
  if (!isError && rail.length === 0) {
    const empty = (
      <NoMediaModels
        kind={kind}
        onAddProvider={addProvider}
        trial={
          trial && {
            ...trial,
            onStart: () => {
              onClose();
              trial.onStart();
            },
          }
        }
      />
    );
    return lead ? (
      <PanelHead lead={lead}>
        <div className="flex min-h-0 flex-1 flex-col justify-center">
          {empty}
        </div>
      </PanelHead>
    ) : (
      empty
    );
  }
  return (
    <MediaPanel
      chosenConnection={chosen?.providerConfigId}
      chosenName={chosenName}
      initialQuery={initialQuery}
      isError={isError}
      kind={kind}
      lead={lead}
      modelURI={modelURI}
      models={models}
      onAccountChange={props.onValueChange}
      onAddProvider={addProvider}
      onOpenLink={onClose}
      onPick={(model) => {
        onPick(model.uri);
      }}
      onRetry={props.onRetry}
      rail={rail}
    />
  );
}

/** `lead` on its own at the head of the panel, where there is no search beside it. */
function PanelHead({
  children,
  lead,
}: {
  children?: React.ReactNode;
  lead: React.ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center border-b p-2">{lead}</div>
      {children}
    </div>
  );
}

/** Whether a search finds any of the models by name, for a search elsewhere to offer this one. */
export function findsMediaModels(models: MediaModel[], query: string) {
  return (
    (fuzzy.filter(
      models.map((model) => model.name),
      query,
    )?.length ?? 0) > 0
  );
}

/**
 * The panel's insides, mounted only while it is open, so each opening starts
 * on the chosen model's connection with an empty search.
 */
function MediaPanel({
  chosenConnection,
  chosenName,
  initialQuery,
  isError,
  kind,
  lead,
  modelURI,
  models,
  onAccountChange,
  onAddProvider,
  onOpenLink,
  onPick,
  onRetry,
  rail,
}: {
  chosenConnection: string | undefined;
  chosenName: null | string;
  initialQuery: string;
  isError: boolean;
  kind: MediaKind;
  lead?: React.ReactNode;
  modelURI: AIGatewayModelURI.Type | undefined;
  models: MediaModel[];
  /** Hears the chosen model on another account of its plan, as that account is chosen. */
  onAccountChange: (uri: AIGatewayModelURI.Type) => void;
  onAddProvider: () => void;
  onOpenLink: () => void;
  onPick: (model: MediaModel) => void;
  onRetry: () => void;
  rail: RailEntry[];
}) {
  const [openId, setOpenId] = useState(
    () =>
      rail.find((entry) => entry.id === chosenConnection)?.id ?? rail[0]?.id,
  );
  const [query, setQuery] = useState(initialQuery);
  const engaged = usePanelEngaged();
  const { data: billingStatus } = useBillingStatus();
  const heldBack = modelsHeldBack(billingStatus, new Date());
  const opened = rail.find((entry) => entry.id === openId);
  const groups = railGroups(rail);
  const openedGroup = groups.find((group) =>
    group.members.some((entry) => entry.id === openId),
  );
  const searching = query.trim().length > 0;
  const rows: MediaRow[] = searching
    ? searchRows({
        groups,
        models: heldBack
          ? models.filter(
              (model) =>
                readModelURI(model.uri)?.provider !== OUR_MODELS.providerType,
            )
          : models,
        query,
      })
    : opened && !opened.failed
      ? connectionRows(models, opened.id)
      : [];

  return (
    <Command {...engaged} label={WORDS[kind].search} shouldFilter={false}>
      <PickerSearch
        lead={lead}
        onValueChange={setQuery}
        placeholder={WORDS[kind].search}
        value={query}
      />
      <div className="flex min-h-0 flex-1">
        <ProviderRail
          chosenConnection={chosenConnection}
          chosenName={chosenName}
          groups={groups}
          onAddProvider={onAddProvider}
          onOpen={(id) => {
            setOpenId(id);
            setQuery("");
          }}
          onOpenLink={onOpenLink}
          openedGroup={searching ? undefined : openedGroup}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!searching && openedGroup && hasAccountMenu(openedGroup, true) && (
            <AccountMenu
              accounts={openedGroup.members}
              onChoose={(id) => {
                setOpenId(id);
                const moved = chosenModelOn({
                  accountId: id,
                  chosen: modelURI,
                  models,
                });
                if (moved) {
                  onAccountChange(moved.uri);
                }
              }}
              onOpenLink={onOpenLink}
              openId={openId}
              provider={openedGroup.provider}
            />
          )}
          <div className="relative min-h-0 min-w-0 flex-1 overflow-y-auto scroll-fade-y">
            <CommandList className="max-h-none! overflow-visible! p-2">
              {opened?.failed && !searching ? (
                <FailedConnection
                  entry={opened}
                  failure={opened.failed}
                  onOpenLink={onOpenLink}
                  onRetry={onRetry}
                />
              ) : isError ? (
                <EmptyMessage text="Couldn’t load models">
                  <Button onClick={onRetry} size="sm" variant="outline">
                    Try again
                  </Button>
                </EmptyMessage>
              ) : rows.length === 0 && !searching && opened ? (
                <NothingListed entry={opened} onRetry={onRetry} />
              ) : rows.length === 0 ? (
                <EmptyMessage text={noResultsFor(query)} />
              ) : heldBack && !searching && opened?.isOurs ? (
                <PlanNeeded
                  models={rows.flatMap((row) =>
                    row.type === "model" ? [row.model.name] : [],
                  )}
                  step={heldBack}
                />
              ) : (
                rows.map((row) =>
                  row.type === "header" ? (
                    <div
                      className="flex min-w-0 items-baseline gap-1.5 px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground"
                      key={`${row.label}:${row.account ?? ""}`}
                    >
                      <span className="shrink-0">{row.label}</span>
                      {row.account && (
                        <span className="min-w-0 truncate font-normal opacity-80">
                          {row.account}
                        </span>
                      )}
                    </div>
                  ) : (
                    <MediaModelRow
                      chosen={row.model.uri === modelURI}
                      key={row.model.uri}
                      model={row.model}
                      onPick={onPick}
                    />
                  ),
                )
              )}
              {searching && (
                <UnsearchedConnections
                  groups={groups}
                  onAction={onRetry}
                  onOpenLink={onOpenLink}
                />
              )}
            </CommandList>
          </div>
        </div>
      </div>
    </Command>
  );
}

/** One model: its maker's mark and its name, with Auto marked Recommended. */
function MediaModelRow({
  chosen,
  model,
  onPick,
}: {
  chosen: boolean;
  model: MediaModel;
  onPick: (model: MediaModel) => void;
}) {
  const isAuto = model.id === OUR_IMAGE_MODELS.auto.id;
  return (
    <CommandItem
      className={cn(
        "flex min-h-9 items-center gap-2.5 rounded-xl px-2.5",
        chosen && CHOSEN,
      )}
      data-chosen={chosen || undefined}
      onSelect={() => {
        onPick(model);
      }}
      value={model.uri}
    >
      {isAuto ? (
        <AIProviderIcon
          className="size-4 shrink-0"
          colored
          type={OUR_MODELS.providerType}
        />
      ) : (
        <ModelMakerIcon author={model.maker} />
      )}
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={cn("truncate text-sm", chosen && "font-medium")}>
          {model.name}
        </span>
        {isAuto && (
          <span className="shrink-0 text-xs font-medium text-brand-700 dark:text-brand-300">
            Recommended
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

/** What the panel opens to while nothing connected makes them. */
function NoMediaModels({
  kind,
  onAddProvider,
  trial,
}: {
  kind: MediaKind;
  onAddProvider: () => void;
  trial?: { label: string; line: string; onStart: () => void };
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-8 py-8 text-center">
      <div aria-hidden className="flex items-center gap-1.5">
        {MAKERS[kind].map((type) => (
          <AIProviderIcon className="size-7" colored key={type} type={type} />
        ))}
      </div>
      <p className="text-base font-medium">{WORDS[kind].none}</p>
      <p className="text-sm text-muted-foreground">
        {trial?.line ?? WORDS[kind].needsProvider}
      </p>
      <div className="flex gap-2">
        {trial && (
          <Button autoFocus onClick={trial.onStart} variant="brand">
            {trial.label}
          </Button>
        )}
        <Button
          autoFocus={!trial}
          onClick={onAddProvider}
          variant={trial ? "outline" : "brand"}
        >
          <PlusIcon className="size-4" />
          Add a provider
        </Button>
      </div>
    </div>
  );
}

/** A connection's models, in the order it lists them. */
function modelsOn(models: MediaModel[], connectionId: string) {
  return models.filter(
    (model) => readModelURI(model.uri)?.providerConfigId === connectionId,
  );
}

/**
 * A connection's list. Models a newer one on the connection replaced go
 * under Older versions, as the chat model picker sorts them, one line each,
 * and a long catalog leads with the ones it recommends.
 */
function connectionRows(
  models: MediaModel[],
  connectionId: string,
): MediaRow[] {
  const own = modelsOn(models, connectionId);
  const isOlder = (model: MediaModel) =>
    model.replacedBy !== undefined &&
    own.some(
      (entry) => readModelURI(entry.uri)?.canonicalId === model.replacedBy,
    );
  const [older, latest] = fork(own, isOlder);
  const [recommended, more] = fork(latest, (model) => !!model.recommended);
  const sections = [
    ...(recommended.length > 0 && more.length > 0
      ? [
          { label: "Recommended", models: recommended },
          { label: "More models", models: more },
        ]
      : [{ label: "Latest", models: latest }]),
    { label: "Older versions", models: older },
  ].filter((section) => section.models.length > 0);
  return sections.flatMap((section): MediaRow[] => [
    ...(sections.length > 1
      ? [{ label: section.label, type: "header" } as const]
      : []),
    ...section.models.map((model) => ({ model, type: "model" }) as const),
  ]);
}

/**
 * Every connection searched at once by model name, matches under the
 * connection that has them, a plan's account after the plan where it has
 * several.
 */
function searchRows({
  groups,
  models,
  query,
}: {
  groups: RailGroup<RailEntry>[];
  models: MediaModel[];
  query: string;
}): MediaRow[] {
  return groups.flatMap((group) =>
    group.members.flatMap((entry): MediaRow[] => {
      const own = modelsOn(models, entry.id);
      const found = fuzzy.filter(
        own.map((model) => model.name),
        query,
      );
      if (!found?.length) {
        return [];
      }
      return [
        group.members.length > 1
          ? { account: entry.name, label: group.name, type: "header" }
          : { label: entry.name, type: "header" },
        ...found.flatMap((index): MediaRow[] => {
          const model = own[index];
          return model ? [{ model, type: "model" }] : [];
        }),
      ];
    }),
  );
}
