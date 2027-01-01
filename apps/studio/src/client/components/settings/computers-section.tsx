import { type AppListItem as App } from "@instrument-org/workspace/client";
import { featuresAtom } from "@/client/atoms/features";
import {
  SettingsButtonRow,
  SettingsCard,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRow,
  SettingsRowIcon,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { Button } from "@/client/components/ui/button";
import { AccountIcon } from "@/client/components/window/account-mark";
import { AppIcon } from "@/client/components/window/app-icon";
import { useAppsBySlug } from "@/client/components/window/apps-by-slug";
import { ConnectControls } from "@/client/components/window/connect-controls";
import {
  awayOf,
  runsOnComputer,
} from "@/client/components/window/schedule-computers";
import {
  type ScheduledChat,
  useScheduledChats,
} from "@/client/components/window/scheduled-chats";
import { displayLocale } from "@/client/lib/display-locale";
import { runTimeWords } from "@/shared/run-time-words";
import { useOpenGestures } from "@/client/hooks/use-open-target";
import { useMinuteClock } from "@/client/components/window/use-minute-clock";
import { osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APPS_HREF } from "@/shared/window/window-tab";
import { chatHref } from "@/shared/window/window-href";
import { APP_NAME } from "@instrument-org/shared";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react/ArrowsClockwise";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { CpuIcon } from "@phosphor-icons/react/Cpu";
import { DesktopIcon } from "@phosphor-icons/react/Desktop";
import { LaptopIcon } from "@phosphor-icons/react/Laptop";
import { MonitorIcon } from "@phosphor-icons/react/Monitor";
import { TrayArrowDownIcon } from "@phosphor-icons/react/TrayArrowDown";
import { useQuery } from "@tanstack/react-query";
import { differenceInCalendarDays } from "date-fns/differenceInCalendarDays";
import { dayOfYear, timeOfDay, weekday } from "@/client/lib/date-words";
import { useAtomValue } from "jotai";
import { useState } from "react";
import semver from "semver";

export type WorkspaceDevice =
  RPCOutput["workspace"]["devices"]["live"] extends AsyncIterable<
    (infer Device)[]
  >
    ? Device
    : never;

/** How long a computer's last launch stays “this week” before it is a date. */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Every computer using the Instrument folder, each with what it is and
 * whether it is awake, this one first; every other one opens to its own
 * page (`ComputerPage`), where that has anything the row doesn't.
 */
export function ComputersSection() {
  const { data: devices } = useQuery(
    rpcClient.workspace.devices.live.experimental_liveOptions(),
  );
  const [opened, setOpened] = useState<string>();
  const now = useMinuteClock().getTime();
  const computer = devices?.find(
    (device) => device.device === opened && !device.thisDevice,
  );
  if (devices && computer) {
    return (
      <ComputerPage
        computer={computer}
        devices={devices}
        onBack={() => {
          setOpened(undefined);
        }}
      />
    );
  }
  return (
    <SettingsPageBody>
      <SettingsPageHead title="Computers">
        The computers using your Instrument folder.
      </SettingsPageHead>
      {devices && devices.length > 0 ? (
        <SettingsCard>
          {devices.map((device) => (
            <ComputerRow
              computer={device}
              key={device.device}
              now={now}
              onOpen={() => {
                setOpened(device.device);
              }}
            />
          ))}
        </SettingsCard>
      ) : null}
    </SettingsPageBody>
  );
}

function ComputerRow({
  computer,
  now,
  onOpen,
}: {
  computer: WorkspaceDevice;
  now: number;
  onOpen: () => void;
}) {
  const { apps, scheduled } = useShownOf(computer);
  // One that has written no status has only when it was last seen to say.
  const hasPage =
    !computer.thisDevice &&
    (computer.state !== undefined ||
      (computer.models?.length ?? 0) > 0 ||
      apps.length > 0 ||
      scheduled.length > 0);
  const props = {
    description: computerRowLine(computer, now),
    lead: (
      <SettingsRowIcon>
        <DeviceIcon form={computer.form} />
      </SettingsRowIcon>
    ),
    title: computer.name,
  };
  return hasPage ? (
    <SettingsButtonRow onClick={onOpen} {...props}>
      <CaretRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
    </SettingsButtonRow>
  ) : (
    <SettingsRow {...props} />
  );
}

/** What a computer's page lists of the workspace: its apps with a standing there, and the scheduled chats it runs. */
function useShownOf(computer: WorkspaceDevice) {
  const { data: signIns } = useQuery(
    rpcClient.workspace.apps.live.signInsOn.experimental_liveOptions({
      input: { device: computer.device },
    }),
  );
  const { data: list } = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const { now, scheduled } = useScheduledChats();
  return {
    apps: appsThere(list?.apps ?? [], signIns ?? []),
    now,
    scheduled: scheduled.filter(({ schedule }) =>
      runsOnComputer(computer, schedule.runsOn),
    ),
  };
}

export function DeviceIcon({
  className,
  form,
}: {
  className?: string;
  form: WorkspaceDevice["form"];
}) {
  switch (form) {
    case "desktop": {
      return <DesktopIcon className={className} />;
    }
    case "laptop": {
      return <LaptopIcon className={className} />;
    }
    case undefined: {
      return <MonitorIcon className={className} />;
    }
  }
}

/**
 * The line under a device's name: this computer as its system names it, and
 * another computer's state from its status file, or when it last ran the app
 * where it writes none.
 */
export function deviceLine(
  device: WorkspaceDevice,
  now: number,
): string | undefined {
  if (device.thisDevice) {
    return osConventions().computer;
  }
  if (device.state) {
    switch (device.state.state) {
      case "awake": {
        return "Awake";
      }
      case "asleep": {
        return `Asleep since ${sinceWords(new Date(device.state.since), now)}`;
      }
      case "closed": {
        return "Closed";
      }
    }
  }
  if (device.seenAt === undefined) {
    return undefined;
  }
  // A computer writes when it last ran the app once a week, so a date within
  // the week says no more than this.
  return now - device.seenAt < WEEK_MS
    ? "Seen this week"
    : `Last seen ${dayOfYear(device.seenAt, now)}`;
}

/**
 * A computer's line in the list: `deviceLine`, and for another computer
 * awake with turns running there, that it is busy.
 */
export function computerRowLine(
  device: WorkspaceDevice,
  now: number,
): string | undefined {
  const line = deviceLine(device, now);
  return !device.thisDevice &&
    device.state?.state === "awake" &&
    (device.state.busy ?? 0) > 0
    ? `${line ?? ""} · Busy`
    : line;
}

/** A moment as “since” reads it: a time today, then yesterday, a weekday, a date. */
function sinceWords(date: Date, now: number): string {
  const days = differenceInCalendarDays(now, date);
  if (days <= 0) {
    return timeOfDay(date);
  }
  if (days === 1) {
    return "yesterday";
  }
  return days < 7 ? weekday(date, "long") : dayOfYear(date, now);
}

type AskedWork =
  RPCOutput["workspace"]["devices"]["running"] extends AsyncIterable<
    (infer Work)[]
  >
    ? Work
    : never;

type SignInThere =
  RPCOutput["workspace"]["apps"]["live"]["signInsOn"] extends AsyncIterable<
    (infer Standing)[]
  >
    ? Standing
    : never;

/**
 * How long a computer that asked another one for a task or a message waits
 * for an answer before taking it back (`GIVE_UP_MS` in the workspace
 * package), in words.
 */
const GIVE_UP_WORDS = "10 minutes";

/** How many of a computer's models its row names before “and N more”. */
const MODELS_NAMED = 3;

/**
 * Another computer using the Instrument folder, from what it writes there:
 * whether it is awake and since when, its Instrument against this one's,
 * whether it takes tasks and messages (with the `other_computers` flag on,
 * which offers other computers at all), what it is running from the
 * workspace's chats, the scheduled chats it runs, where its apps stand
 * there, and its models.
 */
export function ComputerPage({
  computer,
  devices,
  onBack,
}: {
  computer: WorkspaceDevice;
  /** Every device using the workspace, to name the one a task came from. */
  devices: WorkspaceDevice[];
  onBack: () => void;
}) {
  const offersComputers = useAtomValue(featuresAtom).other_computers === true;
  const { data: version } = useQuery(
    rpcClient.preferences.getAppVersion.queryOptions(),
  );
  const { data: running } = useQuery(
    rpcClient.workspace.devices.running.experimental_liveOptions({
      input: { device: computer.device },
    }),
  );
  const { apps, now: scheduledNow, scheduled } = useShownOf(computer);
  const now = useMinuteClock().getTime();
  const state = computer.state;
  const isAwake = state?.state === "awake";
  const takesWork = state?.takesTasks === true && state.takesTurns;
  const hereVersion = version?.version;
  const missing = missingWork(computer);
  const updateToSend =
    offersComputers &&
    missing !== undefined &&
    isOlder(state?.app, hereVersion);

  return (
    <SettingsPageBody>
      <SettingsPageHead
        back={{ label: "Computers", onClick: onBack }}
        title={computer.name}
      />
      <SettingsCard>
        <SettingsRow
          description={stateLine(computer, now)}
          lead={
            <SettingsRowIcon>
              <DeviceIcon form={computer.form} />
            </SettingsRowIcon>
          }
          title={stateTitle(computer, now)}
        />
        {state?.app === undefined ? null : (
          <SettingsRow
            description={
              updateToSend
                ? `Update ${APP_NAME} on ${computer.name} to send it ${missing}.`
                : versionLine(state.app, hereVersion)
            }
            lead={
              <SettingsRowIcon>
                <ArrowsClockwiseIcon />
              </SettingsRowIcon>
            }
            title={`${APP_NAME} ${state.app}`}
          />
        )}
        {offersComputers && takesWork && !isAwake ? (
          <SettingsRow
            description={`If ${computer.name} hasn’t woken by then, you can run them on ${osConventions().thisComputer} instead.`}
            lead={
              <SettingsRowIcon>
                <ClockIcon />
              </SettingsRowIcon>
            }
            title={`Tasks and messages wait ${GIVE_UP_WORDS}`}
          />
        ) : offersComputers && takesWork ? (
          <SettingsRow
            description="Chats on your other computers can send it work."
            lead={
              <SettingsRowIcon>
                <TrayArrowDownIcon />
              </SettingsRowIcon>
            }
            title="Takes tasks and messages"
          />
        ) : null}
      </SettingsCard>
      {scheduled.length > 0 ? (
        <SettingsSection
          count={scheduled.length}
          description={
            awayOf(computer) === "closed" &&
            scheduled.some(({ schedule }) => !schedule.paused)
              ? `These won’t run until ${APP_NAME} is open on ${computer.name}.`
              : undefined
          }
          title="Scheduled chats"
        >
          <SettingsCard>
            {scheduled.map((row) => (
              <ScheduledThereRow
                key={row.chat.id}
                now={scheduledNow}
                {...row}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}
      {/* A computer asleep or closed runs nothing, whatever a turn
          it slept through left in the records. */}
      {isAwake && running && running.length > 0 ? (
        <SettingsSection count={running.length} title="Running now">
          <SettingsCard>
            {running.map((work) => (
              <RunningRow
                devices={devices}
                key={`${work.chatId}/${work.sessionId ?? ""}`}
                work={work}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}
      {apps.length > 0 ? (
        <SettingsSection
          count={apps.length}
          description={
            state && !isAwake
              ? `As of ${sinceWords(new Date(state.since), now)}`
              : undefined
          }
          title="Apps"
        >
          <SettingsCard>
            {apps.map(({ app, there }) => (
              <AppThereRow app={app} key={app.slug} there={there} />
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}
      {computer.models && computer.models.length > 0 ? (
        <SettingsSection title="Models">
          <SettingsCard>
            <SettingsRow
              description={modelsLine(computer.models)}
              lead={
                <SettingsRowIcon>
                  <CpuIcon />
                </SettingsRowIcon>
              }
              title={
                computer.models.length === 1
                  ? "1 model"
                  : `${computer.models.length.toString()} models`
              }
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </SettingsPageBody>
  );
}

/** The state row's title: awake, asleep or closed, or when it was last seen where it writes no status. */
function stateTitle(computer: WorkspaceDevice, now: number): string {
  switch (computer.state?.state) {
    case "awake": {
      return "Awake";
    }
    case "asleep": {
      return "Asleep";
    }
    case "closed": {
      return "Closed";
    }
    case undefined: {
      return computer.seenAt === undefined
        ? "Not heard from yet"
        : `Last seen ${sinceWords(new Date(computer.seenAt), now)}`;
    }
  }
}

/** Since when it has been so, and whether it runs on battery. */
function stateLine(computer: WorkspaceDevice, now: number): string | undefined {
  const state = computer.state;
  if (!state) {
    return undefined;
  }
  return [
    `Since ${sinceWords(new Date(state.since), now)}`,
    state.power === "battery"
      ? "On battery"
      : state.power === "plugged-in"
        ? "Plugged in"
        : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
}

/** What another computer does not take of the work this one could send it, in words, or none where it takes both. */
function missingWork(computer: WorkspaceDevice): string | undefined {
  const tasks = computer.state?.takesTasks === true;
  const turns = computer.state?.takesTurns === true;
  if (tasks && turns) {
    return undefined;
  }
  return tasks ? "messages" : turns ? "tasks" : "tasks and messages";
}

/** Whether `there` is an older version than `here`, where both read as versions. */
function isOlder(there: string | undefined, here: string | undefined): boolean {
  return (
    there !== undefined &&
    here !== undefined &&
    semver.valid(there) !== null &&
    semver.valid(here) !== null &&
    semver.lt(there, here)
  );
}

/** The version row's line: the same as this computer's, or this computer's own. */
function versionLine(
  there: string,
  here: string | undefined,
): string | undefined {
  if (here === undefined) {
    return undefined;
  }
  return there === here
    ? `Same version as ${osConventions().thisComputer}`
    : `${osConventions().computer} has ${APP_NAME} ${here}`;
}

/** Its models by name, its default first, the first few and how many more. */
function modelsLine(models: NonNullable<WorkspaceDevice["models"]>): string {
  const names = [
    ...models.filter((model) => model.default === true),
    ...models.filter((model) => model.default !== true),
  ].map((model) => model.name);
  const shown = names.slice(0, MODELS_NAMED);
  const more = names.length - shown.length;
  return more > 0
    ? `${shown.join(", ")} and ${more.toString()} more`
    : shown.length > 1
      ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1) ?? ""}`
      : (shown[0] ?? "");
}

/** The workspace's apps with a standing on the other computer, connected there first. */
function appsThere(
  apps: App[],
  signIns: SignInThere[],
): { app: App; there: SignInThere }[] {
  const paired = signIns.flatMap((there) => {
    const app = apps.find((each) => each.slug === there.slug);
    return app ? [{ app, there }] : [];
  });
  return [
    ...paired.filter(({ there }) => there.status === "connected"),
    ...paired.filter(({ there }) => there.status !== "connected"),
  ];
}

/** Where an app stands on the other computer, as the Apps page words a standing. */
function standingWords(there: SignInThere): string {
  switch (there.status) {
    case "connected": {
      return there.account === undefined
        ? "Connected"
        : `Connected as ${there.account}`;
    }
    case "failed": {
      return "Couldn’t connect";
    }
    case "needs-approval": {
      return "Needs permission";
    }
    case "needs-key": {
      return "Needs a key";
    }
    case "needs-sign-in": {
      return "Needs a sign-in";
    }
    default: {
      return "Not connected";
    }
  }
}

/**
 * An app as it stands on the other computer, and for one connected there on
 * its setup as it is here and not connected here, Connect here: the app's
 * own sign-in where it signs in, else its page, where its key or go-ahead
 * is asked for.
 */
function AppThereRow({ app, there }: { app: App; there: SignInThere }) {
  const page = useOpenGestures(
    { href: `${APPS_HREF}/${app.slug}`, kind: "screen" },
    { isLink: true },
  );
  const drawn = useAppsBySlug().get(app.slug);
  const name = drawn?.title ?? app.name;
  const isConnectedThere = there.status === "connected";
  const isConnectedHere = app.connectedHere;
  const offersConnect = isConnectedThere && there.current && !isConnectedHere;
  const signsIn =
    app.type === "web" ||
    (app.type !== "cli" && "authKind" in app && app.authKind === "oauth");
  return (
    <SettingsRow
      description={
        isConnectedThere
          ? `${standingWords(there)} · ${isConnectedHere ? `Also on ${osConventions().thisComputer}` : `Not connected on ${osConventions().thisComputer}`}`
          : standingWords(there)
      }
      lead={
        <AccountIcon face={drawn?.face} size={16}>
          <AppIcon
            className="size-8"
            icon={app.icon}
            name={app.name}
            plate
            site={app.site}
          />
        </AccountIcon>
      }
      title={name}
    >
      {offersConnect ? (
        signsIn ? (
          <ConnectControls
            kind={app.type === "web" ? "web" : "sign-in"}
            label="Connect here"
            name={name}
            primary={false}
            slug={app.slug}
          />
        ) : (
          <Button
            onAuxClick={page.onAuxClick}
            onClick={page.onClick}
            size="sm"
            variant="outline"
          >
            Connect here
          </Button>
        )
      ) : null}
    </SettingsRow>
  );
}

/** A scheduled chat it runs, with its next run, opening the chat. */
function ScheduledThereRow({
  chat,
  next,
  now,
  schedule,
}: ScheduledChat & { now: number }) {
  const gestures = useOpenGestures({ href: chatHref(chat.id), kind: "screen" });
  return (
    <SettingsButtonRow
      description={
        schedule.paused ? "Paused" : runTimeWords(next, now, displayLocale)
      }
      lead={
        <SettingsRowIcon>
          <ClockIcon />
        </SettingsRowIcon>
      }
      onAuxClick={gestures.onAuxClick}
      onClick={gestures.onClick}
      onContextMenu={gestures.onContextMenu}
      title={chat.title}
    >
      <CaretRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
    </SettingsButtonRow>
  );
}

/** A task or a chat's turn running there, opening its chat. */
function RunningRow({
  devices,
  work,
}: {
  devices: WorkspaceDevice[];
  work: AskedWork;
}) {
  const gestures = useOpenGestures({
    href: chatHref(work.chatId),
    kind: "screen",
  });
  const sender = devices.find((device) => device.device === work.from);
  const from = sender?.thisDevice
    ? osConventions().thisComputer
    : (sender?.name ?? "another computer");
  return (
    <SettingsButtonRow
      description={
        work.kind === "task" ? `Task sent from ${from}` : `Sent from ${from}`
      }
      lead={
        <SettingsRowIcon>
          <ChatCircleIcon />
        </SettingsRowIcon>
      }
      onAuxClick={gestures.onAuxClick}
      onClick={gestures.onClick}
      onContextMenu={gestures.onContextMenu}
      title={work.title ?? "New chat"}
    >
      <CaretRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
    </SettingsButtonRow>
  );
}
