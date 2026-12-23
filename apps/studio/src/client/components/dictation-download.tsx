import { openLogin } from "@/client/atoms/login-modal";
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
  DICTATION_MODEL_MB,
  type DictationModelStatus,
} from "@/shared/dictation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef } from "react";

/** Where the download for dictating on this computer stands, kept current. */
export function useDictationModel(): DictationModelStatus | undefined {
  return useQuery(
    rpcClient.dictation.here.live.model.experimental_liveOptions(),
  ).data;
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
    cancel: () => {
      cancel.mutate(undefined);
    },
    download: () => {
      download.mutate(undefined);
    },
  };
}

export const DOWNLOAD_LABEL = `Download (${DICTATION_MODEL_MB} MB)`;

/** What a stopped download says, at the microphone and in Settings. */
export function stoppedWords(
  status: Extract<DictationModelStatus, { kind: "stopped" }>,
): { line: string; title: string } {
  return status.reason === "space"
    ? {
        line: `Free up ${status.needsMb} MB, then try again.`,
        title: "Not enough space for dictation",
      }
    : {
        line: "Check your connection, then try again.",
        title: "Couldn’t finish the download",
      };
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
  const status = useDictationModel();
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) {
          offer.close();
        }
      }}
      open={offer.isOpen && status !== undefined && status.kind !== "ready"}
    >
      <PopoverAnchor asChild>{children}</PopoverAnchor>
      <PopoverContent align="end" className="w-80" side="top" sideOffset={8}>
        {status && <DownloadState offer={offer} status={status} />}
      </PopoverContent>
    </Popover>
  );
}

function DownloadState({
  offer,
  status,
}: {
  offer: Dictation["download"];
  status: DictationModelStatus;
}) {
  const { cancel, download } = useDictationDownload();
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const cancelAndClose = () => {
    cancel();
    offer.close();
  };
  switch (status.kind) {
    case "absent": {
      const isSignedOut = hasToken === false;
      return (
        <DownloadWords
          line={`Dictate in English without ${isSignedOut ? "an account" : "a connection"}. Your recordings stay on this computer.`}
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
              download();
            }}
            size="sm"
            variant="brand"
          >
            {DOWNLOAD_LABEL}
          </Button>
        </DownloadWords>
      );
    }
    case "downloading": {
      return (
        <DownloadWords
          line={`${status.receivedMb} of ${DICTATION_MODEL_MB} MB`}
          meter={
            <Progress
              aria-label="Downloading dictation"
              className="mt-3 h-1.5"
              value={(status.receivedMb / DICTATION_MODEL_MB) * 100}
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
          {status.reason === "connection" && (
            <Button onClick={cancelAndClose} size="sm" variant="ghost-muted">
              Cancel
            </Button>
          )}
          <Button onClick={download} size="sm" variant="outline">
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

/** Says once that dictation is ready, since the person has likely moved on. */
export function DictationReadyToast() {
  const kind = useDictationModel()?.kind;
  const before = useRef(kind);
  useEffect(() => {
    if (before.current === "downloading" && kind === "ready") {
      toast.success("Dictation is ready", { id: "dictation-ready" });
    }
    before.current = kind;
  }, [kind]);
  return null;
}
