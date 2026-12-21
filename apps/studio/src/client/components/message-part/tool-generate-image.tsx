import { ArrowSquareInIcon } from "@phosphor-icons/react/ArrowSquareIn";
import {
  isRouterModel,
  modelDisplayName,
} from "@instrument-org/ai-gateway/client";
import { type AIProviderType, OUR_MODELS } from "@instrument-org/shared";
import {
  type SessionMessagePart,
  type ChatId,
} from "@instrument-org/workspace/client";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { ImagesIcon } from "@phosphor-icons/react/Images";
import { QuotesIcon } from "@phosphor-icons/react/Quotes";
import { useEffect, useState } from "react";

import { useHostPaths } from "../../hooks/use-host-paths";
import { useShowChatFile } from "../../hooks/use-show-chat-file";
import { getComputerFileUrl } from "../../lib/computer-file-url";
import { copyFileToClipboard } from "../../lib/file-actions";
import { ourImageModelLabel } from "../../lib/our-image-model-label";
import { filenameFromFilePath } from "../../lib/path-utils";
import { cn } from "../../lib/utils";
import { AIProviderIcon } from "../ai-provider-icon";
import { ConfirmedIconButton } from "../confirmed-icon-button";
import { FileTypeIcon } from "../extend/file-system-icons";
import { IconButton } from "../icon-button";
import { ModelMakerIcon } from "../model-maker-icon";
import { ImageWithFallback } from "../image-with-fallback";
import { ImageWaitBloom } from "./image-wait-bloom";
import { isActiveToolPart } from "./tool-call-utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { ToolCapabilityFailure } from "./tool-capability-failure";
import {
  ToolCard,
  ToolCardActions,
  ToolCardEmpty,
  ToolCardHeader,
  ToolCardSection,
} from "./tool-card";
import { ShimmerSweep } from "@/client/components/shimmer-sweep";
import { formatElapsed } from "@/client/lib/format-time";

/**
 * The room the picture takes, held from the moment the tool starts drawing.
 *
 * A frame sized to whatever turned up would resize twice while the reader is
 * watching it: once when the image lands, and again if it turns out it cannot
 * be drawn at all -- and everything below it in the transcript moves each time,
 * for a card whose whole job is to be looked at. So the streaming preview, the
 * finished image and the one that would not load are one box, and only what is
 * inside it changes.
 */
const IMAGE_FRAME = "relative h-80 w-full overflow-hidden";

type GenerateImagePart = Extract<
  SessionMessagePart.ToolPart,
  { type: "tool-generate_image" }
>;

/**
 * An image call's card in its opened step. While the turn runs, the box under
 * the step is the work card (`transcript/work-card.tsx`), not this.
 */
export function ToolGenerateImage({
  id,
  onRetry,
  part,
}: {
  id: ChatId;
  onRetry: (prompt: string) => void;
  part: GenerateImagePart;
}) {
  const showChatFile = useShowChatFile();

  if (!part.input) {
    return <ToolCardEmpty message="The prompt has not arrived yet." />;
  }

  const successOutput =
    part.state === "output-available" && part.output.state === "success"
      ? part.output
      : null;
  const failureOutput =
    part.state === "output-available" && part.output.state === "failure"
      ? part.output
      : null;
  const sourceImageFiles = successOutput?.sourceImages ?? [];

  const primaryFilePath =
    successOutput?.images[0]?.filePath ?? part.input.filePath;
  const primaryModifiedAt = successOutput?.images[0]?.modifiedAt;
  const filename = filenameFromFilePath(primaryFilePath ?? "");
  const prompt = typeof part.input.prompt === "string" ? part.input.prompt : "";

  // While the tool is still running (or yielding preliminary partial frames),
  // show a filling preview square instead of the final image render.
  const isGenerating = isActiveToolPart(part);
  const previewImage = successOutput?.images[0];
  // Prefer the settings actually applied (unsupported ones dropped); fall back
  // to the requested input before the first output arrives or for old outputs.
  const parameterTags = extractParameterTags(
    successOutput?.appliedParameters ?? requestedSettings(part.input),
  );
  // Instrument's image models name the model the API served.
  const ours =
    successOutput?.provider.type === OUR_MODELS.providerType
      ? ourImageModelLabel(successOutput)
      : undefined;
  const modelName = ours?.name ?? resolveImageModelName(successOutput?.modelId);
  const isRouter =
    !ours && isRouterModel({ providerId: successOutput?.modelId ?? "" });
  // A router's pill names the router and the card behind it names what it
  // picked.
  const servedModelName = resolveImageModelName(successOutput?.modelIdServed);

  const openImage = ({ filePath }: { filePath: string }) => {
    showChatFile(filePath);
  };

  return (
    <ToolCard>
      <ToolCardHeader className="flex items-center justify-between">
        {failureOutput ? (
          <p className="text-xs font-medium text-muted-foreground">
            Image generation unavailable
          </p>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <FileTypeIcon
              className="size-3 shrink-0 text-muted-foreground"
              fileName={filename}
            />
            <span className="truncate text-xs font-medium text-muted-foreground">
              {filename}
            </span>
          </div>
        )}

        {successOutput &&
          !isGenerating &&
          primaryFilePath &&
          primaryModifiedAt !== undefined && (
            <ImageActions filePath={primaryFilePath} id={id} />
          )}
      </ToolCardHeader>

      {isGenerating ? (
        <StreamingImagePreview id={id} image={previewImage} />
      ) : (
        successOutput?.images.map((image, index) => (
          <GeneratedImage
            filePath={image.filePath}
            id={id}
            key={index}
            modifiedAt={image.modifiedAt}
            onOpen={openImage}
          />
        ))
      )}

      {!failureOutput && (
        <ToolCardSection collapsedHeight={128}>
          {(modelName || parameterTags.length > 0) && (
            <div className="mb-2 flex flex-wrap gap-1">
              {modelName && (
                <ModelChip
                  chose={isRouter ? servedModelName : undefined}
                  detail={qualityLabel(successOutput?.quality)}
                  displayName={
                    ours ? undefined : successOutput?.provider.displayName
                  }
                  maker={ours ? (ours.maker ?? "") : undefined}
                  name={modelName}
                  providerType={ours ? undefined : successOutput?.provider.type}
                  replacedBy={ours || isRouter ? undefined : servedModelName}
                  setting={ours?.setting}
                />
              )}
              {parameterTags.map(({ label, value }) => (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs"
                  key={label}
                >
                  <span className="text-muted-foreground/60">{label}</span>
                  <span className="font-medium text-foreground/80">
                    {value}
                  </span>
                </span>
              ))}
            </div>
          )}
          {sourceImageFiles.length > 0 ? (
            <div className="flex items-start gap-3">
              <div className="shrink-0">
                <div
                  className={cn(
                    "grid gap-1",
                    sourceImageFiles.length > 1 ? "grid-cols-2" : "grid-cols-1",
                  )}
                >
                  {sourceImageFiles.slice(0, 4).map((file, index) => (
                    <SourceThumbnail
                      filePath={file.filePath}
                      id={id}
                      key={index}
                      modifiedAt={file.modifiedAt}
                      onOpen={openImage}
                    />
                  ))}
                </div>
                <p className="mt-1 text-center text-xs text-muted-foreground">
                  Reference
                </p>
              </div>
              <PromptText prompt={prompt} />
            </div>
          ) : (
            <PromptText prompt={prompt} />
          )}
        </ToolCardSection>
      )}

      {failureOutput && (
        <ToolCapabilityFailure
          capabilityLabel="image generation"
          errorMessage={failureOutput.errorMessage}
          onRetry={onRetry}
          responseBody={failureOutput.responseBody}
          retryMessage={`I added an image generation provider. Retry generating an image with "${prompt}"`}
        />
      )}
    </ToolCard>
  );
}

/**
 * The settings a call asked for: its `aspectRatio`, `quality` and
 * `background`, or the `parameters` object an earlier build's call carried.
 */
function requestedSettings(input: object): unknown {
  if ("parameters" in input) {
    return input.parameters;
  }
  const settings = Object.entries(input).filter(([key]) =>
    ["aspectRatio", "background", "quality"].includes(key),
  );
  return Object.fromEntries(settings);
}

function extractParameterTags(
  parameters: unknown,
): { label: string; value: string }[] {
  if (
    parameters === null ||
    typeof parameters !== "object" ||
    Array.isArray(parameters)
  ) {
    return [];
  }
  return Object.entries(parameters).flatMap(([key, value]) =>
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
      ? [{ label: humanizeParamKey(key), value: String(value) }]
      : [],
  );
}

/**
 * The picture the tool drew, in the room the card has been holding for it.
 *
 * Clickable only while there is something to look at. A file that will not draw
 * is not one the panel can open either, so the frame stops being a control
 * rather than offering a zoom that goes nowhere.
 */
function GeneratedImage({
  filePath,
  id,
  modifiedAt,
  onOpen,
}: {
  filePath: string;
  id: ChatId;
  modifiedAt: number;
  onOpen: (file: { filePath: string; modifiedAt: number }) => void;
}) {
  const filename = filenameFromFilePath(filePath);
  const src = useChatImageSrc(id, filePath, modifiedAt);
  const [undrawableSrc, setUndrawableSrc] = useState<null | string>(null);

  const image = (
    <ImageWithFallback
      alt={filename}
      className="size-full object-contain"
      fallback={
        // Fills the frame rather than sizing itself, and draws no rule of its
        // own: the line above it is the card header's, and a second one on top
        // of it reads as a 2px border under the filename.
        <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted">
          <ImagesIcon className="size-6 text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground">Image not available</p>
        </div>
      }
      filename={filename}
      onError={() => {
        setUndrawableSrc(src);
      }}
      src={src}
    />
  );

  return (
    <div className={IMAGE_FRAME}>
      {undrawableSrc === src ? (
        image
      ) : (
        <button
          className="block size-full cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          onClick={() => {
            onOpen({ filePath, modifiedAt });
          }}
          type="button"
        >
          {image}
        </button>
      )}
    </div>
  );
}

function GeneratingPill() {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, []);

  return (
    <span className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-background/70 px-2 py-0.5 text-[11px] font-medium ring-1 ring-border/50 backdrop-blur-sm">
      <span className="shiny-text">
        Generating
        <ShimmerSweep text="Generating" />
      </span>
      {/* Reassure the user it isn't frozen once it's been a few seconds. */}
      {elapsedMs >= 3000 && (
        <span className="text-[10px] text-muted-foreground/70 tabular-nums">
          {formatElapsed(elapsedMs)}
        </span>
      )}
    </span>
  );
}

function humanizeParamKey(key: string): string {
  const spaced = key
    .replaceAll("_", " ")
    .replaceAll(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return spaced.length > 0
    ? spaced.charAt(0).toUpperCase() + spaced.slice(1)
    : key;
}

function ImageActions({ filePath, id }: { filePath: string; id: ChatId }) {
  const showChatFile = useShowChatFile();

  const handleExpand = () => {
    showChatFile(filePath);
  };

  const hostPath = useHostPaths(id, [filePath])[filePath];

  const handleCopy = async () => {
    if (hostPath) {
      await copyFileToClipboard({ hostPath, isImage: true });
    }
  };

  return (
    <ToolCardActions>
      <IconButton
        className="size-5 shrink-0 p-0.5 text-foreground/50 hover:text-foreground/80"
        icon={ArrowSquareInIcon}
        onClick={handleExpand}
        tooltip="Open"
        variant="ghost"
      />
      <ConfirmedIconButton
        className="size-5 shrink-0 p-0.5 text-foreground/50 hover:text-foreground/80"
        icon={CopyIcon}
        onClick={handleCopy}
        successTooltip="Copied"
        tooltip="Copy image"
        variant="ghost"
      />
    </ToolCardActions>
  );
}

/**
 * The pill naming the model, and the card behind it when a router picked one.
 *
 * Same two shapes as the assistant footer, for the same reason. A router
 * answering with another model is the router working, and the card says what
 * it chose. Any other model answering with something else is a substitution,
 * where both names go in the pill with the requested one struck through and
 * there is nothing left for a card to add. Instrument's image models are named
 * by the model served, and the card under the pill names the setting that
 * chose it.
 */
function ModelChip({
  chose,
  detail,
  displayName,
  maker,
  name,
  providerType,
  replacedBy,
  setting,
}: {
  chose?: string;
  /** A word after the name, set off quieter: the image's quality. */
  detail?: string;
  displayName?: string;
  /** The model's maker, whose mark the pill wears in place of the provider's. */
  maker?: string;
  name: string;
  providerType?: AIProviderType;
  replacedBy?: string;
  /** Instrument's image model setting that chose the model, such as Auto. */
  setting?: string;
}) {
  const pill = (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
      {maker !== undefined && (
        <ModelMakerIcon author={maker} className="size-3 shrink-0 opacity-70" />
      )}
      {providerType && (
        <AIProviderIcon
          className="size-3 shrink-0 opacity-70"
          displayName={displayName}
          showTooltip={!chose}
          type={providerType}
        />
      )}
      <span className="font-medium text-foreground/80">
        {replacedBy ? (
          <>
            <span className="text-muted-foreground/50 line-through">
              {name}
            </span>{" "}
            {replacedBy}
          </>
        ) : (
          name
        )}
        {detail && (
          <span className="font-normal text-muted-foreground">{` · ${detail}`}</span>
        )}
      </span>
    </span>
  );

  if (setting) {
    // Under the pill, so it stays off the picture.
    return (
      <Tooltip>
        <TooltipTrigger asChild>{pill}</TooltipTrigger>
        <TooltipContent align="start" className="p-3 text-xs" side="bottom">
          <div className="flex items-baseline justify-between gap-6">
            <span className="flex items-center gap-1.5 opacity-80">
              <AIProviderIcon
                className="size-3.5 shrink-0"
                type={OUR_MODELS.providerType}
              />
              <span>Image model</span>
            </span>
            <span className="truncate font-medium">{setting}</span>
          </div>
        </TooltipContent>
      </Tooltip>
    );
  }

  if (!chose) {
    return pill;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{pill}</TooltipTrigger>
      <TooltipContent align="start" className="p-3 text-xs" side="top">
        <div className="flex items-baseline justify-between gap-6">
          <span className="flex items-center gap-1.5 opacity-80">
            {providerType && (
              <AIProviderIcon
                className="size-3.5 shrink-0"
                type={providerType}
              />
            )}
            <span>{`${name} chose:`}</span>
          </span>
          <span className="truncate font-medium">{chose}</span>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function PreviewSkeleton() {
  return (
    <div className="flex size-full animate-pulse items-center justify-center bg-muted">
      <ImagesIcon className="size-6 text-muted-foreground/40" />
    </div>
  );
}

// A quiet quote glyph marks the text as the generation prompt without a
// technical label.
function PromptText({ prompt }: { prompt: string }) {
  return (
    <div className="flex items-start gap-1.5">
      <QuotesIcon
        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/40"
        weight="fill"
      />
      <p className="text-sm text-muted-foreground">{prompt}</p>
    </div>
  );
}

/** An image's quality as the card says it: "Low", "Medium". */
function qualityLabel(quality: string | undefined) {
  return quality
    ? quality.charAt(0).toUpperCase() + quality.slice(1)
    : undefined;
}

function resolveImageModelName(
  modelId: string | undefined,
): string | undefined {
  return modelId ? modelDisplayName(modelId) : undefined;
}

/** One of the images the prompt was drawn from, in the reference strip. */
function SourceThumbnail({
  filePath,
  id,
  modifiedAt,
  onOpen,
}: {
  filePath: string;
  id: ChatId;
  modifiedAt: number;
  onOpen: (file: { filePath: string; modifiedAt: number }) => void;
}) {
  const filename = filenameFromFilePath(filePath);
  const src = useChatImageSrc(id, filePath, modifiedAt);
  const [undrawableSrc, setUndrawableSrc] = useState<null | string>(null);

  const image = (
    <ImageWithFallback
      alt={filename}
      className="max-h-14 w-auto rounded-md object-contain"
      fallback={
        // The height the thumbnail draws at, so a strip with one reference
        // missing sits level with one where they all arrived.
        <div className="flex size-14 items-center justify-center rounded-md bg-muted">
          <ImagesIcon className="size-5 text-muted-foreground/50" />
        </div>
      }
      filename={filename}
      onError={() => {
        setUndrawableSrc(src);
      }}
      src={src}
    />
  );

  if (undrawableSrc === src) {
    return image;
  }

  return (
    <button
      className="block cursor-zoom-in rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      onClick={() => {
        onOpen({ filePath, modifiedAt });
      }}
      type="button"
    >
      {image}
    </button>
  );
}

function StreamingImagePreview({
  id,
  image,
}: {
  id: ChatId;
  image?: { filePath: string; modifiedAt: number };
}) {
  const src = useChatImageSrc(id, image?.filePath, image?.modifiedAt);
  return (
    <div className={IMAGE_FRAME}>
      {image && src ? (
        <ImageWithFallback
          alt="Generating preview"
          className="size-full object-contain"
          fallback={<PreviewSkeleton />}
          filename={filenameFromFilePath(image.filePath)}
          src={src}
        />
      ) : (
        <ImageWaitBloom fallback={<PreviewSkeleton />} />
      )}

      {/* Over a partial frame, a faint edge glow that breathes to signal the
          image is still coming, without motion competing with the frame. */}
      {image && src && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 animate-pulse"
          style={{
            boxShadow:
              "inset 0 0 26px -4px color-mix(in srgb, var(--ring) 60%, transparent)",
          }}
        />
      )}

      <GeneratingPill />
    </div>
  );
}

/**
 * Where an image the task named is read from: its place on the computer,
 * versioned by the mtime the tool reported. "" until the place is known,
 * which the image draws as not yet arrived.
 */
function useChatImageSrc(
  id: ChatId,
  filePath: string | undefined,
  modifiedAt: number | undefined,
) {
  const hostPath = useHostPaths(id, filePath === undefined ? [] : [filePath])[
    filePath ?? ""
  ];
  return hostPath ? getComputerFileUrl({ hostPath, version: modifiedAt }) : "";
}
