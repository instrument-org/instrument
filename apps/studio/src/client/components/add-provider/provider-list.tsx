import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { EnableProvider } from "@/client/components/settings/provider-switch";
import { Button } from "@/client/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/client/components/ui/input-group";
import {
  providerMetadataAtom,
  type AddableProvider,
} from "@/client/atoms/provider-metadata";
import { type MediaKind } from "@/client/lib/media-kind";
import { noResultsFor } from "@/client/lib/no-results";
import { cn } from "@/client/lib/utils";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import { type AIProviderType } from "@instrument-org/shared";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useAtomValue } from "jotai";
import { group } from "radashi";
import { type ReactNode } from "react";

import { modelsLine, OTHER_SERVER, wordList } from "./provider-words";
import { type AddedProvider } from "./use-add-provider";

/** A subscription's row, with the words a search finds it by. */
export interface SubscriptionRow {
  row: ReactNode;
  words: string;
}

/**
 * Every provider the person can add, in the sheet and in setup: the
 * subscriptions they may have, the providers that take a key, and the servers
 * that run models of their own. One added already says so on its own row,
 * which still opens, to add another. One disabled in Settings is enabled on
 * its row instead, unless another of its kind works.
 */
export function ProviderList({
  configs,
  isOff,
  makes,
  onConnect,
  onEnabled,
  onOpen,
  query = "",
  subscriptions = [],
}: {
  /** The keys and servers added already. */
  configs: ClientAIProviderConfig[];
  /** Whether this one is disabled in Settings. */
  isOff: (id: string) => boolean;
  /** Only the providers that make these, each with the models it makes them with. */
  makes?: MediaKind;
  /** Connect on a local server that isn't added yet. */
  onConnect: (type: AIProviderType) => void;
  /** One that was disabled works again. */
  onEnabled: (enabled: AddedProvider) => Promise<void> | void;
  onOpen: (type: AIProviderType) => void;
  query?: string;
  /** None where the page before has offered them. */
  subscriptions?: SubscriptionRow[];
}) {
  const { addableProviders } = useAtomValue(providerMetadataAtom);
  const isFound = finderOf(query);
  const rows = addableProviders
    .filter((provider) => !makes || provider.mediaModels[makes])
    .flatMap((provider) => {
      const added = configs.filter(({ type }) => type === provider.type);
      const isDisabled = added.every(({ id }) => isOff(id));
      const isServer = provider.type === "openai-compatible";
      const row = {
        isAdded: added.length > 0,
        isLocal: isLocal(provider),
        line: lineOf(provider, { added: isDisabled ? [] : added, makes }),
        name: isServer ? OTHER_SERVER : provider.name,
        off: undefined,
        provider,
      };
      const offRow = (config: ClientAIProviderConfig) => ({
        ...row,
        line: "Disabled",
        name: isServer ? config.displayName || provider.name : provider.name,
        off: config,
      });
      if (!isDisabled || !added[0]) {
        return [row];
      }
      // Servers are different places, so each has its own row to enable it on.
      return isServer ? [...added.map(offRow), row] : [offRow(added[0])];
    });
  const { keys = [], local = [] } = group(rows, (row) =>
    row.isLocal ? "local" : "keys",
  );
  const sections = [
    {
      label: "Subscriptions",
      rows: subscriptions
        .filter(({ words }) => isFound(words))
        .map(({ row }) => row),
    },
    ...[
      { label: "API keys", rows: keys },
      { label: "Local models", rows: local },
    ].map((section) => ({
      label: section.label,
      rows: section.rows
        .filter(({ line, name, provider }) =>
          isFound(
            [
              name,
              line,
              provider.name,
              provider.description,
              section.label,
            ].join(" "),
          ),
        )
        .map(({ isAdded, line, name, off, provider }) => {
          const connects =
            !isAdded &&
            !provider.requiresAPIKey &&
            provider.type !== "openai-compatible";
          return (
            <ProviderRow
              isOff={off !== undefined}
              key={off?.id ?? provider.type}
              line={line}
              mark={
                <AIProviderIcon
                  className="size-5"
                  colored
                  type={provider.type}
                />
              }
              name={name}
              {...(off
                ? {
                    end: (
                      <EnableProvider
                        id={off.id}
                        name={name}
                        onEnabled={() =>
                          onEnabled({ id: off.id, type: off.type })
                        }
                      />
                    ),
                  }
                : connects
                  ? {
                      end: (
                        <Button
                          aria-label={`Connect ${name}`}
                          onClick={() => {
                            onConnect(provider.type);
                          }}
                          size="sm"
                        >
                          Connect
                        </Button>
                      ),
                    }
                  : {
                      end: (
                        <>
                          {isAdded && provider.type !== "openai-compatible" && (
                            <Added>Added</Added>
                          )}
                          <CaretRightIcon className="size-3.5 text-muted-foreground" />
                        </>
                      ),
                      onClick: () => {
                        onOpen(provider.type);
                      },
                    })}
            />
          );
        }),
    })),
  ].filter((section) => section.rows.length > 0);

  return sections.length === 0 ? (
    <p className="py-10 text-center text-sm text-muted-foreground">
      {noResultsFor(query)}
    </p>
  ) : (
    sections.map((section) => (
      <section aria-label={section.label} className="mt-5" key={section.label}>
        <h3 className="mb-2 px-0.5 text-[13px] font-medium text-muted-foreground">
          {section.label}
        </h3>
        <ProviderRows>{section.rows}</ProviderRows>
      </section>
    ))
  );
}

/** Narrows the list by a provider's name or what it offers. */
export function ProviderSearch({
  onChange,
  value,
}: {
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <InputGroup>
      <InputGroupAddon>
        <MagnifyingGlassIcon />
      </InputGroupAddon>
      <InputGroupInput
        aria-label="Search providers"
        className="bg-none"
        onChange={(event) => {
          onChange(event.target.value);
        }}
        placeholder="Search providers"
        spellCheck={false}
        value={value}
      />
    </InputGroup>
  );
}

/** Provider rows in one card, a hairline between each two. */
export function ProviderRows({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-foreground/6 overflow-hidden rounded-xl bg-card text-card-foreground shadow-xs ring-1 ring-black/5 dark:ring-white/5">
      {children}
    </div>
  );
}

/**
 * One provider: its mark, its name over a line, and what the row offers at
 * its end. With `onClick` the whole row is the button.
 */
export function ProviderRow({
  below,
  end,
  isOff = false,
  line,
  mark,
  name,
  onClick,
  ...props
}: {
  below?: ReactNode;
  "data-connect-row"?: string;
  end: ReactNode;
  /** Disabled: the mark and the words gray, and the button stays as it is. */
  isOff?: boolean;
  line?: ReactNode;
  mark: ReactNode;
  name: ReactNode;
  onClick?: () => void;
}) {
  const row = (
    <>
      <span className="grid size-8 shrink-0 place-items-center">{mark}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{name}</span>
        {line && (
          <span className="block truncate text-xs text-muted-foreground">
            {line}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-3">{end}</span>
    </>
  );
  const className = cn(
    "flex min-h-14 w-full items-center gap-3 px-4 py-2",
    isOff && "*:not-last:opacity-50 *:not-last:grayscale",
  );
  return onClick ? (
    <button
      {...props}
      className={cn(
        className,
        "text-left outline-none hover:bg-foreground/3 focus-visible:bg-foreground/5",
      )}
      onClick={onClick}
      type="button"
    >
      {row}
    </button>
  ) : (
    <div {...props}>
      <div className={className}>{row}</div>
      {below}
    </div>
  );
}

/** The check beside what is connected already. */
export function Added({ children }: { children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      <CheckCircleIcon
        className="size-3.5 shrink-0 text-brand-600 dark:text-brand-400"
        weight="fill"
      />
      <span className="truncate">{children}</span>
    </span>
  );
}

function isLocal({ requiresAPIKey, type }: AddableProvider) {
  return !requiresAPIKey || type === "openai-compatible";
}

/** A server's own line is which are added, and an app's name says what it is. */
function lineOf(
  provider: AddableProvider,
  {
    added,
    makes,
  }: { added: ClientAIProviderConfig[]; makes: MediaKind | undefined },
): string | undefined {
  if (provider.type === "openai-compatible") {
    const names = added.map((config) => config.displayName || provider.name);
    return names.length > 0
      ? `${wordList.format(new Set(names))} added`
      : "Any server that works with the OpenAI API";
  }
  if (!provider.requiresAPIKey) {
    return undefined;
  }
  const models = makes && provider.mediaModels[makes];
  return models ? modelsLine(models) : provider.description;
}

/** Whether some words have every word searched for, in any order. */
function finderOf(query: string) {
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  return (words: string) => {
    const text = words.toLowerCase();
    return wanted.every((word) => text.includes(word));
  };
}
