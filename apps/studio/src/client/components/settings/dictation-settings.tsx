import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  dictateIn,
  DownloadBar,
  downloadLabel,
  downloadProgress,
  type OfferedDownload,
  stoppedWords,
  useDictationAccount,
  useDictationDownload,
  useDictationModels,
  useOfferedDownload,
} from "@/client/components/dictation-download";
import { Button } from "@/client/components/ui/button";
import {
  SettingsCard,
  SettingsRow,
  SettingsSwitchRow,
} from "@/client/components/settings/settings-layout";
import { Label } from "@/client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
} from "@/client/components/ui/select";
import { Switch } from "@/client/components/ui/switch";
import { StateArrival } from "@/client/components/state-arrival";
import {
  microphoneName,
  microphoneNames,
  pickableInputs,
  resolveMicrophone,
} from "@/shared/dictation-microphone";
import { toast } from "@/client/lib/toast";
import { isMacOS, osConventions } from "@/client/lib/utils";
import { type RPCOutput } from "@/client/rpc/client";
import { rpcClient } from "@/client/rpc/client";
import {
  DICTATION_LANGUAGES,
  DictationLanguageSchema,
  dictationModelMb,
  dictationPlace,
} from "@/shared/dictation";
import { APP_NAME } from "@instrument-org/shared";
import {
  SPEECH_MODEL_IDS,
  type SpeechModelId,
} from "@instrument-org/workspace/speech-model";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect } from "react";

const SYSTEM_DEFAULT = "system-default";
const AUTO_DETECT = "auto-detect";

/**
 * The microphones the system lists right now, kept current as they come and
 * go; undefined until the first list is in.
 */
function useInputDevices() {
  const devices = useQuery({
    queryFn: async () =>
      (await navigator.mediaDevices.enumerateDevices())
        .filter((device) => device.kind === "audioinput")
        .map(({ deviceId, label }) => ({ deviceId, label })),
    queryKey: ["dictation", "input-devices"],
  });
  const { refetch } = devices;
  useEffect(() => {
    const onChange = () => {
      void refetch();
    };
    navigator.mediaDevices.addEventListener("devicechange", onChange);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", onChange);
    };
  }, [refetch]);
  return devices.data;
}

/**
 * Dictation's settings. Until the system lets the app use the microphone, a
 * row that asks for it takes the place of the microphone list, which has no
 * names to show before then anyway. The answer is read again whenever the
 * window takes focus, which is when someone comes back from the system's
 * settings, and the settings settle in once it changes.
 */
export function DictationSettings() {
  const access = useQuery(rpcClient.dictation.access.status.queryOptions());
  const { data: windowFocusChanged } = useQuery(
    rpcClient.utils.events.windowFocusChanged.experimental_liveOptions(),
  );
  const { refetch } = access;
  useEffect(() => {
    void refetch();
  }, [windowFocusChanged, refetch]);
  const status = access.data;
  const gate =
    status === "not-determined" ||
    status === "denied" ||
    status === "restricted" ||
    status === "reopen"
      ? status
      : undefined;
  return (
    <StateArrival
      className="rounded-xl"
      state={status === undefined ? undefined : (gate ?? "allowed")}
    >
      <DictationChoices
        microphoneAccess={
          gate && (
            <MicrophoneAccessRow
              onAnswered={() => {
                void refetch();
              }}
              state={gate}
            />
          )
        }
      />
    </StateArrival>
  );
}

/** Which microphone dictation records from, which language it listens for, and its sounds. */
function DictationChoices({
  microphoneAccess,
}: {
  /** Takes the place of the microphone list. */
  microphoneAccess: ReactNode;
}) {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const setMicrophone = useMutation(
    rpcClient.dictation.setMicrophone.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the microphone", { cause: error });
      },
    }),
  );
  const setLanguage = useMutation(
    rpcClient.dictation.setLanguage.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the language", { cause: error });
      },
    }),
  );

  const setSounds = useMutation(
    rpcClient.dictation.setSounds.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change dictation sounds", { cause: error });
      },
    }),
  );

  const devices = useInputDevices();
  const inputs = pickableInputs(devices ?? []);
  const names = microphoneNames(inputs);
  const chosen = preferences?.dictationMicrophone;
  // Until the system lists its devices, the one picked is taken as there, so
  // opening Settings doesn't flash it as disconnected.
  const resolved = devices
    ? resolveMicrophone(chosen, devices)
    : { deviceId: chosen?.deviceId, missing: false };
  const microphoneValue = chosen
    ? (resolved.deviceId ?? chosen.deviceId)
    : SYSTEM_DEFAULT;
  const microphoneLabel = chosen
    ? (resolved.deviceId && names.get(resolved.deviceId)) ||
      microphoneName(chosen.label)
    : "System default";
  const language = preferences?.dictationLanguage;
  const models = useDictationModels();
  const { usesAccount } = useDictationAccount();
  const options = [
    { language: undefined, name: "Auto-detect", value: AUTO_DETECT },
    ...DICTATION_LANGUAGES.map(({ code, name }) => ({
      language: code,
      name,
      value: code,
    })),
  ].map((option) => ({
    ...option,
    place: dictationPlace({ language: option.language, models, usesAccount }),
  }));
  const optionsHere = options.filter(({ place }) => place === "here");
  const optionsByAccount = options.filter(({ place }) => place === "account");
  const languageLabel =
    DICTATION_LANGUAGES.find((option) => option.code === language)?.name ??
    "Auto-detect";

  return (
    <SettingsCard>
      <DictationHereRows />
      {microphoneAccess ?? (
        <SettingsRow
          description={
            resolved.missing && chosen
              ? `“${microphoneName(chosen.label)}” isn’t connected, so dictation uses the system default for now.`
              : undefined
          }
          title={<Label htmlFor="dictation-microphone">Microphone</Label>}
          {...settingAnchor("dictation-microphone")}
        >
          <Select
            disabled={setMicrophone.isPending}
            onValueChange={(value) => {
              const input = inputs.find((item) => item.deviceId === value);
              setMicrophone.mutate({ microphone: input });
            }}
            value={microphoneValue}
          >
            <SelectTrigger
              className="max-w-56 min-w-0"
              id="dictation-microphone"
              size="sm"
            >
              <span className="truncate">{microphoneLabel}</span>
            </SelectTrigger>
            <SelectContent align="end" position="popper">
              <SelectItem value={SYSTEM_DEFAULT}>System default</SelectItem>
              {inputs.map((input) => (
                <SelectItem key={input.deviceId} value={input.deviceId}>
                  {names.get(input.deviceId) || "Microphone"}
                </SelectItem>
              ))}
              {chosen && resolved.missing && (
                <SelectItem disabled value={chosen.deviceId}>
                  {microphoneName(chosen.label)} (not connected)
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        </SettingsRow>
      )}

      <SettingsRow
        title={<Label htmlFor="dictation-language">Language</Label>}
        {...settingAnchor("dictation-language")}
      >
        <Select
          disabled={setLanguage.isPending}
          onValueChange={(value) => {
            const picked = DictationLanguageSchema.safeParse(value);
            setLanguage.mutate({
              language: picked.success ? picked.data : undefined,
            });
          }}
          value={language ?? AUTO_DETECT}
        >
          <SelectTrigger id="dictation-language" size="sm">
            {languageLabel}
          </SelectTrigger>
          <SelectContent align="end" position="popper">
            {optionsHere.length > 0 && (
              <SelectGroup>
                <SelectLabel>On this computer</SelectLabel>
                {optionsHere.map(({ name, value }) => (
                  <SelectItem key={value} value={value}>
                    {name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {optionsHere.length > 0 && optionsByAccount.length > 0 && (
              <SelectSeparator />
            )}
            {optionsByAccount.length > 0 && (
              <SelectGroup>
                {optionsHere.length > 0 && (
                  <SelectLabel>With your {APP_NAME} account</SelectLabel>
                )}
                {optionsByAccount.map(({ name, value }) => (
                  <SelectItem key={value} value={value}>
                    {name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsSwitchRow
        title="Start and stop sounds"
        {...settingAnchor("dictation-sounds")}
      >
        <Switch
          checked={preferences?.dictationSounds ?? true}
          disabled={setSounds.isPending}
          onCheckedChange={(on) => {
            setSounds.mutate({ on });
          }}
        />
      </SettingsSwitchRow>
    </SettingsCard>
  );
}

/** What a download is called once another is the one for the language picked. */
const MODEL_TITLES: Record<SpeechModelId, string> = {
  english: "Dictation in English",
  european: "Dictation in European languages",
  hindi: "Dictation in Hindi",
  multilingual: "Dictation in other languages",
};

/**
 * The download for the language dictation is set to, and under it any other
 * that takes up room on this computer.
 */
function DictationHereRows() {
  const offered = useOfferedDownload();
  const models = useDictationModels();
  const { data: runs } = useQuery(
    rpcClient.dictation.here.runs.queryOptions({
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  return (
    <>
      {offered?.status.kind === "ready" && <TranscribeWithRow />}
      {offered && (runs === true || offered.status.kind === "ready") && (
        <DownloadRow
          {...offered}
          anchor={settingAnchor("dictation-here")}
          title="Dictation on this computer"
        />
      )}
      {SPEECH_MODEL_IDS.map((id) => {
        const status = models?.[id];
        return status === undefined ||
          status.kind === "absent" ||
          status.kind === "unavailable" ||
          id === offered?.model ? null : (
          <DownloadRow
            key={id}
            language={undefined}
            mb={dictationModelMb(id)}
            model={id}
            status={status}
            title={MODEL_TITLES[id]}
          />
        );
      })}
    </>
  );
}

/** Whether this computer or the account reads what this computer can. */
function TranscribeWithRow() {
  const { setUsesAccount, usesAccount } = useDictationAccount();
  const thisComputer = "This computer";
  const account = `${APP_NAME} account`;
  return (
    <SettingsRow
      description={
        usesAccount
          ? "Your recordings are uploaded to be transcribed."
          : "Your recordings stay on this computer."
      }
      title={<Label htmlFor="dictation-transcribe-with">Transcribe with</Label>}
      {...settingAnchor("dictation-transcribe-with")}
    >
      <Select
        onValueChange={(value) => {
          setUsesAccount(value === "account");
        }}
        value={usesAccount ? "account" : "here"}
      >
        <SelectTrigger id="dictation-transcribe-with" size="sm">
          {usesAccount ? account : thisComputer}
        </SelectTrigger>
        <SelectContent align="end" position="popper">
          <SelectItem value="here">{thisComputer}</SelectItem>
          <SelectItem value="account">{account}</SelectItem>
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}

function RemoveButton({ model }: { model: SpeechModelId }) {
  const remove = useMutation(
    rpcClient.dictation.here.remove.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t remove dictation", { cause: error });
      },
    }),
  );
  return (
    <Button
      onClick={() => {
        remove.mutate({ model });
      }}
      size="sm"
      variant="outline"
    >
      Remove
    </Button>
  );
}

/** One download for dictating on this computer: getting it, how far along it is, and removing it. */
function DownloadRow({
  anchor,
  language,
  mb,
  model,
  status,
  title: rowTitle,
}: OfferedDownload & {
  anchor?: ReturnType<typeof settingAnchor>;
  title: string;
}) {
  const { cancel, download } = useDictationDownload();
  const cancelButton = (
    <Button
      onClick={() => {
        cancel(model);
      }}
      size="sm"
      variant="outline"
    >
      Cancel
    </Button>
  );
  const { control, description } = (() => {
    switch (status.kind) {
      case "absent": {
        return {
          control: (
            <Button
              onClick={() => {
                download(model);
              }}
              size="sm"
              variant="outline"
            >
              {downloadLabel(mb)}
            </Button>
          ),
          description: `${dictateIn(language)} without an account or a connection.`,
        };
      }
      case "downloading": {
        return {
          control: (
            <>
              <DownloadBar className="w-30" mb={mb} status={status} />
              {cancelButton}
            </>
          ),
          description: downloadProgress(status, mb).line,
        };
      }
      case "ready": {
        return {
          control: <RemoveButton model={model} />,
          description: `${mb} MB`,
        };
      }
      case "stopped": {
        const { line, title } = stoppedWords(status);
        return {
          control: (
            <>
              {cancelButton}
              <Button
                onClick={() => {
                  download(model);
                }}
                size="sm"
                variant="outline"
              >
                Try again
              </Button>
            </>
          ),
          description: `${title}. ${line}`,
        };
      }
    }
  })();
  return (
    <SettingsRow
      description={<span className="tabular-nums">{description}</span>}
      title={rowTitle}
      {...anchor}
    >
      {control}
    </SettingsRow>
  );
}

/**
 * Where the system stands on the microphone, and the one thing to do about
 * it: allow it, turn it on in the system's settings, or reopen so macOS's
 * new answer reaches the app.
 */
function MicrophoneAccessRow({
  onAnswered,
  state,
}: {
  onAnswered: () => void;
  state: Exclude<
    RPCOutput["dictation"]["access"]["status"],
    "granted" | "unsupported"
  >;
}) {
  const request = useMutation(
    rpcClient.dictation.access.request.mutationOptions({
      onSettled: onAnswered,
    }),
  );
  const openSettings = useMutation(
    rpcClient.dictation.access.openSettings.mutationOptions(),
  );
  const reopen = useMutation(
    rpcClient.dictation.access.reopen.mutationOptions(),
  );
  const mac = isMacOS();
  const { thisComputer } = osConventions();
  const detail = {
    denied: mac
      ? // oxlint-disable-next-line studio/no-os-words -- only on macOS
        "Turned off in System Settings."
      : "Turned off in Windows privacy settings.",
    "not-determined": "Needed for dictation.",
    reopen: `Reopen ${APP_NAME} to start using it.`,
    restricted: `${thisComputer.charAt(0).toUpperCase()}${thisComputer.slice(1)} doesn’t allow it.`,
  }[state];
  const openSettingsButton = (
    <Button
      disabled={openSettings.isPending}
      onClick={() => {
        openSettings.mutate(undefined);
      }}
      size="sm"
    >
      {mac
        ? // oxlint-disable-next-line studio/no-os-words -- only on macOS
          "Open System Settings"
        : "Open settings"}
    </Button>
  );
  return (
    <SettingsRow
      description={detail}
      title="Microphone access"
      {...settingAnchor("microphone-access")}
    >
      {state === "not-determined" && (
        <Button
          disabled={request.isPending}
          onClick={() => {
            request.mutate(undefined);
          }}
          size="sm"
        >
          Allow
        </Button>
      )}
      {state === "denied" && openSettingsButton}
      {state === "reopen" && (
        <>
          {openSettingsButton}
          <Button
            disabled={reopen.isPending}
            onClick={() => {
              reopen.mutate(undefined);
            }}
            size="sm"
            variant="brand"
          >
            Reopen
          </Button>
        </>
      )}
    </SettingsRow>
  );
}
