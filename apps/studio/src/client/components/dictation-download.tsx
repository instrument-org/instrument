import { openLogin } from "@/client/atoms/login-modal";
import { openSettings } from "@/client/atoms/settings-modal";
import { InstrumentLead } from "@/client/components/toast-brand-leads";
import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import { Progress } from "@/client/components/ui/progress";
import { Label } from "@/client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/client/components/ui/select";
import { type Dictation } from "@/client/hooks/use-dictation";
import { toast } from "@/client/lib/toast";
import { downloadLine } from "@/client/lib/update-progress";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  DICTATION_LANGUAGES,
  type DictationLanguage,
  DictationLanguageSchema,
  dictationModelFor,
  dictationModelMb,
  type DictationModelStatus,
  type DictationTrouble,
  offeredLanguage,
} from "@/shared/dictation";
import {
  SPEECH_MODEL_IDS,
  type SpeechModelId,
} from "@instrument-org/workspace/speech-model";
import { APP_NAME } from "@instrument-org/shared";
import { safe } from "@orpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
} from "react";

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

const DOWNLOADING = "Downloading dictation";

type Downloading = Extract<DictationModelStatus, { kind: "downloading" }>;

/** How far along a download is: its bar's percent, and the line an update's download has too. */
export function downloadProgress(
  status: Downloading,
  mb: number,
): { line: string; percent: number } {
  const { receivedMb, speed, waiting } = status;
  return {
    line: downloadLine({
      progress: { total: mb * 1e6, transferred: receivedMb * 1e6 },
      speed,
      waiting,
    }),
    percent: (receivedMb / mb) * 100,
  };
}

/** A download's bar, gray while it waits for the network. */
export function DownloadBar({
  className,
  mb,
  status,
}: {
  className?: string;
  mb: number;
  status: Downloading;
}) {
  return (
    <Progress
      aria-label={DOWNLOADING}
      className={cn(
        "h-1.5",
        status.waiting &&
          "[&>[data-slot=progress-indicator]]:bg-muted-foreground/40",
        className,
      )}
      value={downloadProgress(status, mb).percent}
    />
  );
}

/** The download started at this window's microphone, which its toast follows. */
let followed: SpeechModelId | undefined;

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

/**
 * The popover at the microphone: it offers the download and follows it, and
 * offers the account where this computer reads recordings badly.
 */
export function DictationPopover({
  children,
  dictation: { accountOffer, download: offer },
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
  const { trouble } = accountOffer;
  if (trouble) {
    return (
      <Popover
        onOpenChange={(open) => {
          if (!open) {
            accountOffer.close();
          }
        }}
        open
      >
        <PopoverAnchor asChild>{children}</PopoverAnchor>
        {/* It comes up by itself, over a box someone may be typing in: the
            keyboard stays there, and coming back to the window doesn't close it. */}
        <PopoverContent
          align="end"
          className="w-85"
          onFocusOutside={(event) => {
            event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
          }}
          side="top"
          sideOffset={8}
        >
          <AccountOffer close={accountOffer.close} trouble={trouble} />
        </PopoverContent>
      </Popover>
    );
  }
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

/**
 * Whether dictation goes to the account where this computer could read it
 * too, and the way to change it. Picked signed out, the account is used once
 * the person has signed in.
 */
export function useDictationAccount() {
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const setUsesAccount = useMutation(
    rpcClient.dictation.setUsesAccount.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change dictation", { cause: error });
      },
    }),
  );
  const isSignedOut = hasToken === false;
  return {
    isSignedOut,
    setUsesAccount: (on: boolean) => {
      if (on && isSignedOut) {
        openLogin({ instrumentOnly: true, reason: "dictation" }, () => {
          setUsesAccount.mutate({ on });
        });
      } else {
        setUsesAccount.mutate({ on });
      }
    },
    usesAccount: preferences?.dictationUsesAccount === true && !isSignedOut,
  };
}

/** How long the account's offer is up before it counts as one the person saw. */
const SEEN_MS = 1000;

function AccountOffer({
  close,
  trouble,
}: {
  close: () => void;
  trouble: DictationTrouble;
}) {
  const { isSignedOut, setUsesAccount } = useDictationAccount();
  useEffect(() => {
    const timer = setTimeout(() => {
      void safe(rpcClient.dictation.here.accountOfferShown.call());
    }, SEEN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  const answer = (on: boolean) => {
    close();
    setUsesAccount(on);
  };
  const isSlow = trouble === "slow";
  const way = isSignedOut
    ? `Sign in to ${APP_NAME}`
    : `Use your ${APP_NAME} account`;
  return (
    <PopoverWords
      line={`${way} ${isSlow ? "for faster dictation" : "to dictate"}. Your recordings will be uploaded to be transcribed.`}
      title={
        isSlow
          ? "Dictation is slow on this computer"
          : "Dictation isn’t working on this computer"
      }
    >
      <Button
        onClick={() => {
          answer(false);
        }}
        size="sm"
        variant="ghost-muted"
      >
        Not now
      </Button>
      <Button
        onClick={() => {
          answer(true);
        }}
        size="sm"
        variant="brand"
      >
        {isSignedOut ? "Sign in" : "Use my account"}
      </Button>
    </PopoverWords>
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
        <PopoverWords
          detail={<OfferedLanguage language={language} />}
          line={`Dictate without ${isSignedOut ? "an account" : "a connection"}. Your recordings stay on this computer.`}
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
              offer.close();
              followed = model;
              download(model);
            }}
            size="sm"
            variant="brand"
          >
            {downloadLabel(mb)}
          </Button>
        </PopoverWords>
      );
    }
    case "downloading": {
      return (
        <PopoverWords
          detail={<DownloadBar className="mt-3" mb={mb} status={status} />}
          line={downloadProgress(status, mb).line}
          title={DOWNLOADING}
        >
          <Button onClick={cancelAndClose} size="sm" variant="outline">
            Cancel
          </Button>
        </PopoverWords>
      );
    }
    case "ready": {
      return null;
    }
    case "stopped": {
      return (
        <PopoverWords {...stoppedWords(status)}>
          <Button onClick={cancelAndClose} size="sm" variant="ghost-muted">
            Cancel
          </Button>
          <Button
            onClick={() => {
              download(model);
            }}
            size="sm"
            variant="outline"
          >
            Try again
          </Button>
        </PopoverWords>
      );
    }
  }
}

const AUTO_DETECT = "auto-detect";

/**
 * The language the download is for, and the way to change it, which is the
 * language setting itself. It lists what this computer can read, and
 * Auto-detect only where picking it wouldn't come back as the computer's own
 * language.
 */
function OfferedLanguage({
  language,
}: {
  language: DictationLanguage | undefined;
}) {
  const id = useId();
  const { data: state } = useQuery(
    rpcClient.dictation.here.live.state.experimental_liveOptions(),
  );
  const setLanguage = useMutation(
    rpcClient.dictation.setLanguage.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the language", { cause: error });
      },
    }),
  );
  if (!state) {
    return null;
  }
  const canDetect =
    offeredLanguage({ language: undefined, ...state }) === undefined;
  const options = [
    ...(canDetect
      ? [{ language: undefined, name: "Auto-detect", value: AUTO_DETECT }]
      : []),
    ...DICTATION_LANGUAGES.map(({ code, name }) => ({
      language: code,
      name,
      value: code,
    })),
  ].filter(
    (option) =>
      state.models[dictationModelFor(option.language)].kind !== "unavailable",
  );
  const value = language ?? AUTO_DETECT;
  return (
    <div className="mt-3 flex items-center justify-between gap-2">
      <Label className="text-[13px]" htmlFor={id}>
        Language
      </Label>
      {/* Never disabled while a pick is saved: that would send the keyboard out
          of the popover. */}
      <Select
        onValueChange={(picked) => {
          const parsed = DictationLanguageSchema.safeParse(picked);
          setLanguage.mutate({
            language: parsed.success ? parsed.data : undefined,
          });
        }}
        value={value}
      >
        <SelectTrigger id={id} size="sm">
          {options.find((option) => option.value === value)?.name}
        </SelectTrigger>
        <SelectContent align="end" position="popper">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function PopoverWords({
  children,
  detail,
  line,
  title,
}: {
  children: ReactNode;
  detail?: ReactNode;
  line: string;
  title: string;
}) {
  return (
    <>
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground tabular-nums">
        {line}
      </p>
      {detail}
      <div className="mt-3 flex justify-end gap-2">{children}</div>
    </>
  );
}

const TOAST_ID = "dictation-download";

/**
 * Follows a download started at this window's microphone, as an update's is.
 * In every window it says once that dictation is ready, since the person has
 * likely moved on, and in which language: a download can pick the computer's
 * for someone who had picked none.
 */
export function DictationDownloadToast() {
  const models = useDictationModels();
  const { cancel, download } = useDictationDownload();
  const isShown = useRef(false);
  const follow = useEffectEvent(
    (model: SpeechModelId, status: DictationModelStatus) => {
      switch (status.kind) {
        case "absent":
        case "unavailable": {
          // Absent until the download begins, and again once it is canceled.
          if (isShown.current) {
            isShown.current = false;
            followed = undefined;
            toast.dismiss(TOAST_ID);
          }
          return;
        }
        case "downloading": {
          const { line, percent } = downloadProgress(
            status,
            dictationModelMb(model),
          );
          isShown.current = true;
          toast.loading(DOWNLOADING, {
            action: {
              label: "Cancel",
              onClick: () => {
                isShown.current = false;
                followed = undefined;
                cancel(model);
              },
            },
            description: undefined,
            id: TOAST_ID,
            lead: <InstrumentLead />,
            line,
            progress: percent,
          });
          return;
        }
        case "ready": {
          isShown.current = false;
          followed = undefined;
          return;
        }
        case "stopped": {
          isShown.current = false;
          followed = undefined;
          const { line, title } = stoppedWords(status);
          toast.error(title, {
            action: {
              label: "Try again",
              onClick: (event) => {
                // Stays until the download shows in it.
                event.preventDefault();
                followed = model;
                download(model);
              },
            },
            description: line,
            id: TOAST_ID,
            // Its red mark takes the lead's place.
            lead: undefined,
            line: undefined,
            progress: undefined,
          });
          return;
        }
      }
    },
  );
  useEffect(() => {
    if (followed !== undefined && models) {
      follow(followed, models[followed]);
    }
  }, [models]);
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
        description: undefined,
        id: TOAST_ID,
        lead: <InstrumentLead />,
        line: undefined,
        progress: undefined,
      },
    );
  }, [models, offered]);
  return null;
}
