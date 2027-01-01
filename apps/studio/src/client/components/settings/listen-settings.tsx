import {
  isSampleDownloadingAtom,
  playSample,
  sampledVoiceAtom,
  stopSample,
} from "@/client/components/listen/player";
import { useListenChoices } from "@/client/components/listen/use-listen-choices";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsRow,
} from "@/client/components/settings/settings-layout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Label } from "@/client/components/ui/label";
import { MenuScrollArea } from "@/client/components/ui/menu-scroll-area";
import { Spinner } from "@/client/components/ui/spinner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  selectTriggerStyles,
} from "@/client/components/ui/select";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  SPEECH_SPEEDS,
  SPEECH_VOICES,
  type SpeechVoice,
  speechVoice,
} from "@instrument-org/shared/speech";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { PauseIcon } from "@phosphor-icons/react/Pause";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { type SyntheticEvent, useEffect } from "react";

const GROUPS = [
  { group: "American", label: "American" },
  { group: "British", label: "British" },
  { group: "Character", label: "Characters" },
] as const;

/** The voice and speed replies are read aloud in. */
export function ListenSettings() {
  const { speed, voice } = useListenChoices();
  const setVoice = useMutation(
    rpcClient.listen.setVoice.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the voice", { cause: error });
      },
    }),
  );
  const setSpeed = useMutation(
    rpcClient.listen.setSpeed.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the speed", { cause: error });
      },
    }),
  );
  useEffect(() => stopSample, []);
  return (
    <SettingsCard>
      <SettingsRow
        description="Used when Instrument reads a reply aloud."
        title={<Label htmlFor="listen-voice">Voice</Label>}
        {...settingAnchor("listen-voice")}
      >
        <DropdownMenu
          onOpenChange={(open) => {
            if (!open) {
              stopSample();
            }
          }}
        >
          <DropdownMenuTrigger asChild>
            <button
              className={selectTriggerStyles}
              data-size="sm"
              id="listen-voice"
              type="button"
            >
              {speechVoice(voice)?.name}
              <CaretDownIcon className="size-4 opacity-50" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="flex w-75 flex-col p-0">
            <MenuScrollArea className="max-h-90">
              {GROUPS.map(({ group, label }) => (
                <div aria-label={label} key={group} role="group">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                    {label}
                  </DropdownMenuLabel>
                  {SPEECH_VOICES.filter((each) => each.group === group).map(
                    (each) => (
                      <VoiceItem
                        isPicked={each.id === voice}
                        key={each.id}
                        onPick={() => {
                          setVoice.mutate({ voice: each.id });
                        }}
                        voice={each}
                      />
                    ),
                  )}
                </div>
              ))}
            </MenuScrollArea>
          </DropdownMenuContent>
        </DropdownMenu>
      </SettingsRow>
      <SettingsRow
        title={<Label htmlFor="listen-speed">Speed</Label>}
        {...settingAnchor("listen-speed")}
      >
        <Select
          onValueChange={(value) => {
            const picked = SPEECH_SPEEDS.find((each) => String(each) === value);
            if (picked !== undefined) {
              setSpeed.mutate({ speed: picked });
            }
          }}
          value={String(speed)}
        >
          <SelectTrigger id="listen-speed" size="sm">
            {speed}×
          </SelectTrigger>
          <SelectContent align="end" position="popper">
            {SPEECH_SPEEDS.map((each) => (
              <SelectItem key={each} value={String(each)}>
                {each}×
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
    </SettingsCard>
  );
}

/** A voice and how it sounds, with a button under the pointer that plays a line in it, as → does. */
function VoiceItem({
  isPicked,
  onPick,
  voice,
}: {
  isPicked: boolean;
  onPick: () => void;
  voice: SpeechVoice;
}) {
  const isPlaying = useAtomValue(sampledVoiceAtom) === voice.id;
  const isDownloading = useAtomValue(isSampleDownloadingAtom) && isPlaying;
  const play = () => {
    playSample(
      voice.id,
      `Hello, I’m ${voice.name}. This is how your replies will sound.`,
    );
  };
  // The menu picks the row under any press that reaches it.
  const stay = (event: SyntheticEvent) => {
    event.stopPropagation();
  };
  return (
    <DropdownMenuItem
      className="group/voice"
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          play();
        }
      }}
      onSelect={onPick}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate leading-4.5">{voice.name}</span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">
          {voice.about}
        </span>
      </span>
      <button
        aria-label={isPlaying ? `Stop ${voice.name}` : `Play ${voice.name}`}
        className={cn(
          "size-7 place-items-center rounded-full hover:bg-foreground/8",
          isPlaying ? "grid" : "hidden group-focus/voice:grid",
        )}
        onClick={(event) => {
          stay(event);
          play();
        }}
        onPointerDown={stay}
        onPointerUp={stay}
        tabIndex={-1}
        type="button"
      >
        {isDownloading ? (
          <Spinner className="size-3.5" delay={0} thickness={1.5} />
        ) : isPlaying ? (
          <PauseIcon className="size-3.5" weight="fill" />
        ) : (
          <PlayIcon className="size-3.5" weight="fill" />
        )}
      </button>
      {isPicked && <CheckIcon className="size-4" />}
    </DropdownMenuItem>
  );
}
