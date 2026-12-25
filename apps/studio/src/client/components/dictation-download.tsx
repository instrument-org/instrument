import { openLogin } from "@/client/atoms/login-modal";
import { openSettings } from "@/client/atoms/settings-modal";
import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import { Progress } from "@/client/components/ui/progress";
import { type Dictation } from "@/client/hooks/use-dictation";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import {
  DICTATION_LANGUAGES,
  type DictationLanguage,
  dictationModelFor,
  dictationModelMb,
  type DictationModelStatus,
  offeredLanguage,
} from "@/shared/dictation";
import {
  SPEECH_MODEL_IDS,
  type SpeechModelId,
} from "@instrument-org/workspace/speech-model";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";

/** Where the downloads for dictating on this computer stand, kept current. */
export function useDictationModels() {
  return useQuery(
    rpcClient.dictation.here.live.state.experimental_liveOptions(),
  ).data?.models;
}

/** The download for the language dictation is set to, and where it stands. */
export type OfferedDownload = {
  /** None is Auto-detect. */
  language: DictationLanguage | undefined;
  mb: number;
  model: SpeechModelId;
  status: Exclude<DictationModelStatus, { kind: "unavailable" }>;
};

/** None where this computer can't use the one for that language. */
export function useOfferedDownload(): OfferedDownload | undefined {
  const { data: state } = useQuery(
    rpcClient.dictation.here.live.state.experimental_liveOptions(),
  );
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  if (!state || !preferences) {
    return undefined;
  }
  const language = offeredLanguage({
    language: preferences.dictationLanguage,
    ...state,
  });
  const model = dictationModelFor(language);
  const status = state.models[model];
  return status.kind === "unavailable"
    ? undefined
    : { language, mb: dictationModelMb(model), model, status };
}

/** "Dictate in French", or "Dictate" alone for Auto-detect. */
export function dictateIn(language: DictationLanguage | undefined): string {
  return `Dictate${inLanguage(language)}`;
}

function inLanguage(language: DictationLanguage | undefined): string {
  if (language === undefined) {
    return "";
  }
  return language === "multi"
    ? " in several languages"
    : ` in ${DICTATION_LANGUAGES.find(({ code }) => code === language)?.name ?? language}`;
}

/** The download's own buttons, wherever it is shown. */
export function useDictationDownload() {
  const download = useMutation(
    rpcClient.dictation.here.download.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t download dictation", { cause: error });
      },
    }),
  );
  const cancel = useMutation(
    rpcClient.dictation.here.cancelDownload.mutationOptions(),
  );
  return {
    cancel: (model: SpeechModelId) => {
      cancel.mutate({ model });
    },
    download: (model: SpeechModelId) => {
      download.mutate({ model });
    },
  };
}

export const downloadLabel = (mb: number) => `Download (${mb} MB)`;

/** What a stopped download says, at the microphone and in Settings. */
export function stoppedWords(
  status: Extract<DictationModelStatus, { kind: "stopped" }>,
): { line: string; title: string } {
  switch (status.reason) {
    case "interrupted": {
      return {
        line: "Check your connection, then try again.",
        title: "Download interrupted",
      };
    }
    case "space": {
      return {
        line: `Free up ${status.needsMb} MB, then try again.`,
        title: "Not enough space for dictation",
      };
    }
    case "unfinished": {
      return {
        line: "Try again to pick up where it left off.",
        title: "Download didn’t finish",
      };
    }
  }
}

/** The popover at the microphone that offers the download and follows it. */
export function DictationDownloadPopover({
  children,
  dictation: { download: offer },
}: {
  /** The microphone, which it stands over. */
  children: ReactNode;
  dictation: Dictation;
}) {
  const offered = useOfferedDownload();
  const isAnswered = offer.isOpen && offered?.status.kind === "ready";
  const close = useEffectEvent(() => {
    offer.close();
  });
  // Left open, it would come up by itself once there is something to offer again.
  useEffect(() => {
    if (isAnswered) {
      close();
    }
  }, [isAnswered]);
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) {
          offer.close();
        }
      }}
      open={
        offer.isOpen && offered !== undefined && offered.status.kind !== "ready"
      }
    >
      <PopoverAnchor asChild>{children}</PopoverAnchor>
      <PopoverContent align="end" className="w-80" side="top" sideOffset={8}>
        {offered && <DownloadState offer={offer} offered={offered} />}
      </PopoverContent>
    </Popover>
  );
}

function DownloadState({
  offer,
  offered: { language, mb, model, status },
}: {
  offer: Dictation["download"];
  offered: OfferedDownload;
}) {
  const { cancel, download } = useDictationDownload();
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const cancelAndClose = () => {
    cancel(model);
    offer.close();
  };
  switch (status.kind) {
    case "absent": {
      const isSignedOut = hasToken === false;
      return (
        <DownloadWords
          line={`${dictateIn(language)} without ${isSignedOut ? "an account" : "a connection"}. Your recordings stay on this computer.`}
          title="Download dictation"
        >
          <Button
            onClick={() => {
              if (isSignedOut) {
                offer.close();
                openLogin({ instrumentOnly: true, reason: "dictation" });
              } else {
                offer.notNow();
              }
            }}
            size="sm"
            variant="ghost-muted"
          >
            {isSignedOut ? "Sign in instead" : "Not now"}
          </Button>
          <Button
            onClick={() => {
              offer.onDownload();
              download(model);
            }}
            size="sm"
            variant="brand"
          >
            {downloadLabel(mb)}
          </Button>
        </DownloadWords>
      );
    }
    case "downloading": {
      return (
        <DownloadWords
          line={`${status.receivedMb} of ${mb} MB`}
          meter={
            <Progress
              aria-label="Downloading dictation"
              className="mt-3 h-1.5"
              value={(status.receivedMb / mb) * 100}
            />
          }
          title="Downloading dictation"
        >
          <Button onClick={cancelAndClose} size="sm" variant="outline">
            Cancel
          </Button>
        </DownloadWords>
      );
    }
    case "ready": {
      return null;
    }
    case "stopped": {
      return (
        <DownloadWords {...stoppedWords(status)}>
          {status.reason !== "space" && (
            <Button onClick={cancelAndClose} size="sm" variant="ghost-muted">
              Cancel
            </Button>
          )}
          <Button
            onClick={() => {
              download(model);
            }}
            size="sm"
            variant="outline"
          >
            Try again
          </Button>
        </DownloadWords>
      );
    }
  }
}

function DownloadWords({
  children,
  line,
  meter,
  title,
}: {
  children: ReactNode;
  line: string;
  meter?: ReactNode;
  title: string;
}) {
  return (
    <>
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground tabular-nums">
        {line}
      </p>
      {meter}
      <div className="mt-3 flex justify-end gap-2">{children}</div>
    </>
  );
}

/**
 * Says once that dictation is ready, since the person has likely moved on, and
 * in which language: a download can pick the computer's for someone who had
 * picked none.
 */
export function DictationReadyToast() {
  const models = useDictationModels();
  const offered = useOfferedDownload();
  const before = useRef({ models, offered });
  useEffect(() => {
    const was = before.current;
    before.current = { models, offered };
    const ready = SPEECH_MODEL_IDS.find(
      (id) =>
        was.models?.[id].kind === "downloading" &&
        models?.[id].kind === "ready",
    );
    if (ready === undefined) {
      return;
    }
    const isForLanguage = was.offered?.model === ready;
    toast.success(
      `Dictation${isForLanguage ? inLanguage(was.offered?.language) : ""} is ready`,
      {
        action: {
          label: "Change language",
          onClick: () => {
            openSettings({ setting: "dictation-language", tab: "General" });
          },
        },
        id: "dictation-ready",
      },
    );
  }, [models, offered]);
  return null;
}
