import { DictationSettings } from "@/client/components/settings/dictation-settings";
import { featuresAtom } from "@/client/atoms/features";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRow,
  SettingsRowIcon,
  SettingsSection,
  SettingsSwitchRow,
} from "@/client/components/settings/settings-layout";
import { ThemeSegments } from "@/client/components/theme-toggle";
import { Button } from "@/client/components/ui/button";
import { Switch } from "@/client/components/ui/switch";
import { Label } from "@/client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/client/components/ui/select";
import { StateArrival } from "@/client/components/state-arrival";
import { ZoomStepper } from "@/client/components/zoom-controls";
import { isLinux, isMacOS, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { BellSimpleIcon } from "@phosphor-icons/react/BellSimple";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import {
  DEFAULT_SEARCH_ENGINE,
  SEARCH_ENGINES,
  SearchEngineIdSchema,
} from "@/shared/search-engines";
import { useEditWorkspaceInstructions } from "@/client/hooks/use-edit-workspace-instructions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useEffect } from "react";
import { toast } from "@/client/lib/toast";

export function GeneralSection() {
  return (
    <SettingsPageBody>
      <SettingsPageHead title="General" />
      <SettingsSection title="Appearance">
        <SettingsCard>
          <SettingsRow title="Theme" {...settingAnchor("theme")}>
            <ThemeSegments />
          </SettingsRow>
          <SettingsRow
            description="Scales the app. Websites keep their own zoom."
            title="Zoom"
            {...settingAnchor("zoom")}
          >
            <ZoomStepper className="h-8 shadow-xs" />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <BrowserSearch />
      <Notifications />
      <Background />
      <SettingsSection title="Chats">
        <SettingsCard>
          <WorkspaceInstructions />
          <NextMessageSuggestions />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Dictation">
        <DictationSettings />
      </SettingsSection>
    </SettingsPageBody>
  );
}

function BrowserSearch() {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const queryClient = useQueryClient();
  const options = {
    onError: (error: Error) => {
      toast.error("Couldn’t change that setting", { cause: error });
    },
    // What one engine suggested is not what the next one would.
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: rpcClient.browser.searchSuggestions.key(),
      });
    },
  };
  const setSearchEngine = useMutation(
    rpcClient.preferences.setSearchEngine.mutationOptions(options),
  );
  const setSuggestSearches = useMutation(
    rpcClient.preferences.setSuggestSearches.mutationOptions(options),
  );
  const engine = preferences?.searchEngine ?? DEFAULT_SEARCH_ENGINE;
  return (
    <SettingsSection title="Browser">
      <SettingsCard>
        <SettingsRow
          description="Used when you search from the address bar."
          title={<Label htmlFor="search-engine">Search engine</Label>}
          {...settingAnchor("search-engine")}
        >
          <Select
            disabled={setSearchEngine.isPending}
            onValueChange={(value) => {
              const picked = SearchEngineIdSchema.safeParse(value);
              if (picked.success) {
                setSearchEngine.mutate({ engine: picked.data });
              }
            }}
            value={engine}
          >
            <SelectTrigger id="search-engine" size="sm">
              {SEARCH_ENGINES[engine].name}
            </SelectTrigger>
            <SelectContent align="end" position="popper">
              {SearchEngineIdSchema.options.map((id) => (
                <SelectItem key={id} value={id}>
                  {SEARCH_ENGINES[id].name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsSwitchRow
          description={`What you type in the address bar is sent to ${SEARCH_ENGINES[engine].name} as you type.`}
          title="Suggest searches"
          {...settingAnchor("suggest-searches")}
        >
          <Switch
            checked={preferences?.suggestSearches !== false}
            disabled={setSuggestSearches.isPending}
            onCheckedChange={(enabled) => {
              setSuggestSearches.mutate({ enabled });
            }}
          />
        </SettingsSwitchRow>
      </SettingsCard>
    </SettingsSection>
  );
}

const NOTIFICATION_MODES = [
  { menuLabel: "Always", triggerLabel: "Always", value: "always" },
  {
    menuLabel: "Only when not focused",
    triggerLabel: "Not focused",
    value: "unfocused",
  },
  {
    menuLabel: "Only when a chat needs you",
    triggerLabel: "Needs you",
    value: "needs-you",
  },
  { menuLabel: "Never", triggerLabel: "Never", value: "never" },
] as const;

/**
 * The workspace's instructions, which every chat follows: Create makes an
 * empty `AGENTS.md` and opens it on the other side of Settings' group, and Edit opens the file
 * there is, as a project's instructions open. The words stay in the file.
 */
function WorkspaceInstructions() {
  const { data } = useQuery(
    rpcClient.workspace.instructions.file.queryOptions(),
  );
  // Beside Settings, as a project's page opens its file beside the page.
  const editInstructions = useEditWorkspaceInstructions({ gesture: "split" });
  return (
    <SettingsRow
      description={`${APP_NAME} follows these in every chat. A project can have its own.`}
      title="Instructions"
      {...settingAnchor("instructions")}
    >
      {editInstructions && data && (
        <Button
          onClick={() => {
            void editInstructions();
          }}
          size="sm"
        >
          {data.path === null ? <PlusIcon /> : <PencilSimpleIcon />}
          {data.path === null ? "Create" : "Edit"}
        </Button>
      )}
    </SettingsRow>
  );
}

/**
 * Whether a chat that comes to rest asks its model for the person's likely
 * next messages, shown under the reply. Each ask is a request on the chat's
 * own model, so this is where someone saving usage turns it off.
 */
function NextMessageSuggestions() {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const setSuggestNextMessage = useMutation(
    rpcClient.preferences.setSuggestNextMessage.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );
  return (
    <SettingsSwitchRow
      description="Suggestions show after each reply and add a little to your AI usage."
      title="Suggest a next message"
      {...settingAnchor("suggest-next-message")}
    >
      <Switch
        checked={preferences?.suggestNextMessage !== false}
        disabled={setSuggestNextMessage.isPending}
        onCheckedChange={(enabled) => {
          setSuggestNextMessage.mutate({ enabled });
        }}
      />
    </SettingsSwitchRow>
  );
}

/**
 * Whether the app keeps running behind its menu bar or tray icon once its
 * windows are gone, and whether the system opens it at login, as the
 * system itself has it. Shown with the Scheduled Chats feature, which both
 * come with.
 */
function Background() {
  const queryClient = useQueryClient();
  const features = useAtomValue(featuresAtom);
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const openAtLogin = useQuery(
    rpcClient.preferences.openAtLogin.queryOptions(),
  );
  // Asked each time the section shows: a tray can come and go with the
  // desktop's extensions.
  const trayHost = useQuery({
    ...rpcClient.preferences.trayHost.queryOptions(),
    enabled: isLinux(),
    staleTime: 0,
  });
  const onError = (error: Error) => {
    toast.error("Couldn’t change that setting", { cause: error });
  };
  const setKeepRunning = useMutation(
    rpcClient.preferences.setKeepRunning.mutationOptions({ onError }),
  );
  const setOpenAtLogin = useMutation(
    rpcClient.preferences.setOpenAtLogin.mutationOptions({
      onError,
      onSuccess: (opens) => {
        queryClient.setQueryData(
          rpcClient.preferences.openAtLogin.queryKey(),
          opens,
        );
      },
    }),
  );
  const { trayPlace } = osConventions();
  if (!features.scheduled_chats) {
    return null;
  }
  return (
    <SettingsSection feature="scheduled_chats" title="Background">
      <SettingsCard>
        <SettingsSwitchRow
          description={
            isMacOS()
              ? `When you quit, your chats keep working and the ${APP_NAME} icon stays in ${trayPlace}. Choose Quit from that icon to stop everything.`
              : trayHost.data === false
                ? `This desktop has no system tray, so closing the last window quits ${APP_NAME}.`
                : `When you close the last window, the ${APP_NAME} icon stays in ${trayPlace}. Choose Quit from that icon to stop everything.`
          }
          title={`Keep running in ${trayPlace}`}
          {...settingAnchor("keep-running")}
        >
          <Switch
            checked={preferences?.keepRunning !== false}
            disabled={setKeepRunning.isPending}
            onCheckedChange={(enabled) => {
              setKeepRunning.mutate({ enabled });
            }}
          />
        </SettingsSwitchRow>
        <SettingsSwitchRow
          description={`Scheduled chats run only while ${APP_NAME} is running.`}
          title="Open at login"
          {...settingAnchor("open-at-login")}
        >
          <Switch
            checked={openAtLogin.data === true}
            disabled={openAtLogin.isPending || setOpenAtLogin.isPending}
            onCheckedChange={(enabled) => {
              setOpenAtLogin.mutate({ enabled });
            }}
          />
        </SettingsSwitchRow>
      </SettingsCard>
    </SettingsSection>
  );
}

function Notifications() {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const setAgentCompletionNotificationsMutation = useMutation(
    rpcClient.preferences.setAgentCompletionNotifications.mutationOptions(),
  );
  const sendTestNotificationMutation = useMutation(
    rpcClient.preferences.sendTestNotification.mutationOptions(),
  );
  const openNotificationSettingsMutation = useMutation(
    rpcClient.preferences.openNotificationSettings.mutationOptions(),
  );
  const { data: canOpenNotificationSettings = false } = useQuery(
    rpcClient.preferences.canOpenNotificationSettings.queryOptions(),
  );
  // What macOS says about the app's notifications, read again each time the
  // window takes focus, which is when someone returns from System Settings
  // having changed it. Switching apps leaves the page visible, so the query
  // library's own refetch-on-focus never fires here.
  const permission = useQuery(
    rpcClient.mac.notifications.status.queryOptions(),
  );
  const { data: windowFocusChanged } = useQuery(
    rpcClient.utils.events.windowFocusChanged.experimental_liveOptions(),
  );
  const refetchPermission = permission.refetch;
  useEffect(() => {
    void refetchPermission();
  }, [windowFocusChanged, refetchPermission]);
  const requestPermission = useMutation(
    rpcClient.mac.notifications.request.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t ask macOS about notifications", {
          cause: error,
        });
      },
      onSettled: () => {
        void permission.refetch();
      },
      onSuccess: ({ error }) => {
        // macOS refused without asking anyone: in development because the
        // build is not signed, which is the one case worth explaining.
        if (error !== undefined) {
          toast.error("macOS didn’t allow notifications", {
            cause: error,
            description: import.meta.env.DEV
              ? "Development builds aren’t signed, and macOS lets only a signed app notify."
              : undefined,
          });
        }
      },
    }),
  );
  const status = permission.data?.status;
  // Where the app is allowed but banners are off, nothing shows on screen.
  const isQuiet =
    status === "provisional" ||
    (status === "allowed" && permission.data?.alerts === false);

  const mode = preferences?.agentCompletionNotifications ?? "unfocused";
  const triggerLabel =
    NOTIFICATION_MODES.find((option) => option.value === mode)?.triggerLabel ??
    "Not focused";

  const handleSendTest = async () => {
    const sent = await sendTestNotificationMutation
      .mutateAsync(undefined)
      .catch((error: unknown) => {
        toast.error("Couldn’t send a test notification", { cause: error });
        return null;
      });
    if (sent === null) {
      return;
    }
    if (!sent.supported) {
      toast.error("This computer doesn’t support notifications");
      return;
    }
    toast.success("Test notification sent", {
      // Where the system has no notification settings to open, the
      // description alone says what to look for.
      action: canOpenNotificationSettings
        ? {
            label: "Open settings",
            onClick: () => {
              openNotificationSettingsMutation.mutate(undefined);
            },
          }
        : undefined,
      description: `Not seeing it? Turn on notifications for ${APP_NAME}.`,
    });
  };

  // Until macOS lets the app notify, the setting would read as working when
  // nothing can appear, so the section asks for that first.
  const gate =
    status === "not-asked"
      ? "not-asked"
      : status === "denied"
        ? "off"
        : isQuiet
          ? "quiet"
          : undefined;
  // Which of the two the section shows, so it settles in when macOS changes
  // its answer while someone is in System Settings.
  const arrival = status === undefined ? undefined : (gate ?? "allowed");
  return (
    <SettingsSection title="Notifications">
      <SettingsCard>
        <StateArrival ring={false} state={arrival}>
          {gate === undefined ? (
            <SettingsRow
              description={
                <Button
                  disabled={sendTestNotificationMutation.isPending}
                  onClick={handleSendTest}
                  variant="inline-link"
                >
                  Send a test notification
                </Button>
              }
              title={
                <Label htmlFor="agent-completion-notifications">
                  Notify when tasks finish
                </Label>
              }
              {...settingAnchor("notifications")}
            >
              <Select
                disabled={setAgentCompletionNotificationsMutation.isPending}
                onValueChange={(value) => {
                  const option = NOTIFICATION_MODES.find(
                    (o) => o.value === value,
                  );
                  if (option) {
                    setAgentCompletionNotificationsMutation.mutate({
                      mode: option.value,
                    });
                  }
                }}
                value={mode}
              >
                <SelectTrigger id="agent-completion-notifications" size="sm">
                  {triggerLabel}
                </SelectTrigger>
                <SelectContent align="end" position="popper">
                  {NOTIFICATION_MODES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.menuLabel}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
          ) : (
            <NotificationsPermission
              isPending={requestPermission.isPending}
              onAllow={() => {
                requestPermission.mutate(undefined);
              }}
              onOpenSettings={() => {
                openNotificationSettingsMutation.mutate(undefined);
              }}
              state={gate}
            />
          )}
        </StateArrival>
        <AppIconAlerts />
      </SettingsCard>
    </SettingsSection>
  );
}

/**
 * What the app icon does while a chat waits for the person's answer: bounce
 * or flash once as it asks, and wear a badge while it waits, where the
 * system draws one.
 */
function AppIconAlerts() {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const onError = (error: Error) => {
    toast.error("Couldn’t change that setting", { cause: error });
  };
  const setAppIconBounce = useMutation(
    rpcClient.preferences.setAppIconBounce.mutationOptions({ onError }),
  );
  const setAppIconBadge = useMutation(
    rpcClient.preferences.setAppIconBadge.mutationOptions({ onError }),
  );
  const { appIconAlert, appIconBadge } = osConventions();
  return (
    <>
      <SettingsSwitchRow
        description={appIconAlert}
        title="Alert when a chat needs you"
        {...settingAnchor("app-icon-alert")}
      >
        <Switch
          checked={preferences?.appIconBounce !== false}
          disabled={setAppIconBounce.isPending}
          onCheckedChange={(enabled) => {
            setAppIconBounce.mutate({ enabled });
          }}
        />
      </SettingsSwitchRow>
      {appIconBadge !== null && (
        <SettingsSwitchRow
          description={appIconBadge}
          title="Badge the app icon"
          {...settingAnchor("app-icon-badge")}
        >
          <Switch
            checked={preferences?.appIconBadge !== false}
            disabled={setAppIconBadge.isPending}
            onCheckedChange={(enabled) => {
              setAppIconBadge.mutate({ enabled });
            }}
          />
        </SettingsSwitchRow>
      )}
    </>
  );
}

// oxlint-disable studio/no-os-words -- shown only on macOS, the one system that asks before an app may notify
/**
 * Notifications before macOS lets the app show any: what they are for and
 * the one thing that gets them going, asking macOS the first time and
 * opening System Settings once it has an answer.
 */
function NotificationsPermission({
  isPending,
  onAllow,
  onOpenSettings,
  state,
}: {
  isPending: boolean;
  onAllow: () => void;
  onOpenSettings: () => void;
  state: "not-asked" | "off" | "quiet";
}) {
  const detail = {
    "not-asked": "Get a notification when a task finishes or needs you.",
    off: "Notifications are off in System Settings.",
    quiet: "Banners are off in System Settings, so nothing shows on screen.",
  }[state];
  return (
    <SettingsRow
      description={detail}
      lead={
        <SettingsRowIcon>
          <BellSimpleIcon />
        </SettingsRowIcon>
      }
      title="Notify when tasks finish"
      {...settingAnchor("notifications")}
    >
      <Button
        disabled={isPending}
        onClick={state === "not-asked" ? onAllow : onOpenSettings}
        size="sm"
      >
        {state === "not-asked" ? "Allow" : "Open System Settings"}
      </Button>
    </SettingsRow>
  );
}
// oxlint-enable studio/no-os-words
