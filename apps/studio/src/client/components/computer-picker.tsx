import { FoldedNameTooltip } from "./folded-name-tooltip";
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
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { useMinuteClock } from "@/client/components/window/use-minute-clock";
import { useOpenSettings } from "@/client/components/window/use-open-settings";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import {
  AIGatewayModel,
  AIGatewayModelURI,
  type ModelChoice,
  readModelURI,
} from "@instrument-org/ai-gateway/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { XIcon } from "@phosphor-icons/react/X";
import { skipToken, useQuery } from "@tanstack/react-query";
import { atom, useAtom, useAtomValue } from "jotai";
import { useRef } from "react";

import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import {
  AIProviderConfigIdSchema,
  AIProviderTypeSchema,
} from "@instrument-org/shared";

/**
 * The computer each composer's next message runs on, by its device id,
 * keyed by `draftKeyString`. A composer not named here, or naming a
 * computer no longer offered, sends on this computer.
 */
const pickedComputersAtom = atom<Partial<Record<string, string>>>({});

/** A model another computer lists, as its `models.json` says. */
export type ListedModel = NonNullable<WorkspaceDevice["models"]>[number];

/** An account or key another computer reaches models through, as its `connections.json` says. */
type ListedConnection = NonNullable<WorkspaceDevice["connections"]>[number];

/** The connection a chat's model setting names, on the computer it was chosen on, and whose it is. */
export type ChatModelConnection =
  RPCOutput["workspace"]["chats"]["info"]["modelConnection"];

/** A model by the kind of provider it runs through and its canonical id. */
type ModelKind = { id: string; provider: string };

/** A model another computer is asked to run, on the connection picked for it there, if one was. */
type ModelThere = ModelKind & { connection?: string; name: string };

/**
 * The model each composer's next message runs on when it goes to another
 * computer, as picked from that computer's list, with the connection it was
 * picked under and what was chosen for it, keyed by `draftKeyString`.
 */
const pickedModelsAtom = atom<
  Partial<
    Record<
      string,
      ModelKind & {
        choice?: ModelChoice;
        /** By the id the computer it was picked for has for it, which another may have for another account. */
        connection?: { device: string; id: string };
      }
    >
  >
>({});

/** The computers a composer offers, and the one its next message runs on. */
export interface ComputerChoice {
  /** This computer first, then each other one that takes turns; empty while none does. */
  computers: WorkspaceDevice[];
  /** The connections the picked other computer lists; none while it runs here, or where that computer lists none this build reads. */
  connections: ListedConnection[] | undefined;
  /** This computer's device id, read once there is a choice. */
  here: string | undefined;
  /**
   * The model the next message runs on there, given this composer's own by
   * its URI: one the picked computer lists, or none for that computer's own
   * choice (`modelOnComputer`). None while it runs here.
   */
  modelFor: (ownURI: string | undefined) => ListedModel | undefined;
  /** The models the picked other computer lists; none while it runs here, or where that computer lists none this build reads. */
  models: ListedModel[] | undefined;
  /** The connection the model was picked under there, by that computer's id for it; none before a pick. */
  modelConnection: string | undefined;
  /** What was chosen for the model picked there: how hard it thinks, and Fast. */
  modelChoice: ModelChoice | undefined;
  /** A computer's name by its device id, whether it takes turns or not. */
  nameOf: (device: string) => string | undefined;
  pick: (device: string) => void;
  /** Picks a model from that computer's list, with what was chosen for it and the connection it was picked under. */
  pickModel: (
    model: ListedModel,
    picked: { choice?: ModelChoice; connection?: string },
  ) => void;
  /** The computer the next message runs on, while there is a choice. */
  picked: WorkspaceDevice | undefined;
  /** The computer the chat's turn waits for or runs on, which every other one gives way to meanwhile. */
  runsOn: string | undefined;
  /** The other computer the next message is left for, or nothing where it runs here. */
  sendsOn: string | undefined;
}

/**
 * What a composer offers of the person's computers, behind the
 * `other_computers` flag: this computer and each other one that takes turns
 * (`takesTurns` in its `status.json`). With the flag off it offers them only
 * while the chat's turn is on another computer (`isElsewhere`), and otherwise,
 * or with no other computer taking turns, nothing: every message runs here.
 */
export function useComputerChoice(
  key: PromptDraftKey,
  {
    isElsewhere = false,
    kept: keptComputer,
    onPick,
    runsOn,
  }: {
    /** The chat has a turn on another computer, or one that computer refused. */
    isElsewhere?: boolean;
    /** The computer picked for the chat on this one, by device id: `null` for this one, absent before a pick. */
    kept?: string | null;
    /** Hears the person pick a computer, after it is the composer's. */
    onPick?: (computer: WorkspaceDevice) => void;
    /** The computer the chat's turn waits for or runs on, the only one a message goes to meanwhile. */
    runsOn?: string | undefined;
  } = {},
): ComputerChoice {
  const isOffered = useAtomValue(featuresAtom).other_computers === true;
  const isOn = isOffered || isElsewhere;
  // With the flag off, the next message goes elsewhere only while the turn
  // is there.
  const kept = isOffered ? keptComputer : undefined;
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
  const picked = pickedComputer({
    computers,
    kept,
    picked: picks[keyString],
    runsOn,
  });
  const models = picked && !picked.thisDevice ? picked.models : undefined;
  const modelPick = modelPicks[keyString];
  return {
    computers,
    connections: picked && !picked.thisDevice ? picked.connections : undefined,
    here: shown.find((device) => device.thisDevice)?.device,
    modelFor: (ownURI) =>
      picked && !picked.thisDevice
        ? modelOnComputer({
            models,
            own: kindOfURI(ownURI),
            picked: modelPicks[keyString],
          })
        : undefined,
    modelChoice: modelPick?.choice,
    modelConnection:
      picked && modelPick?.connection?.device === picked.device
        ? modelPick.connection.id
        : undefined,
    models,
    nameOf: (device) => shown.find((each) => each.device === device)?.name,
    pick: (device) => {
      setPicks((current) => ({ ...current, [keyString]: device }));
      const computer = shown.find((each) => each.device === device);
      if (computer) {
        onPick?.(computer);
      }
    },
    pickModel: (model, { choice, connection }) => {
      setModelPicks((current) => ({
        ...current,
        [keyString]: {
          id: model.id,
          provider: model.provider,
          ...(choice && { choice }),
          ...(connection !== undefined &&
            picked && {
              connection: { device: picked.device, id: connection },
            }),
        },
      }));
    },
    picked,
    runsOn: computers.some((device) => device.device === runsOn)
      ? runsOn
      : undefined,
    sendsOn: picked && !picked.thisDevice ? picked.device : undefined,
  };
}

/**
 * The computer a composer's next message runs on: the one the chat's turn
 * waits for or runs on, while it does; else the one the person picked here,
 * else the one kept for the chat, else this one. One no longer offered (gone,
 * or too old to take messages) is passed over for this one.
 */
export function pickedComputer({
  computers,
  kept,
  picked,
  runsOn,
}: {
  computers: WorkspaceDevice[];
  kept?: string | null | undefined;
  picked: string | undefined;
  runsOn: string | undefined;
}): WorkspaceDevice | undefined {
  return (
    computers.find((device) => device.device === runsOn) ??
    computers.find((device) => device.device === (picked ?? kept)) ??
    computers[0]
  );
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

/**
 * The model a message under way is moved to another computer on, as that
 * computer lists it: the one it was asked for on, or the chat's own. This
 * computer finds the chat's own by its kind.
 */
export function modelToMoveOn({
  asked,
  computer,
  ownName,
  ownURI,
}: {
  /** The model the message was asked for on, where another computer was asked. */
  asked: (ModelKind & { name: string }) | undefined;
  computer: WorkspaceDevice;
  /** What the chat's own model is called. */
  ownName: string | undefined;
  ownURI: string | undefined;
}): (ModelKind & { name: string }) | undefined {
  const own = kindOfURI(ownURI);
  if (computer.thisDevice) {
    return own && { ...own, name: ownName ?? own.id };
  }
  const listed = modelOnComputer({
    models: computer.models,
    own: asked ?? own,
    picked: undefined,
  });
  return (
    listed && { id: listed.id, name: listed.name, provider: listed.provider }
  );
}

/**
 * The name of the model a message under way would change to on another
 * computer (`modelToMoveOn`), for the menu to warn of. None where it keeps
 * its model, through another kind of provider included, or where what that
 * computer runs is not known here.
 */
export function newModelOn({
  asked,
  computer,
  ownName,
  ownURI,
}: Parameters<typeof modelToMoveOn>[0]): string | undefined {
  const runsOn = asked ?? kindOfURI(ownURI);
  const model = modelToMoveOn({ asked, computer, ownName, ownURI });
  if (!runsOn || !model || model.id === runsOn.id) {
    return undefined;
  }
  return computer.thisDevice ? ownName : model.name;
}

/**
 * What a model is called, out of the lists of the person's computers: this
 * one has no name for a model none of its connections list.
 */
export function modelNameOn(
  computers: readonly WorkspaceDevice[],
  model: ModelKind | undefined,
): string | undefined {
  return computers
    .flatMap((computer) => computer.models ?? [])
    .find((each) => each.id === model?.id && each.provider === model.provider)
    ?.name;
}

function isKind(model: ModelKind, kind: ModelKind | undefined): boolean {
  return model.provider === kind?.provider && model.id === kind.id;
}

/** A model URI's kind of provider and canonical id, the way another computer lists it. */
export function kindOfURI(uri: string | undefined): ModelKind | undefined {
  const read = uri === undefined ? null : readModelURI(uri);
  return read === null
    ? undefined
    : { id: read.canonicalId, provider: read.provider };
}

/**
 * The connection a model picked for another computer is shown under, out of
 * those there that list it: the one it was picked under, else the one that
 * computer runs it on when none is named (`modelForListed`), else the first.
 * That is the account the chat is on where it has it, else its connection of
 * the same id. Signed out of that one, and for a chat with no model or one it
 * can't run, it is the one new chats start on. None where that computer names
 * none.
 */
export function connectionOnComputer({
  connections = [],
  model,
  own,
  picked,
  runsOwn,
}: {
  connections: readonly ListedConnection[] | undefined;
  model: ListedModel;
  /** The connection the chat's model setting names (`ChatInfo.modelConnection`). */
  own: ChatModelConnection;
  picked: string | undefined;
  /** Whether `model` is the chat's own. */
  runsOwn: boolean;
}): string | undefined {
  const lists = connections.filter(({ id }) => model.connections?.includes(id));
  const chatIsOn =
    own &&
    (connections.find(
      ({ account }) => account !== undefined && account === own.account,
    ) ??
      connections.find(({ id }) => id === own.id));
  const newChatsStartOn = connections.find(
    (connection) => connection.default === true,
  );
  const goesToFirst = own !== undefined && runsOwn && !chatIsOn;
  const unnamed =
    chatIsOn && chatIsOn.signedOut !== true
      ? chatIsOn
      : goesToFirst
        ? undefined
        : newChatsStartOn;
  return (
    lists.find(({ id }) => id === picked) ??
    lists.find(({ id }) => id === unnamed?.id) ??
    lists[0]
  )?.id;
}

/**
 * Another computer's models as the model picker takes them: each under every
 * connection there that lists it, named as that computer names it, or under
 * one for its kind of provider, named as this computer names that kind, where
 * that computer names no connections. A model of a kind this build does not
 * know is left out.
 */
export function pickerModelsOf({
  connections = [],
  device,
  models,
  providerNames,
}: {
  connections?: readonly ListedConnection[] | undefined;
  device: string;
  models: readonly ListedModel[];
  providerNames: ReadonlyMap<string, string>;
}): AIGatewayModel.Type[] {
  return models.flatMap((model) => {
    const provider = AIProviderTypeSchema.safeParse(model.provider);
    if (!provider.success) {
      return [];
    }
    const {
      connections: listedOn,
      default: _default,
      id,
      provider: _kind,
      ...shown
    } = model;
    const author = shown.author ?? provider.data;
    const canonicalId = AIGatewayModelURI.CanonicalIdSchema.parse(id);
    const named = connections.filter((each) => listedOn?.includes(each.id));
    const under =
      named.length > 0
        ? named
        : [
            {
              id: provider.data,
              name: providerNames.get(provider.data) ?? provider.data,
            },
          ];
    return under.map((connection) => {
      const params = {
        provider: provider.data,
        providerConfigId: idInPicker(device, connection.id),
      };
      return {
        ...shown,
        author,
        canonicalId,
        features: shown.features ?? [],
        params,
        providerId:
          shown.providerId ?? AIGatewayModel.ProviderIdSchema.parse(id),
        providerName: connection.name,
        tags: shown.tags ?? [],
        uri: AIGatewayModelURI.fromModel({ author, canonicalId, params }),
      };
    });
  });
}

/** Another computer's connection as this computer's picker knows it, apart from its own of the same id. */
function idInPicker(device: string, connection: string) {
  return AIProviderConfigIdSchema.parse(`${device}:${connection}`);
}

/**
 * The model a message going to another computer runs on, and the model
 * picker's props for it: that computer's models in the picker this
 * computer's use, with that one chosen, and a pick kept as that computer's.
 */
export function useModelPickerThere({
  choice,
  onPick,
  ownConnection,
  ownURI,
}: {
  choice: ComputerChoice;
  /** Hears a model picked, after it is the composer's. */
  onPick?: (model: ModelThere) => void;
  /** The connection the chat's model setting names, for a chat with one. */
  ownConnection?: ChatModelConnection;
  /** The composer's own model, which runs there where that computer lists it. */
  ownURI: string | undefined;
}) {
  const listedModel = choice.modelFor(ownURI);
  const { connections, modelConnection } = choice;
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const providerNames = new Map(
    [...providerMetadataMap].map(([type, metadata]) => [type, metadata.name]),
  );
  const listed = choice.models;
  const models =
    listed && choice.sendsOn !== undefined
      ? pickerModelsOf({
          connections,
          device: choice.sendsOn,
          models: listed,
          providerNames,
        })
      : undefined;
  const shownUnder =
    listedModel &&
    connectionOnComputer({
      connections,
      model: listedModel,
      own: ownConnection,
      picked: modelConnection,
      runsOwn: isKind(listedModel, kindOfURI(ownURI)),
    });
  const selectedModel = models?.find(
    (each) =>
      listedModel !== undefined &&
      each.params.provider === listedModel.provider &&
      each.canonicalId === listedModel.id &&
      (shownUnder === undefined ||
        each.params.providerConfigId ===
          idInPicker(choice.sendsOn ?? "", shownUnder)),
  );
  const pickerProps = {
    choice: choice.modelChoice,
    isLoading: models === undefined,
    isOtherComputer: true,
    models,
    modelURI: selectedModel?.uri,
    // The model shown may be one nobody picked there, which a choice for it picks.
    onChoiceChange: (next: ModelChoice | undefined) => {
      if (listedModel) {
        choice.pickModel(listedModel, {
          ...(next && { choice: next }),
          ...(modelConnection !== undefined && { connection: modelConnection }),
        });
      }
    },
    onValueChange: (
      uri: AIGatewayModelURI.Type,
      picked?: { choice: ModelChoice | undefined },
    ) => {
      const read = readModelURI(uri);
      const pickedModel =
        read === null
          ? undefined
          : listed?.find(
              (each) =>
                each.provider === read.provider && each.id === read.canonicalId,
            );
      if (pickedModel === undefined) {
        return;
      }
      const kept = uri === selectedModel?.uri ? choice.modelChoice : undefined;
      const chosen = picked ? picked.choice : kept;
      const connection = connections?.find(
        ({ id }) =>
          idInPicker(choice.sendsOn ?? "", id) === read?.providerConfigId,
      )?.id;
      choice.pickModel(pickedModel, {
        ...(chosen && { choice: chosen }),
        ...(connection !== undefined && { connection }),
      });
      onPick?.(modelThere(pickedModel, connection));
    },
    selectedModel,
    usageThere: new Map(
      connections?.flatMap(({ id, usage }) =>
        usage ? [[idInPicker(choice.sendsOn ?? "", id), usage] as const] : [],
      ),
    ),
  };
  return {
    // Asked for on a connection only where the person picked one: with none
    // named, that computer keeps the chat on the account it is on there.
    model:
      listedModel &&
      modelThere(
        listedModel,
        shownUnder === modelConnection ? modelConnection : undefined,
      ),
    pickerProps,
  };
}

function modelThere(
  { id, name, provider }: ListedModel,
  connection: string | undefined,
): ModelThere {
  return {
    ...(connection !== undefined && { connection }),
    id,
    name,
    provider,
  };
}

/** The chat's message under way, which picking a computer in the menu moves there. */
export interface ComputerMove {
  /** The computer the message waits for or runs on, by device id. */
  from: string;
  /** The model the message would change to on a computer, where it would (`newModelOn`). */
  newModelOn: (computer: WorkspaceDevice) => string | undefined;
  /** What the message takes that no other computer has, which keeps it where it is. */
  onlyHere?: "file" | "folder" | undefined;
  onMove: (device: string) => void;
}

/**
 * The chip beside a composer's plus naming the computer the next message
 * runs on, by its name and an icon for its form, with a menu that opens up
 * from it listing each computer and how it stands now, this one first.
 * While a message is under way the menu moves it to another computer. With
 * another computer picked it is filled, and its × goes back to this one. Not
 * there while there is nothing to choose. In a narrow composer it is the
 * icon alone, its name in the label.
 */
export function ComputerPicker({
  choice,
  disabled = false,
  move,
  onReturnFocus,
}: {
  choice: ComputerChoice;
  /** Shows this computer and opens nothing: while only the chat's tasks run, here. */
  disabled?: boolean;
  move?: ComputerMove | undefined;
  /** Puts the caret back in the prompt once the menu closes. */
  onReturnFocus: () => void;
}) {
  const on = move?.from;
  const shown =
    choice.computers.find((device) =>
      disabled ? device.thisDevice : device.device === on,
    ) ?? choice.picked;
  if (shown === undefined) {
    return null;
  }
  const isElsewhere = !shown.thisDevice;
  const name = nameOf(shown);
  // Where the turn under way names the computer, there is no pick to clear.
  const clearsTo =
    isElsewhere && move === undefined && choice.runsOn === undefined
      ? choice.here
      : undefined;
  return (
    <DropdownMenu>
      <div
        className={cn(
          "flex h-7 shrink-0 items-center rounded-full ring-1 ring-foreground/10",
          isElsewhere && "bg-muted",
          disabled && "opacity-50",
        )}
        data-slot="composer-computer"
      >
        <FoldedNameTooltip
          name={name}
          trigger={(chip) => (
            <DropdownMenuTrigger asChild disabled={disabled}>
              {chip}
            </DropdownMenuTrigger>
          )}
        >
          <button
            aria-label={`Computer: ${name}`}
            className={cn(
              "flex h-full items-center gap-1.5 rounded-full px-1.75 text-xs",
              isElsewhere
                ? "font-medium text-foreground"
                : "text-muted-foreground enabled:hover:text-foreground",
              clearsTo !== undefined && "pr-0.5",
            )}
            type="button"
          >
            <DeviceIcon className="size-3.5 shrink-0" form={shown.form} />
            <span
              className="flex items-center gap-1.5 pr-0.75"
              data-fold={isElsewhere ? "other-computer" : "computer"}
            >
              <span className="max-w-36 truncate">{name}</span>
              {clearsTo === undefined && (
                <CaretDownIcon className="size-2.5 shrink-0" />
              )}
            </span>
          </button>
        </FoldedNameTooltip>
        {clearsTo !== undefined && (
          <button
            aria-label={`Run on ${thisComputerInLine()}`}
            className="mr-1 grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
            onClick={() => {
              choice.pick(clearsTo);
              onReturnFocus();
            }}
            type="button"
          >
            <XIcon className="size-3" />
          </button>
        )}
      </div>
      <ComputerMenu
        choice={choice}
        move={move}
        onReturnFocus={onReturnFocus}
        on={shown.device}
      />
    </DropdownMenu>
  );
}

/**
 * The person's computers and how each stands, as a menu: a pick is where
 * the next message goes, and with `move` where the message under way goes
 * too. Manage Computers opens their page in Settings.
 */
export function ComputerMenu({
  choice,
  move,
  on,
  onReturnFocus,
}: {
  choice: ComputerChoice;
  move: ComputerMove | undefined;
  /** The computer checked, by device id. */
  on: string;
  onReturnFocus: () => void;
}) {
  const now = useMinuteClock().getTime();
  const openSettings = useOpenSettings();
  // Settings takes the keyboard, so the box does not call it back.
  const isManaging = useRef(false);
  return (
    <DropdownMenuContent
      align="start"
      className="w-64"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (!isManaging.current) {
          onReturnFocus();
        }
        isManaging.current = false;
      }}
      side="top"
    >
      {move && <DropdownMenuLabel>Run this message on</DropdownMenuLabel>}
      {choice.computers.map((device) => {
        const isOn = device.device === on;
        const onlyHere = isOn ? undefined : move?.onlyHere;
        const newModel = isOn ? undefined : move?.newModelOn(device);
        const line = device.thisDevice ? device.name : deviceLine(device, now);
        return (
          <DropdownMenuCheckboxItem
            checked={isOn}
            // A turn being stopped keeps its computer until it has.
            disabled={
              onlyHere !== undefined ||
              (!isOn && !move && choice.runsOn !== undefined)
            }
            key={device.device}
            onSelect={() => {
              if (isOn) {
                return;
              }
              if (move) {
                move.onMove(device.device);
              } else {
                choice.pick(device.device);
              }
            }}
          >
            <DeviceIcon form={device.form} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{nameOf(device)}</span>
              <span
                className={cn(
                  "text-xs text-muted-foreground",
                  // The model it changes to is read whole.
                  (onlyHere !== undefined || newModel === undefined) &&
                    "truncate",
                )}
              >
                {onlyHere
                  ? `The ${onlyHere} is only on ${lineNameOf(on, choice)}`
                  : [line, newModel && `Uses ${newModel}`]
                      .filter(Boolean)
                      .join(" · ")}
              </span>
            </span>
          </DropdownMenuCheckboxItem>
        );
      })}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={() => {
          isManaging.current = true;
          openSettings({ tab: "Computers" });
        }}
      >
        <GearSixIcon />
        Manage Computers
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}

/** A computer as a line names it mid-sentence: this one as “this Mac”, another by its own name. */
export function lineNameOf(
  device: string,
  choice: Pick<ComputerChoice, "here" | "nameOf">,
): string {
  return device === choice.here
    ? thisComputerInLine()
    : (choice.nameOf(device) ?? "the other computer");
}

/** This computer as a line names it mid-sentence: “this Mac”. */
export function thisComputerInLine(): string {
  return osConventions().computer.replace(/^This /, "this ");
}

/** A computer as the chip names it: this one as its system calls it, another by its own name. */
function nameOf(device: WorkspaceDevice): string {
  return device.thisDevice ? osConventions().computer : device.name;
}
