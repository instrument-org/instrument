import {
  shownName,
  APP_NAME,
  SANDBOX_OFF_URL,
  WINDOWS_SANDBOX_URL,
} from "@instrument-org/shared";
import { SendReportButton } from "@/client/components/report-error-button";
import { conditionReport } from "@/client/lib/problem-reports";
import { FolderRow } from "@/client/components/folder-row";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { LocationPlace } from "@/client/components/settings/location-place";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsButtonRow,
  SettingsCard,
  SettingsCardPart,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRow,
  SettingsRowIcon,
  SettingsRowLogo,
  SettingsSection,
  SettingsSwitchRow,
} from "@/client/components/settings/settings-layout";
import { ExternalLink } from "@/client/components/external-link";
import { Alert } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Switch } from "@/client/components/ui/switch";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/client/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { useComputerVolumes } from "@/client/components/window/computer-volumes";
import { isInside } from "@/shared/window/host-path";
import { windowApi } from "@/shared/window-api";
import { displayPath } from "@/client/lib/path-utils";
import { privacyPaneForApp } from "@/client/lib/privacy-pane";
import { isLinux, isMacOS, isWindows } from "@/client/lib/utils";
import {
  refreshPermissions,
  useRefreshPermissionsOnChange,
} from "@/client/hooks/use-refresh-permissions-on-change";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { SANDBOX_OFF_COPY, SANDBOX_OFF_REASONS } from "@/shared/sandbox-off";
import { MacAppIcon } from "@/client/components/mac-app-icon";
import { GenericAppIcon } from "@/client/components/icons/generic-app-icon";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CloudIcon } from "@phosphor-icons/react/Cloud";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { FoldersIcon } from "@phosphor-icons/react/Folders";
import { NetworkIcon } from "@phosphor-icons/react/Network";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { HardDriveIcon } from "@phosphor-icons/react/HardDrive";
import { HouseIcon } from "@phosphor-icons/react/House";
import { ImagesIcon } from "@phosphor-icons/react/Images";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { KeyIcon } from "@phosphor-icons/react/Key";
import { MapPinIcon } from "@phosphor-icons/react/MapPin";
import { FolderDashedIcon } from "@phosphor-icons/react/FolderDashed";
import { MinusCircleIcon } from "@phosphor-icons/react/MinusCircle";
import { MusicNotesIcon } from "@phosphor-icons/react/MusicNotes";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { ShieldWarningIcon } from "@phosphor-icons/react/ShieldWarning";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { PERMISSION_LEVEL_WORDS } from "@instrument-org/workspace/client";

type View = RPCOutput["workspace"]["permissions"]["get"];
type Level = View["folders"][number]["level"];
type Place = View["places"][number];
type Folder = View["folders"][number];

const LEVEL_LABELS = PERMISSION_LEVEL_WORDS satisfies Record<Level, string>;

const LEVELS = ["allow", "ask", "never"] satisfies Level[];

/** The dot before an answer's word, so the ones that differ from Ask first show at a glance. */
const LEVEL_DOTS = {
  allow: "bg-brand-500",
  ask: "bg-foreground/25",
  never: "bg-destructive",
} satisfies Record<Level, string>;

/** The places the list always draws, in its order; the Instrument folder is with the folders every chat can use. */
const PLACE_ORDER = [
  "desktop",
  "documents",
  "downloads",
  "icloud",
  "cloudStorage",
  "drives",
  "appFiles",
  "photos",
  "mediaLibraries",
  "passwords",
] as const;

/**
 * The folders the person answered for, each under the place it is in: the
 * deepest place holding it, where places sit one inside another (iCloud
 * Drive in the apps' Library). A folder in no place is the list's to put at
 * its end.
 */
function nestFolders(places: Place[], folders: Folder[]) {
  const under = new Map<Place["id"], Folder[]>();
  const elsewhere: Folder[] = [];
  for (const folder of folders) {
    const holder = places
      .flatMap((place) =>
        place.paths
          .filter((placePath) => isInside(folder.path, placePath))
          .map((placePath) => ({ length: placePath.length, place })),
      )
      .toSorted((a, b) => b.length - a.length)[0]?.place;
    if (holder) {
      under.set(holder.id, [...(under.get(holder.id) ?? []), folder]);
    } else {
      elsewhere.push(folder);
    }
  }
  return { elsewhere, under };
}

export function PermissionsSection() {
  const queryClient = useQueryClient();
  const [confirmingWithoutAsking, setConfirmingWithoutAsking] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const { data: view } = useQuery(
    rpcClient.workspace.permissions.get.queryOptions(),
  );
  // What macOS keeps out of what the person allowed, asked again as the
  // window comes back from System Settings.
  const { data: macos } = useQuery({
    ...rpcClient.workspace.permissions.macos.queryOptions(),
    refetchOnWindowFocus: "always",
  });
  // Asked again as the window comes back from wherever a folder was moved.
  const { data: missingFolders = [] } = useQuery({
    ...rpcClient.workspace.permissions.missingFolders.queryOptions(),
    refetchOnWindowFocus: "always",
  });
  const blockedByMacos = (path: string) =>
    (macos?.folders ?? []).some(
      (root) => isInside(path, root) || isInside(root, path),
    );
  useRefreshPermissionsOnChange();
  const refresh = () => refreshPermissions(queryClient);
  const onError = (error: Error) => {
    toast.error("Couldn’t change that setting", { cause: error });
  };
  const setPlace = useMutation(
    rpcClient.workspace.permissions.setPlace.mutationOptions({
      onError,
      onSuccess: refresh,
    }),
  );
  const setFolder = useMutation(
    rpcClient.workspace.permissions.setFolder.mutationOptions({
      onError,
      onSuccess: refresh,
    }),
  );
  const removeFolder = useMutation(
    rpcClient.workspace.permissions.removeFolder.mutationOptions({
      onError,
      onSuccess: refresh,
    }),
  );
  const setApp = useMutation(
    rpcClient.workspace.permissions.setApp.mutationOptions({
      onError,
      onSuccess: refresh,
    }),
  );
  const removeApp = useMutation(
    rpcClient.workspace.permissions.removeApp.mutationOptions({
      onError,
      onSuccess: refresh,
    }),
  );
  const setLocation = useMutation(
    rpcClient.workspace.permissions.setLocation.mutationOptions({
      onError,
      onSuccess: refresh,
    }),
  );
  const askSystemForLocation = useMutation(
    rpcClient.personLocation.askSystem.mutationOptions(),
  );
  const setDangerouslyAllowEveryFolder = useMutation(
    rpcClient.workspace.permissions.setDangerouslyAllowEveryFolder.mutationOptions(
      {
        onError,
        onSuccess: refresh,
      },
    ),
  );

  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const hasAlwaysOpenLinks =
    (preferences?.alwaysOpenAppLinkSchemes ?? []).length > 0;
  const reset = useMutation({
    mutationFn: async () => {
      if (hasAlwaysOpenLinks) {
        await rpcClient.utils.forgetAlwaysOpenAppLinks.call({});
      }
      return rpcClient.workspace.permissions.reset.call();
    },
    onError,
    onSuccess: refresh,
  });

  if (!view) {
    return null;
  }

  const addFolder = async () => {
    const picked = await rpcClient.utils.showFolderPicker.call({
      buttonLabel: "Add",
    });
    if (!picked) {
      return;
    }
    setFolder.mutate({ level: "allow", path: picked.path });
  };

  const withoutAsking = view.dangerouslyAllowEveryFolder;
  const placeById = new Map(view.places.map((place) => [place.id, place]));
  const places = PLACE_ORDER.flatMap((id) => {
    const place = placeById.get(id);
    return place ? [place] : [];
  });
  const { elsewhere, under } = nestFolders(places, view.folders);
  const folderRow = (folder: Folder, { indent }: { indent: boolean }) => {
    const isHome = folder.path === view.home;
    const remove = () => {
      removeFolder.mutate({ path: folder.path });
    };
    return (
      <FolderRow
        variant="settings"
        end={
          <LevelSelect
            label={shownName(folder.path)}
            level={folder.level}
            onRemove={remove}
            onSelect={(level) => {
              setFolder.mutate({ level, path: folder.path });
            }}
          />
        }
        indent={indent}
        key={folder.path}
        {...(missingFolders.includes(folder.path)
          ? { note: <FolderNotFound /> }
          : folder.level === "allow" && blockedByMacos(folder.path)
            ? { note: <BlockedByMacos pane="FilesAndFolders" /> }
            : {})}
        menu={[
          {
            icon: <MinusCircleIcon className="size-4" />,
            label: "Remove",
            onSelect: remove,
          },
        ]}
        {...(isHome
          ? {
              mark: (
                <SettingsRowIcon>
                  <HouseIcon />
                </SettingsRowIcon>
              ),
            }
          : {})}
        path={folder.path}
      />
    );
  };

  const resetDialog = (
    <AlertDialog onOpenChange={setConfirmingReset} open={confirmingReset}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reset permissions?</AlertDialogTitle>
          <AlertDialogDescription>
            {`All permissions go back to how they were when you installed ${APP_NAME}, and chats will ask again before using anything you allowed.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              reset.mutate();
            }}
            variant="destructive"
          >
            Reset
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  if (view.unread) {
    return (
      <SettingsPageBody>
        <SettingsPageHead title="Permissions" />
        <Alert role="alert" variant="warning-note">
          <ShieldWarningIcon />
          <div className="flex gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">Your permissions couldn’t be read</p>
              <p className="text-muted-foreground">
                Chats can’t use the folders or apps on this computer until you
                reset permissions.
              </p>
            </div>
            <Button
              className="self-center"
              onClick={() => {
                setConfirmingReset(true);
              }}
              size="sm"
              {...settingAnchor("reset-permissions")}
            >
              Reset permissions…
            </Button>
          </div>
        </Alert>
        {resetDialog}
      </SettingsPageBody>
    );
  }

  return (
    <SettingsPageBody>
      <SettingsPageHead title="Permissions">
        {/* copy: neil */}
        {`${APP_NAME} asks before using a folder or app for the first time. You can change what’s allowed here.`}
      </SettingsPageHead>
      {view.sandboxOff === "windows" ? (
        <Alert role="note" variant="note">
          <InfoIcon />
          <p>
            {`On Windows, ${APP_NAME}’s built-in tools follow this list, but programs it runs, including its Python and Node scripts, can reach any file you can.`}{" "}
            <Button asChild variant="inline-link">
              <ExternalLink
                addReferral={false}
                href={WINDOWS_SANDBOX_URL}
                target="_blank"
              >
                Learn more
              </ExternalLink>
            </Button>
          </p>
        </Alert>
      ) : view.sandboxOff ? (
        <SandboxOffWarning off={view.sandboxOff} />
      ) : null}
      <SettingsSection
        actions={
          <div
            className="flex items-center gap-1.5"
            {...settingAnchor("use-folders-without-asking")}
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button aria-label="More" size="icon-sm">
                  <DotsThreeIcon className="size-4" weight="bold" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {withoutAsking ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      setDangerouslyAllowEveryFolder.mutate({
                        dangerouslyAllowEveryFolder: false,
                      });
                    }}
                  >
                    <ShieldWarningIcon className="size-4" />
                    <span>Ask Before Using Folders</span>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onSelect={() => {
                      setConfirmingWithoutAsking(true);
                    }}
                    variant="destructive"
                  >
                    <ShieldWarningIcon className="size-4" />
                    <span>Use Folders Without Asking…</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              onClick={() => {
                void addFolder();
              }}
              size="sm"
            >
              <PlusIcon />
              Add folder…
            </Button>
          </div>
        }
        title="Folders"
      >
        {withoutAsking ? (
          <Alert role="status" variant="warning-note">
            <ShieldWarningIcon />
            <div className="flex gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {`${APP_NAME} uses folders without asking`}
                </p>
                <p className="text-muted-foreground">
                  It reads and changes any folder that isn’t marked{" "}
                  {LEVEL_LABELS.never}. It still asks before using your
                  passwords and keys.
                </p>
              </div>
              <Button
                className="self-center"
                onClick={() => {
                  setDangerouslyAllowEveryFolder.mutate({
                    dangerouslyAllowEveryFolder: false,
                  });
                }}
                size="sm"
              >
                Turn off
              </Button>
            </div>
          </Alert>
        ) : null}
        <SettingsCard className={cn(withoutAsking && "opacity-45")}>
          {places.map((place) => [
            <PlaceRow
              blocked={
                place.level === "allow" && place.paths.some(blockedByMacos)
              }
              home={view.home}
              key={place.id}
              onSelect={(level) => {
                if (place.id !== "output") {
                  setPlace.mutate({ id: place.id, level });
                }
              }}
              place={place}
            />,
            ...(under.get(place.id) ?? []).map((folder) =>
              folderRow(folder, { indent: true }),
            ),
          ])}
          {elsewhere.map((folder) => folderRow(folder, { indent: false }))}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        className={cn(withoutAsking && "opacity-45")}
        title="Apps"
      >
        <SettingsCard>
          {view.apps.length === 0 ? (
            <p className="p-4 text-caption text-muted-foreground">
              {`${APP_NAME} hasn’t asked to control any apps yet.`}
            </p>
          ) : (
            view.apps.map((app) => (
              <SettingsRow
                description={
                  app.level === "allow" && macos?.apps.includes(app.name) ? (
                    <BlockedByMacos pane={privacyPaneForApp(app.name)} />
                  ) : undefined
                }
                key={app.name}
                lead={
                  <SettingsRowLogo>
                    <MacAppIcon app={app.name} />
                  </SettingsRowLogo>
                }
                title={app.name}
              >
                <LevelSelect
                  label={app.name}
                  level={app.level}
                  onRemove={() => {
                    removeApp.mutate({ name: app.name });
                  }}
                  onSelect={(level) => {
                    setApp.mutate({ level, name: app.name });
                  }}
                />
              </SettingsRow>
            ))
          )}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Location">
        <SettingsCard {...settingAnchor("location")}>
          <SettingsRow
            description={
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0">
                  {isMacOS()
                    ? "Exact or estimated"
                    : "From your internet address"}
                </span>
                <LocationPlace />
              </span>
            }
            lead={
              <SettingsRowIcon>
                <MapPinIcon />
              </SettingsRowIcon>
            }
            title="Your location"
          >
            <LevelSelect
              label="Your location"
              level={view.location}
              onSelect={(level) => {
                setLocation.mutate({ level });
                if (level === "allow") {
                  askSystemForLocation.mutate({});
                }
              }}
            />
          </SettingsRow>
          <ShareRegionRow />
        </SettingsCard>
      </SettingsSection>
      {isMacOS() && <LocalNetworkSection />}
      <AlwaysOpenAppLinks />
      {/* The page's foot: what no answer above changes, then starting over,
          20px under it. */}
      <div className="flex flex-col gap-5">
        <EveryChatCanUse
          appFiles={placeById.get("appFiles")?.level}
          output={placeById.get("output")?.paths[0]}
          places={view.alwaysOpen}
        />
        {view.untouched && !hasAlwaysOpenLinks ? null : (
          <Button
            // Its words, not its box, line up with the column's left edge.
            className="-ml-3 self-start"
            onClick={() => {
              setConfirmingReset(true);
            }}
            size="sm"
            variant="ghost-destructive"
            {...settingAnchor("reset-permissions")}
          >
            Reset permissions…
          </Button>
        )}
      </div>
      {resetDialog}
      <AlertDialog
        onOpenChange={setConfirmingWithoutAsking}
        open={confirmingWithoutAsking}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use folders without asking?</AlertDialogTitle>
            <AlertDialogDescription>
              {`${APP_NAME} will read and change any folder that isn’t marked ${LEVEL_LABELS.never}, without checking with you first. It still asks before using your passwords and keys.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDangerouslyAllowEveryFolder.mutate({
                  dangerouslyAllowEveryFolder: true,
                });
              }}
              variant="destructive"
            >
              Use Without Asking
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsPageBody>
  );
}

/** The switch for telling chats the country the computer is set to. */
function ShareRegionRow() {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const setShare = useMutation(
    rpcClient.preferences.setShareRegionWithChats.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );
  const region = windowApi()?.systemRegion;
  const country =
    region && new Intl.DisplayNames(["en"], { type: "region" }).of(region);
  return (
    <SettingsSwitchRow
      description={`Get answers that fit the country your computer is set to${country ? `: ${country}` : ""}.`}
      lead={
        <SettingsRowIcon>
          <GlobeIcon />
        </SettingsRowIcon>
      }
      title="Share your region with chats"
      {...settingAnchor("share-region")}
    >
      <Switch
        aria-label="Share your region with chats"
        checked={preferences?.shareRegionWithChats !== false}
        disabled={setShare.isPending}
        onCheckedChange={(enabled) => {
          setShare.mutate({ enabled });
        }}
      />
    </SettingsSwitchRow>
  );
}

/**
 * The apps whose links in a reply open without asking, chosen with the box
 * in the question a link to another app asks, each with a way to be asked
 * again. Drawn only once there is one.
 */
function AlwaysOpenAppLinks() {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const schemes = preferences?.alwaysOpenAppLinkSchemes ?? [];
  if (schemes.length === 0) {
    return null;
  }
  return (
    <SettingsSection title="Open links without asking">
      <SettingsCard {...settingAnchor("open-links-without-asking")}>
        {schemes.map((scheme) => (
          <AlwaysOpenAppLinkRow key={scheme} scheme={scheme} />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}

function AlwaysOpenAppLinkRow({ scheme }: { scheme: string }) {
  const { data: target } = useQuery(
    rpcClient.utils.appForLink.queryOptions({
      input: { url: scheme },
      staleTime: Infinity,
    }),
  );
  const forget = useMutation(
    rpcClient.utils.forgetAlwaysOpenAppLinks.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );
  return (
    <SettingsRow
      lead={
        <SettingsRowLogo>
          {target?.iconUrl ? (
            <img alt="" className="size-5 rounded-xs" src={target.iconUrl} />
          ) : (
            <GenericAppIcon className="size-5" />
          )}
        </SettingsRowLogo>
      }
      title={target?.name ?? scheme}
    >
      <Button
        onClick={() => {
          forget.mutate({ scheme });
        }}
        size="sm"
      >
        Remove
      </Button>
    </SettingsRow>
  );
}

/**
 * The folders every chat reaches whatever the list above says, because the
 * app needs them, folded away since nothing in them is the person's to set,
 * and what programs can see without asking.
 */
function EveryChatCanUse({
  appFiles,
  output,
  places,
}: {
  appFiles: Level | undefined;
  output: string | undefined;
  places: View["alwaysOpen"];
}) {
  const rows: {
    line?: string;
    mark?: ReactNode;
    name: string;
    path: string;
    status: string;
  }[] = [
    ...(output
      ? [{ name: "Instrument folder", path: output, status: "Always allowed" }]
      : []),
    {
      name: "Each chat’s files",
      path: places.workFolders,
      status: "Always allowed",
    },
    { name: "Past chats", path: places.chats, status: "Read only" },
    ...(places.caches.length > 0
      ? [
          {
            line: places.caches.map((each) => displayPath(each)).join(", "),
            mark: (
              <SettingsRowIcon>
                <FoldersIcon />
              </SettingsRowIcon>
            ),
            name: places.caches.some((each) => each.includes("/Logs/"))
              ? "Caches and logs"
              : "Caches",
            path: places.caches[0] ?? "",
            status:
              appFiles === "never" ? LEVEL_LABELS.never : "Always allowed",
          },
        ]
      : []),
    ...places.programs.map((path) => ({
      name: "Installed programs",
      path,
      status: "Read only",
    })),
  ];
  const listed = appFiles === "ask" && !isLinux();
  return (
    <SettingsCard>
      <Collapsible className="divide-y divide-foreground/6">
        <CollapsibleTrigger asChild>
          <SettingsButtonRow
            className="group"
            description={`${APP_NAME} needs these to work.`}
            title="Folders every chat can use"
            {...settingAnchor("always-open")}
          >
            <CaretRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
          </SettingsButtonRow>
        </CollapsibleTrigger>
        <CollapsibleContent className="divide-y divide-foreground/6">
          {rows.map((row) => (
            <FolderRow
              variant="settings"
              end={
                <span className="shrink-0 text-[13px] text-muted-foreground">
                  {row.status}
                </span>
              }
              key={`${row.name}:${row.path}`}
              {...(row.line === undefined ? {} : { line: row.line })}
              {...(row.mark === undefined ? {} : { mark: row.mark })}
              name={row.name}
              path={row.path}
            />
          ))}
          <SettingsCardPart className="space-y-1 text-caption text-pretty text-muted-foreground">
            <p>
              Chats can read your past chats but can’t change them. They can’t
              read your browsers’ caches.
            </p>
            {isWindows() ? (
              <p>
                {listed
                  ? `Programs run by ${APP_NAME} can see file names in Other apps’ files, and in a folder set to Ask first when you’ve allowed a folder inside it. Opening a file still requires your permission.`
                  : `Programs run by ${APP_NAME} can see file names in a folder set to Ask first when you’ve allowed a folder inside it. Opening a file still requires your permission.`}
              </p>
            ) : listed ? (
              <p>
                {`Programs run by ${APP_NAME} can see file names, sizes and dates in Other apps’ files. Opening a file requires your permission.`}
              </p>
            ) : null}
          </SettingsCardPart>
        </CollapsibleContent>
      </Collapsible>
    </SettingsCard>
  );
}

/**
 * The app's answer to macOS's Local Network setting, which decides whether
 * the browser's pages and the agent's tools reach devices on the person's
 * network. Only macOS changes it, so the row shows the answer and leads to
 * its pane; before anyone answered, Allow… raises the dialog on purpose.
 * Where the answer can't be read, the row only leads to the pane.
 */
function LocalNetworkSection() {
  const { data: access } = useQuery(
    rpcClient.mac.live.localNetwork.experimental_liveOptions(),
  );
  const open = useMutation(
    rpcClient.features.openPrivacySettings.mutationOptions(),
  );
  const ask = useMutation(rpcClient.mac.localNetwork.ask.mutationOptions());
  if (access === undefined || access === "unsupported") {
    return null;
  }
  const openSettings = (
    <Button
      onClick={() => {
        open.mutate({ pane: "LocalNetwork" });
      }}
      size="sm"
    >
      {/* oxlint-disable-next-line studio/no-os-words -- shown only on a Mac */}
      Open System Settings
    </Button>
  );
  return (
    <SettingsSection title="Local network">
      <SettingsCard {...settingAnchor("local-network")}>
        <SettingsRow
          description={
            <>
              Find and connect to devices on your network, such as a file server
              or smart home hub.
              {access === "denied" && (
                <span className="mt-1 block">
                  <BlockedByMacos pane="LocalNetwork" />
                </span>
              )}
            </>
          }
          lead={
            <SettingsRowIcon>
              <NetworkIcon />
            </SettingsRowIcon>
          }
          title="Local network"
        >
          {access === "allowed" ? (
            <>
              <span className="text-sm text-muted-foreground">Allowed</span>
              {openSettings}
            </>
          ) : access === "denied" ? (
            <span className="text-sm text-muted-foreground">Off</span>
          ) : access === "not-asked" ? (
            <Button
              disabled={ask.isPending}
              onClick={() => {
                ask.mutate({});
              }}
              size="sm"
            >
              Allow…
            </Button>
          ) : (
            openSettings
          )}
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}

/** The line under a folder no longer at the path its rule names, in the words Projects uses. */
function FolderNotFound() {
  return (
    <span className="flex items-center gap-1.5 text-caption text-warning-700 dark:text-warning-300">
      <FolderDashedIcon aria-hidden className="size-3.5 shrink-0" />
      Folder not found
    </span>
  );
}

/** The line under a row macOS keeps out though the person allowed it, with the way to its pane. */
function BlockedByMacos({
  pane,
}: {
  pane:
    | "Automation"
    | "Calendars"
    | "Contacts"
    | "FilesAndFolders"
    | "LocalNetwork"
    | "Media"
    | "Photos"
    | "Reminders";
}) {
  const open = useMutation(
    rpcClient.features.openPrivacySettings.mutationOptions(),
  );
  return (
    <span className="flex items-center gap-1.5 text-caption text-warning-700 dark:text-warning-300">
      <ShieldWarningIcon className="size-3.5 shrink-0" />
      <span>Turned off in Privacy &amp; Security.</span>
      <button
        className="font-medium underline underline-offset-2"
        onClick={() => {
          open.mutate({ pane });
        }}
        type="button"
      >
        {/* oxlint-disable-next-line studio/no-os-words -- shown only on a Mac */}
        Open System Settings
      </button>
    </span>
  );
}

function PlaceRow({
  blocked,
  home,
  onSelect,
  place,
}: {
  /** Whether macOS keeps the place from the app though the person allowed it. */
  blocked: boolean;
  home: string;
  onSelect: (level: Level) => void;
  place: Place;
}) {
  const volumes = useComputerVolumes();
  const paths = place.paths.map((each) => displayPath(each)).join(", ");
  const tile = (icon: ReactNode) => <SettingsRowIcon>{icon}</SettingsRowIcon>;
  const details = ((): {
    line?: null | string;
    mark?: ReactNode;
    name: string;
  } => {
    switch (place.id) {
      case "output": {
        return { name: "Instrument folder" };
      }
      case "desktop":
      case "documents":
      case "downloads": {
        return {
          name: {
            desktop: "Desktop",
            documents: "Documents",
            downloads: "Downloads",
          }[place.id],
        };
      }
      case "icloud": {
        return {
          line: null,
          mark: tile(<CloudIcon />),
          name: "iCloud Drive",
        };
      }
      case "cloudStorage": {
        const found = volumes?.filter((volume) =>
          place.paths.some((root) => isInside(volume.path, root)),
        );
        return {
          line: found?.map((volume) => volume.name).join(", ") || null,
          mark: tile(<CloudIcon />),
          name: "Cloud storage",
        };
      }
      case "drives": {
        // Windows names every drive but the system one, inside or plugged in,
        // each the way File Explorer does.
        return isWindows()
          ? {
              line:
                place.paths
                  .map(
                    (root) =>
                      volumes?.find((volume) => volume.path === root)?.name ??
                      root.replace(/\\$/, ""),
                  )
                  .join(", ") || null,
              mark: tile(<HardDriveIcon />),
              name: "Other drives",
            }
          : {
              line: paths || null,
              mark: tile(<HardDriveIcon />),
              name: "Drives you plug in",
            };
      }
      case "appFiles": {
        return {
          line: paths || null,
          mark: tile(<FoldersIcon />),
          name: "Other apps’ files",
        };
      }
      case "photos": {
        return {
          line: paths || null,
          mark: tile(<ImagesIcon />),
          name: "Photos library",
        };
      }
      case "mediaLibraries": {
        return {
          line: paths || null,
          mark: tile(<MusicNotesIcon />),
          name: "Music and TV libraries",
        };
      }
      case "passwords": {
        // Asking first covers the sign-in folders alone; the browsers and
        // the system's password store open only when the whole place is
        // allowed.
        const { passwordStore } = osConventions();
        return {
          line:
            place.level === "ask"
              ? passwordStore
                ? `${APP_NAME} asks before using folders like .ssh. It can’t read your browser data or ${passwordStore}.`
                : `${APP_NAME} asks before using folders like .ssh. It can’t read your browser data.`
              : "Keys, sign-ins and browser cookies",
          mark: tile(<KeyIcon />),
          name: "Passwords and keys",
        };
      }
      default: {
        place.id satisfies never;
        return { name: "" };
      }
    }
  })();
  // A place with no folder of its own here (iCloud Drive signed out, say)
  // has nothing to open or copy.
  const path = place.paths[0] ?? home;
  return (
    <FolderRow
      variant="settings"
      end={
        <LevelSelect
          label={details.name}
          level={place.level}
          onSelect={onSelect}
        />
      }
      {...(details.line === undefined ? {} : { line: details.line })}
      {...(details.mark === undefined ? {} : { mark: details.mark })}
      {...(blocked ? { note: <BlockedByMacos pane="FilesAndFolders" /> } : {})}
      name={details.name}
      path={path}
    />
  );
}

function LevelSelect({
  label,
  level,
  onRemove,
  onSelect,
}: {
  label: string;
  level: Level;
  onRemove?: () => void;
  onSelect: (level: Level) => void;
}) {
  return (
    <Select
      onValueChange={(value) => {
        if (value === "remove") {
          onRemove?.();
          return;
        }
        const chosen = LEVELS.find((each) => each === value);
        if (chosen) {
          onSelect(chosen);
        }
      }}
      value={level}
    >
      <SelectTrigger
        aria-label={`Access for ${label}`}
        className="w-37"
        size="sm"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden
            className={cn("size-1.5 shrink-0 rounded-full", LEVEL_DOTS[level])}
          />
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent align="end" position="popper">
        {LEVELS.map((each) => (
          <SelectItem key={each} value={each}>
            {LEVEL_LABELS[each]}
          </SelectItem>
        ))}
        {onRemove ? (
          <>
            <SelectSeparator />
            <SelectItem value="remove">Remove</SelectItem>
          </>
        ) : null}
      </SelectContent>
    </Select>
  );
}

/**
 * Where no sandbox can hold the programs the agent runs: why, and the
 * person's choice to run them anyway, which stays here while it is on.
 */
function SandboxOffWarning({
  off,
}: {
  off: Exclude<View["sandboxOff"], "windows" | undefined>;
}) {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const setRunAnyway = useMutation(
    rpcClient.preferences.setRunProgramsWithoutSandbox.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );
  const allowed = preferences?.runProgramsWithoutSandbox === true;
  const copy = SANDBOX_OFF_COPY[allowed ? "allowed" : "refused"];
  return (
    <div className="flex flex-col gap-3">
      <Alert variant="warning-note">
        <ShieldWarningIcon weight="fill" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{copy.title}</p>
          <div className="mt-1 space-y-1 text-muted-foreground">
            <p>{SANDBOX_OFF_REASONS[off]}</p>
            <p>
              {`${copy.settings} Once you’ve changed something, quit and reopen ${APP_NAME} so it checks again.`}
            </p>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild size="sm">
              <ExternalLink
                addReferral={false}
                href={SANDBOX_OFF_URL}
                target="_blank"
              >
                Learn more
              </ExternalLink>
            </Button>
            <SendReportButton
              request={(onSent) =>
                conditionReport({
                  condition: "sandbox-off",
                  onSent,
                  title: copy.title,
                })
              }
              size="sm"
            />
          </div>
        </div>
      </Alert>
      <SettingsCard>
        <SettingsSwitchRow
          description="They’ll be able to reach any file you can on this computer."
          title="Run programs without a sandbox"
        >
          <Switch
            checked={allowed}
            disabled={preferences === undefined || setRunAnyway.isPending}
            onCheckedChange={(enabled) => {
              setRunAnyway.mutate({ enabled });
            }}
          />
        </SettingsSwitchRow>
      </SettingsCard>
    </div>
  );
}
