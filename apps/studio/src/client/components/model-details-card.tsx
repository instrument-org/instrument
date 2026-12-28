import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import { displayLocale } from "@/client/lib/display-locale";
import { ExternalLink } from "@/client/components/external-link";
import { makerName } from "@/client/components/setup/model-choices";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { type AIGatewayModel } from "@instrument-org/ai-gateway/client";
import { OUR_MODELS } from "@instrument-org/shared";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ArrowUpRight";
import { FilePdfIcon } from "@phosphor-icons/react/FilePdf";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { VideoCameraIcon } from "@phosphor-icons/react/VideoCamera";
import { WaveformIcon } from "@phosphor-icons/react/Waveform";

import { ModelMakerIcon } from "./model-maker-icon";

const INPUTS = {
  audio: { Icon: WaveformIcon, label: "Takes audio" },
  image: { Icon: ImageIcon, label: "Reads images" },
  pdf: { Icon: FilePdfIcon, label: "Reads PDFs" },
  video: { Icon: VideoCameraIcon, label: "Takes video" },
};

/** The subscription a connection runs on, by its type. */
const SUBSCRIPTIONS: Record<string, string> = {
  "chatgpt-account": "ChatGPT",
  "claude-account": "Claude",
  "grok-account": "Grok",
};

/** Connections a person brings their own API key to. */
const KEYS = new Set(["anthropic", "google", "openai", "x-ai"]);

/** Who makes the model, and how this person reaches it. */
function byLine(model: AIGatewayModel.Type) {
  const provider = model.params.provider;
  const maker = makerName(model.maker ?? model.author);
  if (provider === OUR_MODELS.providerType) {
    return model.family ? `${model.family} by ${maker}` : maker;
  }
  const subscription = SUBSCRIPTIONS[provider];
  if (subscription) {
    return `${maker}, with your ${subscription} subscription`;
  }
  if (KEYS.has(provider)) {
    return `${maker}, with your API key`;
  }
  return `${maker}, through ${model.providerName.trim()}`;
}

/** 1,050,000 as `1.05M`, 200,000 as `200K`. */
function tokenCount(tokens: number) {
  return tokens >= 1_000_000
    ? `${String(Number((tokens / 1_000_000).toFixed(2)))}M`
    : `${String(Math.round(tokens / 1000))}K`;
}

const DOLLARS = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 3,
  minimumFractionDigits: 2,
  style: "currency",
});

/** `2026-09-22` as `Sep 2026`. */
function monthOf(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(displayLocale, {
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  });
}

function Tile({
  label,
  unit,
  value,
}: {
  label: string;
  unit?: string;
  value: string;
}) {
  return (
    <div className="flex flex-col bg-black/4 px-2.5 py-2 last:odd:col-span-2 dark:bg-white/6">
      <span className="text-[10px] leading-3.5 text-muted-foreground">
        {label}
      </span>
      <span className="text-[11px] leading-4 font-medium whitespace-nowrap tabular-nums">
        {value}
        {unit && (
          <span className="text-[10px] font-normal text-muted-foreground">
            {` ${unit}`}
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * What the picker shows of a model the pointer rests on: who makes it and
 * what it reads, a sentence on what it is good at, its figures as tiles, and
 * a page to read more. Only what is known is shown.
 */
export function ModelDetailsCard({
  model,
  onOpenLink,
}: {
  model: AIGatewayModel.Type;
  onOpenLink: () => void;
}) {
  const details = model.details;
  const name = model.name.trim();
  const tiles = [
    details?.contextLength !== undefined && (
      <Tile
        key="context"
        label="Context"
        unit="tokens"
        value={tokenCount(details.contextLength)}
      />
    ),
    details?.releasedAt && (
      <Tile
        key="date"
        label={details.dateKind === "added" ? "Added" : "Released"}
        value={monthOf(details.releasedAt)}
      />
    ),
    details?.pricing && (
      <Tile
        key="input"
        label="Input"
        unit="/ 1M tokens"
        value={DOLLARS.format(details.pricing.input)}
      />
    ),
    details?.pricing && (
      <Tile
        key="output"
        label="Output"
        unit="/ 1M tokens"
        value={DOLLARS.format(details.pricing.output)}
      />
    ),
  ].filter(Boolean);
  // Our lineup's names are brands ("ChatGPT"); the link is about the model
  // behind one, which its family names ("GPT Luna").
  const modelName = model.family ?? name;
  const link = details?.aboutUrl
    ? { href: details.aboutUrl, label: `About ${modelName}` }
    : details?.openRouterUrl
      ? { href: details.openRouterUrl, label: `${modelName} on OpenRouter` }
      : undefined;

  return (
    <div className="flex flex-col gap-2.5" data-slot="model-details-card">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-black/4 dark:bg-white/6">
          <ModelMakerIcon
            author={model.maker ?? model.author}
            className="size-4.5"
          />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm leading-4.5 font-medium">
            {name}
          </span>
          <span className="truncate text-[11px] leading-4 text-muted-foreground">
            {byLine(model)}
          </span>
        </div>
        {details && details.inputs.length > 0 && (
          <span className="flex shrink-0 items-center gap-1.5 self-start text-muted-foreground">
            {details.inputs.map((input) => {
              const { Icon, label } = INPUTS[input];
              return (
                <Tooltip key={input}>
                  <TooltipTrigger asChild>
                    <span aria-label={label} role="img">
                      <Icon className="size-3.75" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{label}</TooltipContent>
                </Tooltip>
              );
            })}
          </span>
        )}
      </div>
      {details?.description && (
        <p className="text-xs leading-[1.45]">
          {stripMarkdown(details.description)}
        </p>
      )}
      {tiles.length > 0 && (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px]">
          {tiles}
        </div>
      )}
      {link && (
        <div className="flex">
          <ExternalLink
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-300"
            href={link.href}
            onClick={onOpenLink}
          >
            {link.label}
            <ArrowUpRightIcon className="size-2.75" />
          </ExternalLink>
        </div>
      )}
    </div>
  );
}
