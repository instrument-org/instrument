import {
  NEW_CHAT_ON_LINE,
  otherComputersNote,
  scheduleComputersText,
} from "../../model-text/commands/schedule-command";
import { type DeviceId } from "../../schemas/device-id";
import { appsConnectedOn } from "../apps/elsewhere";
import { computerName } from "../chat/asks";
import {
  type Computer,
  computerWith,
  findComputer,
  listComputers,
} from "../computers";
import { workspacePlaces } from "../workspace-places";
import { PLATFORM_NAMES, stateWords } from "./computers";

/** What `--on` is, in `chats new`'s usage; nothing where this is the only computer. */
export async function newChatOnUsage(): Promise<string | undefined> {
  return (await listComputers()).length < 2 ? undefined : NEW_CHAT_ON_LINE;
}

/**
 * What `--on` takes and the person's computers to choose from, in the usage
 * of `chats schedule`. Nothing where this is the only one, so
 * its agent never reads of the idea.
 */
export async function scheduleOnUsage(): Promise<string | undefined> {
  const computers = await listComputers();
  if (computers.length < 2) {
    return undefined;
  }
  const apps = await appsConnectedOn();
  return scheduleComputersText(
    computers.map((computer) => {
      const what = [
        computer.form,
        PLATFORM_NAMES[computer.platform] ?? computer.platform,
        computer.here ? undefined : stateWords(computer),
        computer.runsSchedules
          ? undefined
          : "runs no schedule until Instrument is updated there",
      ].filter((word) => word !== undefined);
      const connected = [computer.device, ...computer.installs].flatMap(
        (device) => apps.get(device) ?? [],
      );
      return `${called(computer, computers)}${computer.here ? ", this computer" : ""}: ${what.join(", ")}${connected.length === 0 ? "" : `; apps connected: ${connected.join(", ")}`}`;
    }),
  );
}

/**
 * The other computers a schedule just set on this one could run on, for an
 * agent that named none; nothing where there is none. An awake desktop is
 * pointed out to one that put it on a laptop: most never read `--help`.
 */
export async function otherComputersText(chat: string): Promise<string> {
  const computers = await listComputers();
  const others = computers.filter((each) => !each.here && each.runsSchedules);
  if (others.length === 0) {
    return "";
  }
  const isLaptop = computers.some(
    (each) => each.here && each.form === "laptop",
  );
  const better = others.find(
    ({ form, state }) => form === "desktop" && state.kind === "awake",
  );
  return `\n${otherComputersNote({
    better: isLaptop && better ? nameToGive(better, computers) : undefined,
    chat,
    computers: others.map((each) =>
      [called(each, computers), each.form, stateWords(each)]
        .filter((word) => word !== undefined)
        .join(", "),
    ),
  })}`;
}

/** The computer `--on` names, for a schedule to run on. Throws why it can't be. */
export async function computerToRunOn(named: string): Promise<DeviceId> {
  const computers = await listComputers();
  const found = findComputer(computers, named);
  if ("error" in found) {
    throw new Error(`schedule: ${found.error}`);
  }
  if (!found.computer.runsSchedules) {
    throw new Error(
      `schedule: ${found.computer.name} runs no schedule until Instrument is updated there, so nothing was changed.`,
    );
  }
  return found.computer.device;
}

/**
 * Which computer runs a schedule, in a sentence for the agent: nothing where
 * it is this one and there is no other.
 */
export async function runsOnText(runsOn: DeviceId): Promise<string> {
  const computers = await listComputers();
  const computer = computerWith(computers, runsOn);
  const { deviceId } = workspacePlaces();
  if (computer === undefined) {
    // This computer is listed only once its own file is written.
    if (runsOn === deviceId) {
      return "";
    }
    const [name, own] = await Promise.all([
      computerName(runsOn),
      computerName(deviceId),
    ]);
    return `It runs on ${name === own ? "another computer" : name}, not this one. --on ${deviceId} moves it here.`;
  }
  const kind = computer.form === undefined ? "" : `, a ${computer.form}`;
  if (computer.here && computers.length < 2) {
    return "";
  }
  if (computer.here) {
    return `It runs on this computer, ${called(computer, computers)}${kind}.`;
  }
  const isAwake = computer.state.kind === "awake";
  return `It runs on ${called(computer, computers)}${kind}, ${stateWords(computer)}${isAwake ? "" : ": no run starts until Instrument is open and awake there"}.`;
}

/** The computer that runs a schedule, by name. */
export async function computerNamed(runsOn: DeviceId): Promise<string> {
  return (
    computerWith(await listComputers(), runsOn)?.name ??
    "another of the user's computers"
  );
}

/** A computer's name, with its id where another has the same one. */
function called(computer: Computer, computers: readonly Computer[]): string {
  return sharesItsName(computer, computers)
    ? `${computer.name} (id ${computer.device})`
    : computer.name;
}

/** What `--on` takes for a computer: its name, or its id where that is shared. */
function nameToGive(
  computer: Computer,
  computers: readonly Computer[],
): string {
  return sharesItsName(computer, computers) ? computer.device : computer.name;
}

function sharesItsName(
  { device, name }: Computer,
  computers: readonly Computer[],
): boolean {
  return computers.some(
    (each) =>
      each.device !== device && each.name.toLowerCase() === name.toLowerCase(),
  );
}
