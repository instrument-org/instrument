import { featuresAtom } from "@/client/atoms/features";
import {
  draftKeyString,
  type PromptDraftKey,
} from "@/client/atoms/prompt-value";
import {
  DeviceIcon,
  deviceLine,
  type WorkspaceDevice,
} from "@/client/components/settings/computers-section";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { getSharedNow } from "@/client/lib/relative-time";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { readModelURI } from "@instrument-org/ai-gateway/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { skipToken, useQuery } from "@tanstack/react-query";
import { atom, useAtom, useAtomValue } from "jotai";
import { group } from "radashi";

import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { AIProviderTypeSchema } from "@instrument-org/shared";

import { AIProviderIcon } from "./ai-provider-icon";

/**
 * The computer each composer's next message runs on, by its device id,
 * keyed by `draftKeyString`. A composer not named here, or naming a
 * computer no longer offered, sends on this computer.
 */
const pickedComputersAtom = atom<Partial<Record<string, string>>>({});

/** A model another computer lists, as its `models.json` says. */
export type ListedModel = NonNullable<WorkspaceDevice["models"]>[number];

/** A model by the kind of provider it runs through and its canonical id. */
type ModelKind = { id: string; provider: string };

/**
 * The model each composer's next message runs on when it goes to another
 * computer, as picked from that computer's list, keyed by `draftKeyString`.
 */
const pickedModelsAtom = atom<Partial<Record<string, ModelKind>>>({});

/** The computers a composer offers, and the one its next message runs on. */
export interface ComputerChoice {
  /** This computer first, then each other one that takes turns; empty while none does. */
  computers: WorkspaceDevice[];
  /** This computer's device id, read once the flag is on. */
  here: string | undefined;
  /**
   * The model the next message runs on there, given this composer's own by
   * its URI: one the picked computer lists, or none for that computer's own
   * choice (`modelOnComputer`). None while it runs here.
   */
  modelFor: (ownURI: string | undefined) => ListedModel | undefined;
  /** The models the picked other computer lists; none while it runs here, or where that computer lists none this build reads. */
  models: ListedModel[] | undefined;
  /** A computer's name by its device id, whether it takes turns or not. */
  nameOf: (device: string) => string | undefined;
  pick: (device: string) => void;
  pickModel: (model: ListedModel) => void;
  /** The computer the next message runs on, while there is a choice. */
  picked: WorkspaceDevice | undefined;
  /** The other computer the next message is left for, or nothing where it runs here. */
  sendsOn: string | undefined;
}

/**
 * What a composer offers of the person's computers, behind the
 * `other_computers` flag: this computer and each other one that takes turns
 * (`takesTurns` in its `status.json`). With the flag off, or no other
 * computer taking turns, it offers nothing and every message runs here.
 */
export function useComputerChoice(
  key: PromptDraftKey,
  /** The computer picked until the person picks one: where the chat's turn was last asked to run. */
  preferred?: string,
): ComputerChoice {
  const isOn = useAtomValue(featuresAtom).other_computers === true;
  const { data: devices } = useQuery(
    rpcClient.workspace.devices.live.experimental_liveOptions({
      input: isOn ? undefined : skipToken,
    }),
  );
  const [picks, setPicks] = useAtom(pickedComputersAtom);
  const [modelPicks, setModelPicks] = useAtom(pickedModelsAtom);
  const shown = isOn ? (devices ?? []) : [];
  const computers = offeredComputers(shown);
  const keyString = draftKeyString(key);
  const picked =
    computers.find(
      (device) => device.device === (picks[keyString] ?? preferred),
    ) ?? computers[0];
  const models = picked && !picked.thisDevice ? picked.models : undefined;
  return {
    computers,
    here: shown.find((device) => device.thisDevice)?.device,
    modelFor: (ownURI) =>
      picked && !picked.thisDevice
        ? modelOnComputer({
            models,
            own: kindOfURI(ownURI),
            picked: modelPicks[keyString],
          })
        : undefined,
    models,
    nameOf: (device) => shown.find((each) => each.device === device)?.name,
    pick: (device) => {
      setPicks((current) => ({ ...current, [keyString]: device }));
    },
    pickModel: (model) => {
      setModelPicks((current) => ({
        ...current,
        [keyString]: { id: model.id, provider: model.provider },
      }));
    },
    picked,
    sendsOn: picked && !picked.thisDevice ? picked.device : undefined,
  };
}

/**
 * The computers a message can run on, out of every device using the
 * workspace: this one first and each other one that takes turns, or none
 * where no other one does.
 */
export function offeredComputers(
  devices: WorkspaceDevice[],
): WorkspaceDevice[] {
  const here = devices.find((device) => device.thisDevice);
  const others = devices.filter(
    (device) => !device.thisDevice && device.state?.takesTurns === true,
  );
  return here === undefined || others.length === 0 ? [] : [here, ...others];
}

/**
 * The model a message going to another computer runs on, out of what that
 * computer lists: the one picked from its list, else the composer's own
 * model where it lists that, else its default. None where it lists nothing
 * this build reads, which leaves the choice to that computer.
 */
export function modelOnComputer({
  models,
  own,
  picked,
}: {
  models: ListedModel[] | undefined;
  own: ModelKind | undefined;
  picked: ModelKind | undefined;
}): ListedModel | undefined {
  if (models === undefined) {
    return undefined;
  }
  const listed = (kind: ModelKind | undefined) =>
    kind &&
    models.find(
      (model) => model.provider === kind.provider && model.id === kind.id,
    );
  return (
    listed(picked) ??
    listed(own) ??
    models.find((model) => model.default === true) ??
    models[0]
  );
}

/** A model URI's kind of provider and canonical id, the way another computer lists it. */
function kindOfURI(uri: string | undefined): ModelKind | undefined {
  const read = uri === undefined ? null : readModelURI(uri);
  return read === null
    ? undefined
    : { id: read.canonicalId, provider: read.provider };
}

/**
 * The model picker while the message goes to another computer: that
 * computer's models, one checked, or that computer's default alone where it
 * lists none this build reads.
 */
export function ComputerModelPicker({
  choice,
  model,
  onOpenChange,
  onPick,
  onReturnFocus,
  open,
}: {
  choice: ComputerChoice;
  /** The model the message runs on (`ComputerChoice.modelFor`). */
  model: ListedModel | undefined;
  onOpenChange?: (open: boolean) => void;
  /** Hears a model picked, after it is the composer's. */
  onPick?: (model: ListedModel) => void;
  onReturnFocus: () => void;
  /** Open from outside, as a note's Choose model opens it. */
  open?: boolean;
}) {
  const label = model?.name ?? "Default model";
  return (
    <DropdownMenu onOpenChange={onOpenChange} open={open}>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={`Model: ${label}`}
          className="flex h-auto max-w-full min-w-0 shrink items-center gap-2 rounded-lg px-1.5 py-1 text-xs leading-4 font-medium text-gray-400 dark:text-gray-500"
          role="combobox"
          type="button"
        >
          <span className="min-w-0 truncate @max-[16rem]/composer:hidden">
            {label}
          </span>
          <CaretDownIcon className="size-3 shrink-0 @max-[12rem]/composer:hidden" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-80 w-64 overflow-y-auto scroll-fade-y"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnFocus();
        }}
        side="top"
      >
        {choice.models === undefined ? (
          <DropdownMenuCheckboxItem checked>
            Default model
          </DropdownMenuCheckboxItem>
        ) : (
          Object.entries(group(choice.models, (each) => each.provider)).map(
            ([provider, listed]) => (
              <DropdownMenuGroup key={provider}>
                <ProviderHead provider={provider} />
                {(listed ?? []).map((each) => (
                  <DropdownMenuCheckboxItem
                    checked={
                      each.provider === model?.provider && each.id === model.id
                    }
                    key={`${each.provider}:${each.id}`}
                    onSelect={() => {
                      choice.pickModel(each);
                      onPick?.(each);
                    }}
                  >
                    <span className="truncate">{each.name}</span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            ),
          )
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A provider's mark and name over the models another computer lists through it. */
function ProviderHead({ provider }: { provider: string }) {
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const type = AIProviderTypeSchema.safeParse(provider);
  return (
    <DropdownMenuLabel className="flex items-center gap-2">
      {type.success && <AIProviderIcon className="size-4" type={type.data} />}
      {(type.success && providerMetadataMap.get(type.data)?.name) || provider}
    </DropdownMenuLabel>
  );
}

/**
 * The chip beside a composer's plus naming the computer the next message
 * runs on, by its name and an icon for its form, with a menu that opens up
 * from it listing each computer and how it stands now, this one first. Not
 * there while there is nothing to choose. In a narrow composer it is the
 * icon alone, its name in the label.
 */
export function ComputerPicker({
  choice,
  disabled = false,
  onReturnFocus,
}: {
  choice: ComputerChoice;
  /** Shows this computer and opens nothing: while this computer runs the chat. */
  disabled?: boolean;
  /** Puts the caret back in the prompt once the menu closes. */
  onReturnFocus: () => void;
}) {
  const shown = disabled
    ? choice.computers.find((device) => device.thisDevice)
    : choice.picked;
  if (shown === undefined) {
    return null;
  }
  const isElsewhere = !shown.thisDevice;
  const name = nameOf(shown);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          aria-label={`Computer: ${name}`}
          className={cn(
            "flex h-7 max-w-48 min-w-0 items-center gap-1.5 rounded-full px-2.5 text-xs ring-1 ring-foreground/10 disabled:opacity-50",
            isElsewhere
              ? "bg-muted font-medium text-foreground"
              : "text-muted-foreground enabled:hover:text-foreground",
            "@max-sm/composer:w-7 @max-sm/composer:shrink-0 @max-sm/composer:justify-center @max-sm/composer:px-0",
          )}
          data-slot="composer-computer"
          type="button"
        >
          <DeviceIcon className="size-3.5 shrink-0" form={shown.form} />
          <span className="min-w-0 truncate @max-sm/composer:hidden">
            {name}
          </span>
          <CaretDownIcon className="size-2.5 shrink-0 @max-sm/composer:hidden" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-64"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnFocus();
        }}
        side="top"
      >
        {choice.computers.map((device) => (
          <DropdownMenuCheckboxItem
            checked={device.device === shown.device}
            key={device.device}
            onSelect={() => {
              choice.pick(device.device);
            }}
          >
            <DeviceIcon form={device.form} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{nameOf(device)}</span>
              <span className="truncate text-xs text-muted-foreground">
                {device.thisDevice
                  ? device.name
                  : deviceLine(device, getSharedNow())}
              </span>
            </span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A computer as the chip names it: this one as its system calls it, another by its own name. */
function nameOf(device: WorkspaceDevice): string {
  return device.thisDevice ? osConventions().computer : device.name;
}
