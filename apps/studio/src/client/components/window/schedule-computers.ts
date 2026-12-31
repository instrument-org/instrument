import { osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { type Schedule } from "@instrument-org/workspace/client";
import { useQueries, useQuery } from "@tanstack/react-query";

type WorkspaceDevice =
  RPCOutput["workspace"]["devices"]["live"] extends AsyncIterable<
    (infer Device)[]
  >
    ? Device
    : never;

/** The computer a schedule runs on, as the places a schedule shows name it. */
export interface ScheduleComputer {
  /** Why nothing can run there now; absent while it is awake, and on this computer. */
  away?: "asleep" | "closed";
  /** What kind of computer it is, for its icon. */
  form: WorkspaceDevice["form"];
  isHere: boolean;
  /** Its name mid-sentence: "this Mac", "Nora’s iMac". */
  name: string;
}

/** The computers using the Instrument folder, this one first; nothing before they are read. */
function useComputers(): WorkspaceDevice[] | undefined {
  return useQuery(rpcClient.workspace.devices.live.experimental_liveOptions())
    .data;
}

/**
 * The computer each of these schedules runs on. Nothing for one that runs
 * here while this is the only computer using the Instrument folder, whose
 * person never needs the idea, and nothing before the answer comes.
 */
export function useScheduleComputers(
  schedules: readonly Schedule[],
): (schedule: Schedule) => ScheduleComputer | undefined {
  const computers = useComputers();
  // One that isn't listed hasn't been used in a month, or is an earlier
  // install here that can't be told for certain from another computer.
  const unlisted = computers
    ? [...new Set(schedules.map(({ runsOn }) => runsOn))].filter(
        (device) => !computerWith(computers, device),
      )
    : [];
  const names = useQueries({
    queries: unlisted.map((device) =>
      rpcClient.workspace.chats.computer.queryOptions({
        input: { device },
      }),
    ),
  });
  return ({ runsOn }) => {
    const computer = computers && computerWith(computers, runsOn);
    if (computer?.thisDevice) {
      return computers && computers.length > 1
        ? {
            form: computer.form,
            isHere: true,
            name: osConventions().thisComputer,
          }
        : undefined;
    }
    if (computer) {
      const away = awayOf(computer);
      const here = computers.find(({ thisDevice }) => thisDevice);
      return {
        ...(away && { away }),
        form: computer.form,
        isHere: false,
        // Its own name would read as this computer's.
        name: computer.name === here?.name ? "another computer" : computer.name,
      };
    }
    const named = names[unlisted.indexOf(runsOn)]?.data;
    return (
      named && {
        away: "closed",
        form: undefined,
        isHere: false,
        name: named.name,
      }
    );
  };
}

/** The computer a device is on, among `computers`: its own entry, or the one of another install there. */
function computerWith(
  computers: readonly WorkspaceDevice[],
  device: Schedule["runsOn"],
): WorkspaceDevice | undefined {
  return computers.find(
    (each) => each.device === device || each.installs.includes(device),
  );
}

/** Why a computer runs nothing now: a build that writes no status runs no schedules at all. */
function awayOf({
  isBehind,
  state,
}: WorkspaceDevice): ScheduleComputer["away"] {
  if (isBehind || state?.state === "awake") {
    return undefined;
  }
  return state?.state ?? "closed";
}

/** What keeps the computer from running a schedule: "Instrument is closed on Nora’s iMac". */
export function awayLine({
  away,
  name,
}: Pick<ScheduleComputer, "name"> & {
  away: NonNullable<ScheduleComputer["away"]>;
}): string {
  if (away === "closed") {
    return `${APP_NAME} is closed on ${name}`;
  }
  // The words for a computer with no name of its own open the line.
  return `${name.replace(/^another/, "Another")} is asleep`;
}

/** One of the person's computers as a schedule's Runs On menu lists it. */
export interface RunsOnChoice {
  device: Schedule["runsOn"];
  form: WorkspaceDevice["form"];
  isCurrent: boolean;
  isHere: boolean;
  /** Whether its Instrument is too old to run a schedule. */
  isTooOld: boolean;
  name: string;
  /** How it stands, at the row's end. */
  state: string;
}

/** Every computer a schedule could run on, for its Runs On menu: none while there is only this one to run it. */
export function useRunsOnChoices(
  runsOn: Schedule["runsOn"] | undefined,
): RunsOnChoice[] {
  const computers = useComputers() ?? [];
  const current =
    runsOn === undefined ? undefined : computerWith(computers, runsOn);
  return computers.length > 1
    ? computers.map((computer) => ({
        device: computer.device,
        form: computer.form,
        isCurrent: computer === current,
        isHere: computer.thisDevice,
        isTooOld: !computer.runsSchedules,
        name: computer.name,
        state: stateWord(computer),
      }))
    : [];
}

function stateWord(computer: WorkspaceDevice): string {
  if (computer.thisDevice) {
    return osConventions().computer;
  }
  if (!computer.runsSchedules) {
    return "Needs an update";
  }
  switch (awayOf(computer)) {
    case "asleep": {
      return "Asleep";
    }
    case "closed": {
      return "Closed";
    }
    case undefined: {
      return "Awake";
    }
  }
}
