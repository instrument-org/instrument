import { modelDisplayName } from "@instrument-org/ai-gateway/client";
import {
  type AIProviderConfigId,
  type AIProviderType,
  OUR_MODELS,
} from "@instrument-org/shared";
import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { sift } from "radashi";

import { modelName, type ModelUsage } from "../lib/models-answered";
import { providerSettingsRequest } from "../lib/provider-settings";
import { cn } from "../lib/utils";
import { ModelChip } from "./model-chip";
import { SettingsContextMenu } from "./settings-context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/**
 * The model a run of replies ran on, as a chip whose card says the rest: the
 * router's pick, what was asked for when a provider served another, the ids.
 * A substitute is named on the chip itself, since it is what answered. The
 * requested model's mark stays: a provider can only substitute within its own
 * catalog, so the one that answered carries the same one.
 */
export function ModelUsageChip({
  card,
  className,
  usage,
}: {
  /** The card's contents, where the surface has more to say than the model. */
  card?: React.ReactNode;
  className?: string;
  usage: ModelUsage;
}) {
  return (
    <ModelCardChip
      card={card ?? <ModelRows rows={modelInfoRows(usage)} />}
      className={className}
      name={
        substitutedBy(usage) ??
        modelDisplayName(usage.modelId, usage.requested?.name)
      }
      provider={usage.provider}
      providerConfigId={usage.requested?.params.providerConfigId}
      providerName={usage.requested?.providerName}
    />
  );
}

/**
 * A model as a switch recorded it, for a side of the switch no reply has
 * answered on yet: the name, the provider and the id stored with the switch.
 */
export function RecordedModelChip({
  className,
  model,
}: {
  className?: string;
  model: SessionMessageDataPart.ModelChangeDataPart["from"];
}) {
  const name = modelDisplayName(model.modelId, model.name);
  return (
    <ModelCardChip
      card={
        <ModelRows
          rows={sift([
            { label: "Model:", value: name },
            model.providerName && {
              label: "Provider:",
              value: model.providerName.trim(),
            },
            name !== model.modelId && {
              label: "Model ID:",
              value: model.modelId,
            },
          ])}
        />
      }
      className={className}
      name={name}
      provider={model.provider}
      providerName={model.providerName}
    />
  );
}

function ModelCardChip({
  card,
  className,
  name,
  provider,
  providerConfigId,
  providerName,
}: {
  card: React.ReactNode;
  className?: string;
  name: string;
  provider?: AIProviderType;
  providerConfigId?: AIProviderConfigId | undefined;
  providerName?: string | undefined;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <SettingsContextMenu
          label={
            provider === OUR_MODELS.providerType
              ? "Account Settings"
              : `Manage ${providerName?.trim() || "AI Providers"}`
          }
          request={providerSettingsRequest({
            configId: providerConfigId,
            provider,
          })}
        >
          <div className="min-w-0">
            <ModelChip className={className} name={name} provider={provider} />
          </div>
        </SettingsContextMenu>
      </TooltipTrigger>
      <TooltipContent align="start" className="p-3 text-xs" side="top">
        {card}
      </TooltipContent>
    </Tooltip>
  );
}

function ModelRows({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <div className="space-y-2">
      {rows.map((row, rowIndex) => (
        <TooltipRow key={`${row.label}-${rowIndex}`} {...row} />
      ))}
    </div>
  );
}

export function TooltipRow({
  label,
  tabular,
  value,
}: {
  label: string;
  tabular?: boolean;
  value: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-6">
      <span className="opacity-80">{label}</span>
      <span className={cn("font-medium", { "tabular-nums": tabular })}>
        {value}
      </span>
    </div>
  );
}

/**
 * What a card says of the model behind a reply.
 *
 * A routed turn has no `Model` row. The router is already named in the label of
 * the row below it -- and in the chip this card opens from -- so a `Model` row
 * would name it twice while disagreeing with the `Model ID` row underneath,
 * which carries the id of the model that actually answered.
 */
export function modelInfoRows(usage: ModelUsage): {
  label: string;
  value: string;
}[] {
  const { requested, served } = usage;
  const [firstAnswered, ...otherAnswered] = served;

  const identity =
    usage.kind === "routed" && requested
      ? // Reads as one sentence across the label and its value: "Auto chose
        // GPT-5.6 Luna". The router's own name rather than the word Auto, so a
        // router we have never heard of needs no case of its own.
        served.map((model, index) => ({
          label: index === 0 ? `${requested.name.trim()} chose:` : "",
          value: modelName(model),
        }))
      : sift([
          {
            label: "Model:",
            value: firstAnswered
              ? modelName(firstAnswered)
              : modelDisplayName(usage.modelId, requested?.name),
          },
          ...otherAnswered.map((model) => ({
            label: "",
            value: modelName(model),
          })),
          usage.kind === "substituted" &&
            requested && {
              label: "You asked for:",
              value: requested.name,
            },
        ]);

  return sift([
    ...identity,
    requested && {
      label: "Provider:",
      value: requested.providerName.trim(),
    },
    // Only where the id says something the name above it did not. A model the
    // catalog has no record of is displayed by its id already, so an id row
    // there is the same string twice.
    ...identifyingIds(
      firstAnswered
        ? served.map((model) => ({
            name: modelName(model),
            providerId: model.providerId,
          }))
        : sift([
            requested && {
              name: requested.name,
              providerId: requested.providerId,
            },
          ]),
    ),
  ]);
}

function identifyingIds(
  shown: { name: string; providerId: string }[],
): { label: string; value: string }[] {
  return shown
    .filter((model) => model.name !== model.providerId)
    .map((model, index) => ({
      label: index === 0 ? "Model ID:" : "",
      value: model.providerId,
    }));
}

/**
 * The model that answered instead, on a turn where one did. Absent on a routed
 * turn, where a different answer is the router doing its job rather than
 * something being replaced.
 */
function substitutedBy(usage: ModelUsage): string | undefined {
  if (usage.kind !== "substituted") {
    return;
  }
  const [first] = usage.served;
  return first && modelName(first);
}
