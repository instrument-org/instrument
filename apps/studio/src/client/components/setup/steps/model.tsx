import { useModelList } from "@/client/hooks/use-model-list";
import { noResultsFor } from "@/client/lib/no-results";
import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { ModelMakerIcon } from "@/client/components/model-maker-icon";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/client/components/ui/input-group";
import { RadioGroup } from "@/client/components/ui/radio-group";
import { Spinner } from "@/client/components/ui/spinner";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { connectionsOf } from "@/client/lib/model-picker-rows";
import { toast } from "@/client/lib/toast";
import { cn, commandKeyHeld } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type AIGatewayModel,
  type AIGatewayModelURI,
} from "@instrument-org/ai-gateway/client";
import { holdsBackModels, OUR_MODELS } from "@instrument-org/shared";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { CONNECT_NAMES } from "@/client/lib/connect-copy";

import { BrandTile } from "../kit/brand-tile";
import { ModelGroupLabel, ModelRow } from "../kit/model-row";
import { SetupFooter, SetupPage } from "../kit/setup-page";
import {
  type LastConnection,
  lastConnection,
  planOf,
} from "../last-connection";
import {
  choosableModels,
  isShortList,
  longListGroups,
  makerOf,
  modelsOfConnection,
  recommendedModel,
  shortList,
  withoutInstrument,
} from "../model-choices";
import { type SetupStepProps } from "../step-props";
import { SubscriptionMark } from "./choose-ai";

/** How long the list may load before Continue becomes a skip. */
const SLOW_LIST_MS = 10_000;

// copy: neil
const LATER =
  "New chats start with your default model. You can change it any time.";

// copy: neil
export const MAIN_MODEL_TITLE = "Choose a default model";

/**
 * The main model (frames 04, 28 and 29): every model the connections list,
 * as one short list or, past a few, a searchable box that opens on
 * suggestions. The recommended row is what the default would have been, and
 * Continue makes the one picked the default. After a subscription's sign-in
 * the title names it, under its mark.
 */
export function ModelStep({ onBack, onContinue }: SetupStepProps) {
  const [connection] = useState(lastConnection);
  const choice = useMainModelChoice(connection);
  const plan = planOf(connection);
  return (
    <SetupPage
      footer={
        <SetupFooter
          label="Continue"
          next={
            choice.isLoading
              ? "off"
              : choice.models.length === 0
                ? "quiet"
                : "primary"
          }
          onBack={onBack}
          onContinue={() => {
            choice.save(onContinue);
          }}
          pending={choice.isSaving}
        />
      }
      hero={
        plan && (
          <BrandTile>
            <SubscriptionMark provider={plan} />
          </BrandTile>
        )
      }
      subtitle={choice.subtitle}
      // copy: neil
      title={
        plan
          ? `Choose a default ${CONNECT_NAMES[plan]} model`
          : MAIN_MODEL_TITLE
      }
    >
      <MainModelList choice={choice} className="mt-7" />
    </SetupPage>
  );
}

type MainModelChoice = ReturnType<typeof useMainModelChoice>;

/**
 * The main model's choice, wherever it is asked (setup's model step, the
 * Add a provider sheet once a provider connects): the models to pick from
 * (the connection setup just made, when `connection` names one),
 * the one recommended and the one picked, the line under the title, and
 * `save`, which makes the one picked the default for new chats. Instrument's
 * models are offered only while the account can run them. `startsOnNew` picks
 * the one recommended to begin with, rather than a default another connection
 * serves.
 */
export function useMainModelChoice(
  connection?: LastConnection,
  { startsOnNew = false }: { startsOnNew?: boolean } = {},
) {
  const { data: list, isLoading } = useModelList();
  const { data: defaultURI, isPending: isDefaultPending } = useQuery(
    rpcClient.workspace.models.live.storedDefaultModelURI.experimental_liveOptions(),
  );
  const { isPending, mutate: saveDefault } = useMutation(
    rpcClient.workspace.models.setDefaultModelURI.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the default model", { cause: error });
      },
    }),
  );
  // The default as it stood until the pick is saved: the app may still be
  // moving it to the connection just made, but saving the pick makes it the
  // default, which must not make it Recommended or move it to the top.
  const [entry, setEntry] = useState<{ defaultURI: typeof defaultURI }>();
  const [hasSaved, setHasSaved] = useState(false);
  if (
    !isDefaultPending &&
    !hasSaved &&
    (entry === undefined || entry.defaultURI !== defaultURI)
  ) {
    setEntry({ defaultURI });
  }
  // A list still loading after a while offers a way on, so it never traps.
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setIsSlow(true);
    }, SLOW_LIST_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);
  const account = useInstrumentAccount();
  const listed = choosableModels(list?.models ?? []);
  const choosable = account.isHeldBack ? withoutInstrument(listed) : listed;
  const isOursHeldBack =
    account.isHeldBack &&
    connection?.kind === "sign-in" &&
    connection.provider === "instrument";
  // A sign-in to Instrument that brought no models leaves every connection's.
  const from = isOursHeldBack ? undefined : connection;
  const own = modelsOfConnection(choosable, from);
  // Instrument's models wait for the account's answer, so they don't show
  // and then go.
  const isWaitingOnAccount =
    account.isReading && withoutInstrument(own).length < own.length;
  // The connection's models list a moment after it connects, so the list
  // waits for them, and offers every connection's once it is slow.
  const isWaitingOnOwn = from !== undefined && own.length === 0;
  const models = isWaitingOnOwn && isSlow ? choosable : own;
  // The model new chats use now, when another connection serves it: it
  // leads the list, picked unless `startsOnNew`, so leaving it takes a pick of
  // its own. That holds for one of Instrument's the account can't run too: main
  // replaces one the app set, and leaves one the person picked for them to
  // change.
  const current = listed.find(
    (model) => model.uri === entry?.defaultURI && !models.includes(model),
  );
  const recommended = recommendedModel(models, entry?.defaultURI);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const initial = startsOnNew
    ? (recommended ?? current)
    : (current ?? recommended);
  const chosen = picked ?? initial?.uri;
  const isShort = isShortList(models);

  const connections = connectionsOf(models);
  const [only] = connections;
  const subtitle =
    current && !startsOnNew
      ? `Pick another to switch. ${LATER}`
      : connections.length === 1 && only && !only.isOurs
        ? `${only.name} is connected${isShort ? "" : `, with ${String(models.length)} models ready`}. ${LATER}`
        : LATER;
  const switchingTo =
    current && chosen !== current.uri
      ? models.find((candidate) => candidate.uri === chosen)
      : undefined;

  /** Makes the one picked the default, then `onDone` with it. */
  const save = (onDone: (saved?: AIGatewayModelURI.Type) => void) => {
    const model = [...(current ? [current] : []), ...models].find(
      (candidate) => candidate.uri === chosen,
    );
    if (!model) {
      // Nothing listed to pick from: moving on leaves the default as it is.
      onDone();
      return;
    }
    setHasSaved(true);
    saveDefault(
      { modelURI: model.uri },
      {
        onSuccess: () => {
          onDone(model.uri);
        },
      },
    );
  };

  return {
    chosen,
    current,
    /** What the button that saves says: `label`, or the switch a pick away from the current model makes. */
    doneLabel: (label: string) =>
      switchingTo ? `Switch to ${switchingTo.name.trim()}` : label,
    isLoading: isLoading || ((isWaitingOnOwn || isWaitingOnAccount) && !isSlow),
    isSaving: isPending,
    isShort,
    isSlow,
    models,
    newFrom: from && only?.name,
    recommended,
    save,
    setPicked,
    subtitle,
  };
}

/**
 * Whether the account can't run Instrument's models, from a status read
 * since this mounted: one from before could miss a plan just chosen. While
 * that read is out it `isReading`, and one that fails holds nothing back.
 */
function useInstrumentAccount() {
  const {
    data: status,
    dataUpdatedAt,
    failureCount,
    isSignedIn,
    refetch,
  } = useBillingStatus();
  const [mountedAt] = useState(() => Date.now());
  useEffect(() => {
    if (isSignedIn) {
      void refetch({ cancelRefetch: false });
    }
  }, [isSignedIn, refetch]);
  const isRead = dataUpdatedAt >= mountedAt;
  return {
    isHeldBack:
      isSignedIn && isRead && !!status && holdsBackModels(status.account),
    isReading: isSignedIn && !isRead && failureCount === 0,
  };
}

/** The models to pick the main one from, as one short list or the searchable box. */
export function MainModelList({
  choice,
  className,
}: {
  choice: MainModelChoice;
  className?: string;
}) {
  const { chosen, isLoading, isShort, isSlow, models, recommended } = choice;
  const rowProps = (model: AIGatewayModel.Type) => ({
    icon: <ModelIcon model={model} />,
    id: `setup-model-${model.uri}`,
    isRecommended: model === recommended,
    isSelected: model.uri === chosen,
    name: model.name.trim(),
    sub: model.family,
    value: model.uri,
  });
  return (
    <RadioGroup
      aria-label="Default model"
      className={cn("grid-cols-[minmax(0,1fr)] gap-0", className)}
      onValueChange={choice.setPicked}
      value={chosen ?? ""}
    >
      {isLoading && !isSlow ? (
        <div className="flex h-24 w-140 max-w-full items-center justify-center rounded-2xl border bg-card">
          <Spinner />
        </div>
      ) : models.length === 0 ? (
        <p className="w-140 max-w-full rounded-2xl border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          Your models haven’t loaded yet. You can pick one later in the reply
          box.
        </p>
      ) : isShort ? (
        <ShortList
          chosen={chosen}
          head={<CurrentModel choice={choice} />}
          models={shortList(models, recommended)}
          rowProps={rowProps}
        />
      ) : (
        <LongList
          count={models.length}
          head={
            choice.current && (
              <div className="p-2 pb-0">
                <CurrentModel choice={choice} />
              </div>
            )
          }
          groups={(query) => longListGroups({ models, query, recommended })}
          rowProps={rowProps}
        />
      )}
    </RadioGroup>
  );
}

/**
 * The model new chats use now, when another connection serves it, labeled
 * Current, over a rule and the name of the connection whose models follow.
 */
function CurrentModel({ choice }: { choice: MainModelChoice }) {
  const { chosen, current, newFrom } = choice;
  if (!current) {
    return null;
  }
  return (
    <>
      <ModelGroupLabel>Current model</ModelGroupLabel>
      <ModelRow
        icon={<ModelIcon model={current} />}
        id={`setup-model-${current.uri}`}
        isCurrent
        isSelected={current.uri === chosen}
        name={current.name.trim()}
        sub={current.providerName.trim()}
        value={current.uri}
      />
      <div className="mx-2 mt-2 h-px bg-border" />
      {newFrom && <ModelGroupLabel>New from {newFrom}</ModelGroupLabel>}
    </>
  );
}

/** A few models to pick from, all in sight, in a card inside a `RadioGroup`. */
export function ShortList<Model extends { uri: string }>({
  chosen,
  head,
  models,
  rowProps,
}: {
  /** The URI of the one picked. */
  chosen: string | undefined;
  head?: ReactNode;
  models: Model[];
  rowProps: (model: Model) => Parameters<typeof ModelRow>[0];
}) {
  return (
    <div className="flex w-140 max-w-full flex-col rounded-2xl border bg-card p-2">
      {head}
      {models.map((model, index) => (
        <div key={model.uri}>
          {/* A rule between rows, left blank beside the picked one,
            whose own fill sets it apart. */}
          {index > 0 && (
            <div
              className={cn(
                "ml-13 h-px",
                model.uri !== chosen &&
                  models[index - 1]?.uri !== chosen &&
                  "bg-gray-100 dark:bg-white/5",
              )}
            />
          )}
          <ModelRow {...rowProps(model)} />
        </div>
      ))}
    </div>
  );
}

/** Frame 28's box: search across the top, and the groups scrolling under it. */
export function LongList<Model extends { uri: string }>({
  count,
  groups,
  head,
  rowProps,
}: {
  count: number;
  groups: (query: string) => { label: string; models: Model[] }[];
  /** What sits over the search: the current model, when there is one. */
  head?: ReactNode;
  rowProps: (model: Model) => Parameters<typeof ModelRow>[0];
}) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  // The search chord takes this page's search, as it takes the app's own.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        commandKeyHeld(event) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "l"
      ) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  const rows = groups(query).flatMap((group) => [
    { label: group.label, type: "label" as const },
    ...group.models.map((model) => ({ model, type: "model" as const })),
  ]);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Only the rows in sight are drawn: a connection can list thousands of
  // models, and drawing them all stalls the page's slide in and out.
  const lines = useModelLines({
    count: rows.length,
    estimateSize: (index) =>
      rows[index]?.type === "label" ? LABEL_HEIGHT : ROW_HEIGHT,
    getItemKey: (index) => {
      const row = rows[index];
      return row?.type === "model"
        ? row.model.uri
        : `label:${row?.label ?? ""}`;
    },
    scrollRef,
  });
  return (
    <div className="flex h-95 w-140 max-w-full flex-col overflow-hidden rounded-2xl border bg-card shadow-xs">
      {head}
      <div className="border-b border-gray-100 p-2 dark:border-white/5">
        <InputGroup className="rounded-lg bg-black/5 bg-none shadow-none dark:bg-white/5">
          <InputGroupAddon>
            <MagnifyingGlassIcon className="text-foreground" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search models"
            className="bg-none text-sm placeholder:text-gray-400"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder={`Search ${String(count)} models`}
            ref={searchRef}
            value={query}
          />
        </InputGroup>
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto scroll-fade-y px-2 pb-2"
        ref={scrollRef}
      >
        {rows.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            {noResultsFor(query)}
          </p>
        ) : (
          <div className="relative" style={{ height: lines.totalSize }}>
            {lines.items.map((item) => {
              const row = rows[item.index];
              return (
                row && (
                  <div
                    className="absolute inset-x-0 top-0"
                    key={item.key}
                    style={{ transform: `translateY(${String(item.start)}px)` }}
                  >
                    {row.type === "label" ? (
                      <ModelGroupLabel>{row.label}</ModelGroupLabel>
                    ) : (
                      <ModelRow {...rowProps(row.model)} />
                    )}
                  </div>
                )
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The long list's lines in sight, and a few past them. Its own hook, kept
 * out of the React Compiler, whose memos would hold the virtualizer's first
 * answer.
 */
function useModelLines({
  count,
  estimateSize,
  getItemKey,
  scrollRef,
}: {
  count: number;
  estimateSize: (index: number) => number;
  getItemKey: (index: number) => string;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  "use no memo";
  // oxlint-disable-next-line react/incompatible-library -- kept to this "use no memo" hook, which hands out plain values
  const virtualizer = useVirtualizer({
    count,
    estimateSize,
    getItemKey,
    getScrollElement: () => scrollRef.current,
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
  });
  return {
    items: virtualizer.getVirtualItems(),
    totalSize: virtualizer.getTotalSize(),
  };
}

/** A group's label's height (`ModelGroupLabel`) and a model's (`ModelRow`). */
const LABEL_HEIGHT = 32;
const ROW_HEIGHT = 48;

function ModelIcon({ model }: { model: AIGatewayModel.Type }) {
  return model.providerId === OUR_MODELS.text.id ? (
    <AIProviderIcon colored type={OUR_MODELS.providerType} />
  ) : (
    <ModelMakerIcon author={makerOf(model)} />
  );
}
