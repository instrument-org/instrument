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
import { boundedFuzzy } from "@/client/lib/bounded-fuzzy";
import { modelsHeldBack } from "@/client/lib/billing";
import { noResultsFor } from "@/client/lib/no-results";
import { type RailGroup, railGroups } from "@/client/lib/model-picker-rows";
import { cn } from "@/client/lib/utils";
import { type RPCOutput } from "@/client/rpc/client";
import {
  type AIGatewayModelURI,
  modelNameFromURI,
  readModelURI,
} from "@instrument-org/ai-gateway/client";
import { OUR_IMAGE_MODELS, OUR_MODELS } from "@instrument-org/shared";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useAtomValue } from "jotai";
import { useState } from "react";

import { AIProviderIcon } from "./ai-provider-icon";
import {
  AccountMenu,
  CHOSEN,
  EmptyMessage,
  FailedConnection,
  PickerPanelFrame,
  PickerSearch,
  PlanNeeded,
  ProviderRail,
  type RailEntry,
  usePanelEngaged,
} from "./model-picker";
import { ModelMakerIcon } from "./model-maker-icon";

type ImageList = RPCOutput["gateway"]["imageModels"]["list"];
type ImageModel = ImageList["models"][number];

/** A model's row, or under a search, a connection's heading over its matches. */
type ImageRow =
  | { account?: string; label: string; type: "header" }
  | { model: ImageModel; type: "model" };

const fuzzy = boundedFuzzy({ intraMode: 1 });

/**
 * Settings' image model picker: the chat model picker's panel over the
 * connections that make images, each one's image models in its list, one
 * line a model. Nothing makes images: the row reads None, and the panel
 * offers the trial and Add a provider.
 */
export function ImageModelPicker({
  connections,
  errors,
  isError,
  isLoading,
  models,
  modelURI,
  onAddProvider,
  onRetry,
  onValueChange,
  trial,
}: {
  connections: ImageList["connections"];
  errors: ImageList["errors"];
  isError: boolean;
  isLoading: boolean;
  models: ImageModel[];
  /** The model images are made with. */
  modelURI: AIGatewayModelURI.Type | undefined;
  onAddProvider: () => void;
  onRetry: () => void;
  onValueChange: (uri: AIGatewayModelURI.Type) => void;
  /** Instrument's offer while signed out: the trial, or a log-in. */
  trial?: { label: string; line: string; onStart: () => void };
}) {
  const [open, setOpen] = useState(false);
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const rail: RailEntry[] = connections
    .map((connection) => ({
      failed: errors.find((error) => error.config.id === connection.id),
      id: connection.id,
      isOurs: connection.type === OUR_MODELS.providerType,
      name:
        connection.displayName ||
        (providerMetadataMap.get(connection.type)?.name ?? connection.type),
      provider: connection.type,
    }))
    .toSorted((a, b) => Number(b.isOurs) - Number(a.isOurs));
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
          aria-label="Image model"
          className={cn(selectTriggerStyles, "max-w-72 min-w-0 text-left")}
          data-size="sm"
          disabled={isLoading}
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
            // With anything that makes images the next image has a model,
            // which only waits to be read.
            <span className="opacity-50">
              {isEmpty
                ? "None"
                : isError
                  ? "Couldn’t load models"
                  : "Loading models..."}
            </span>
          )}
          <CaretDownIcon className="size-4 opacity-50" />
        </button>
      </PopoverTrigger>
      <PickerPanelFrame align="end" isEmpty={isEmpty}>
        {open && isEmpty && (
          <NoImageModels
            onAddProvider={() => {
              setOpen(false);
              onAddProvider();
            }}
            trial={
              trial && {
                ...trial,
                onStart: () => {
                  setOpen(false);
                  trial.onStart();
                },
              }
            }
          />
        )}
        {open && !isEmpty && (
          <ImagePanel
            chosenConnection={chosen?.providerConfigId}
            chosenName={chosenName}
            isError={isError}
            modelURI={modelURI}
            models={models}
            onAddProvider={() => {
              setOpen(false);
              onAddProvider();
            }}
            onOpenLink={() => {
              setOpen(false);
            }}
            onPick={(model) => {
              onValueChange(model.uri);
              setOpen(false);
            }}
            onRetry={onRetry}
            rail={rail}
          />
        )}
      </PickerPanelFrame>
    </Popover>
  );
}

/**
 * The panel's insides, mounted only while it is open, so each opening starts
 * on the chosen model's connection with an empty search.
 */
function ImagePanel({
  chosenConnection,
  chosenName,
  isError,
  modelURI,
  models,
  onAddProvider,
  onOpenLink,
  onPick,
  onRetry,
  rail,
}: {
  chosenConnection: string | undefined;
  chosenName: null | string;
  isError: boolean;
  modelURI: AIGatewayModelURI.Type | undefined;
  models: ImageModel[];
  onAddProvider: () => void;
  onOpenLink: () => void;
  onPick: (model: ImageModel) => void;
  onRetry: () => void;
  rail: RailEntry[];
}) {
  const [openId, setOpenId] = useState(
    () =>
      rail.find((entry) => entry.id === chosenConnection)?.id ?? rail[0]?.id,
  );
  const [query, setQuery] = useState("");
  const engaged = usePanelEngaged();
  const { data: billingStatus } = useBillingStatus();
  const heldBack = modelsHeldBack(billingStatus, new Date());
  const opened = rail.find((entry) => entry.id === openId);
  const groups = railGroups(rail);
  const openedGroup = groups.find((group) =>
    group.members.some((entry) => entry.id === openId),
  );
  const searching = query.trim().length > 0;
  const rows: ImageRow[] = searching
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
      ? modelsOn(models, opened.id).map((model) => ({ model, type: "model" }))
      : [];

  return (
    <Command {...engaged} label="Search image models" shouldFilter={false}>
      <PickerSearch
        onValueChange={setQuery}
        placeholder="Search image models"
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
          openedGroup={searching ? undefined : openedGroup}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!searching && openedGroup && openedGroup.members.length > 1 && (
            <AccountMenu
              accounts={openedGroup.members}
              onChoose={setOpenId}
              onOpenLink={onOpenLink}
              openId={openId}
            />
          )}
          <div className="relative min-h-0 min-w-0 flex-1 overflow-y-auto scroll-fade-y">
            <CommandList className="max-h-none! overflow-visible! p-2">
              {opened?.failed && !searching ? (
                <FailedConnection
                  error={opened.failed}
                  isOurs={opened.isOurs}
                  onRetry={onRetry}
                />
              ) : isError ? (
                <EmptyMessage text="Couldn’t load models">
                  <Button onClick={onRetry} size="sm" variant="outline">
                    Try again
                  </Button>
                </EmptyMessage>
              ) : rows.length === 0 ? (
                <EmptyMessage
                  text={
                    searching
                      ? noResultsFor(query)
                      : "This provider lists no models"
                  }
                />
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
                    <ImageModelRow
                      chosen={row.model.uri === modelURI}
                      key={row.model.uri}
                      model={row.model}
                      onPick={onPick}
                    />
                  ),
                )
              )}
            </CommandList>
          </div>
        </div>
      </div>
    </Command>
  );
}

/** One image model: its maker's mark and its name, with Auto marked Recommended. */
function ImageModelRow({
  chosen,
  model,
  onPick,
}: {
  chosen: boolean;
  model: ImageModel;
  onPick: (model: ImageModel) => void;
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

/** What the panel opens to while nothing connected makes images. */
function NoImageModels({
  onAddProvider,
  trial,
}: {
  onAddProvider: () => void;
  trial?: { label: string; line: string; onStart: () => void };
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-8 py-8 text-center">
      <div aria-hidden className="flex items-center gap-1.5">
        <AIProviderIcon
          className="size-7"
          colored
          type={OUR_MODELS.providerType}
        />
        <AIProviderIcon className="size-7" colored type="google" />
        <AIProviderIcon className="size-7" colored type="grok-account" />
      </div>
      <p className="text-base font-medium">No image model yet</p>
      <p className="text-sm text-muted-foreground">
        {trial?.line ?? "Add a provider that makes images."}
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

/** A connection's image models, in the order it lists them. */
function modelsOn(models: ImageModel[], connectionId: string) {
  return models.filter(
    (model) => readModelURI(model.uri)?.providerConfigId === connectionId,
  );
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
  models: ImageModel[];
  query: string;
}): ImageRow[] {
  return groups.flatMap((group) =>
    group.members.flatMap((entry): ImageRow[] => {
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
        ...found.flatMap((index): ImageRow[] => {
          const model = own[index];
          return model ? [{ model, type: "model" }] : [];
        }),
      ];
    }),
  );
}
