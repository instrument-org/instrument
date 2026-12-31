import { useSignInAccounts } from "@/client/hooks/use-sign-in-accounts";
import { useModelList, worthAskingAgain } from "@/client/hooks/use-model-list";
import { APP_NAME } from "@instrument-org/shared";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { openLogin } from "@/client/atoms/login-modal";
import { manageProvider } from "@/client/atoms/manage-provider-modal";
import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { ProviderConfigListItem } from "@/client/components/provider-config-list-item";
import { ChatGPTAccountCard } from "@/client/components/settings/chatgpt-account-card";
import { ClaudeAccountCard } from "@/client/components/settings/claude-account-card";
import { GrokAccountCard } from "@/client/components/settings/grok-account-card";
import {
  ImageModelRow,
  VideoModelRow,
} from "@/client/components/settings/media-model-rows";
import { InstrumentAccountCard } from "@/client/components/settings/instrument-account-card";
import { useProviderSwitch } from "@/client/components/settings/provider-switch";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRow,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { ModelPicker } from "@/client/components/model-picker";
import { Button } from "@/client/components/ui/button";
import {
  accountLabelOf,
  useAccountLabels,
} from "@/client/hooks/use-account-labels";
import {
  useDefaultModelURI,
  useSaveDefaultModel,
} from "@/client/hooks/use-default-model-uri";
import { ChangeDefaultModelDialog } from "@/client/components/settings/change-default-model-dialog";
import { firstAndMore } from "@/client/components/toast-leads";
import {
  readScheduledChatsHere,
  type ScheduledChat,
  useScheduledChatsHere,
} from "@/client/hooks/use-scheduled-chats-here";
import { displayLocale } from "@/client/lib/display-locale";
import { toast } from "@/client/lib/toast";
import { ActionLabel } from "@/client/components/action-label";
import { useIsWorkspaceUp } from "@/client/hooks/use-is-workspace-up";
import { useModelActions } from "@/client/hooks/use-model-actions";
import {
  noticeFor,
  reachModel,
  readModelStatus,
} from "@/client/lib/model-status";
import { rpcClient } from "@/client/rpc/client";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import {
  type AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useState } from "react";

/**
 * Settings › AI providers: the model new chats start with, then the paid
 * subscriptions a person brings, Instrument's own first, then the providers added
 * with a key, which is where one is added.
 */
export function ProvidersSection() {
  const { data: providerConfigs } = useQuery(
    rpcClient.workspace.providerConfig.live.list.experimental_liveOptions(),
  );
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const providerSwitch = useProviderSwitch();

  return (
    <SettingsPageBody>
      <SettingsPageHead title="AI providers" />
      <SettingsCard>
        <DefaultModelRow />
        <ImageModelRow />
        <VideoModelRow />
      </SettingsCard>
      <SettingsSection
        // copy: neil
        description={`Use ${APP_NAME}’s AI or bring your own paid AI subscription.`}
        title="Subscriptions"
      >
        <SettingsCard>
          <InstrumentAccountCard />
          <ChatGPTAccountCard />
          <ClaudeAccountCard />
          <GrokAccountCard />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        actions={
          <Button
            onClick={() => {
              openLogin();
            }}
            size="sm"
            {...settingAnchor("add-provider")}
          >
            <PlusIcon />
            Add provider
          </Button>
        }
        // copy: jeremy
        title="Keys and local models"
      >
        {providerConfigs === undefined ? null : providerConfigs.length === 0 ? (
          <SettingsEmpty
            // copy: jeremy
            description="Add a provider to use its models with your own key or on your computer."
            title="No keys or local models"
          />
        ) : (
          <SettingsCard>
            {providerConfigs.map((config) => (
              <ProviderConfigListItem
                config={config}
                key={config.id}
                metadata={providerMetadataMap.get(config.type)}
                off={providerSwitch.isOff(config.id)}
                onConfigure={() => {
                  manageProvider(config);
                }}
                onSetEnabled={(enabled) => {
                  providerSwitch.setEnabled(config.id, enabled);
                }}
              />
            ))}
          </SettingsCard>
        )}
      </SettingsSection>
    </SettingsPageBody>
  );
}

/** A default picked while scheduled chats are on other models, which waits for the person's answer about them. */
interface DefaultToConfirm {
  /** The scheduled chats on another model than the one picked. */
  chats: readonly ScheduledChat[];
  choice: ModelChoice | undefined;
  uri: AIGatewayModelURI.Type;
}

/** The model new chats start with, chosen in the picker a chat's composer uses. */
function DefaultModelRow() {
  const [modelURI, setModelURI, saveModelURI, choice, setChoice] =
    useDefaultModelURI();
  const [pickerOpen, setPickerOpen] = useState(false);
  const isWorkspaceUp = useIsWorkspaceUp();
  const { data: modelsData, isError, isLoading, refetch } = useModelList();
  const { data: disabledProviders = [] } = useQuery(
    rpcClient.workspace.providerConfig.live.disabled.experimental_liveOptions(),
  );
  const { data: signedOutAccounts = [] } = useQuery(
    rpcClient.notices.live.signedOut.experimental_liveOptions(),
  );
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const disabled = new Set(disabledProviders);
  const accounts = useSignInAccounts();
  const signedOut = new Set(signedOutAccounts.map((account) => account.id));
  // The default as a new chat reaches it, which its composer shows.
  const here = {
    ...modelsData,
    unavailable: new Set([...disabled, ...signedOut]),
  };
  const reached = reachModel(here, modelURI);
  const accountLabel = accountLabelOf(useAccountLabels(), reached.uri);
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<DefaultToConfirm>();
  const { mutateAsync: saveDefault } = useSaveDefaultModel();
  // Read ahead, so a pick knows whether to ask as soon as it is made.
  useScheduledChatsHere();
  const change = (
    uri: AIGatewayModelURI.Type,
    nextChoice: ModelChoice | undefined,
  ) => {
    setModelURI(uri, nextChoice);
    saveModelURI(uri, nextChoice);
  };
  /** Changes the default, asking first about the scheduled chats on other models. */
  const pick = async (
    uri: AIGatewayModelURI.Type,
    nextChoice: ModelChoice | undefined,
  ) => {
    const chats =
      uri === reached.uri
        ? []
        : (await readScheduledChatsHere(queryClient)).filter(
            (scheduled) => reachModel(here, scheduled.modelURI).uri !== uri,
          );
    if (chats.length > 0) {
      // Choosing an account leaves the picker up, which would cover the question.
      setPickerOpen(false);
      setConfirming({ chats, choice: nextChoice, uri });
    } else {
      change(uri, nextChoice);
    }
  };
  const retry = () => {
    void refetch();
  };
  const modelActions = useModelActions({
    onChoose: () => {
      setPickerOpen(true);
    },
    onRetry: retry,
    onSwitch: ({ model }) => {
      void pick(model.uri, undefined);
    },
  });
  const status = readModelStatus({
    accounts,
    connections: modelsData?.connections,
    disabled,
    // The offers are the composer's to make.
    dismissedOffers: new Set(),
    errors: modelsData?.errors,
    isError,
    isLoading,
    models: modelsData?.models,
    modelURI,
    providerNames: new Map(
      [...providerMetadataMap].map(([type, metadata]) => [type, metadata.name]),
    ),
    routes: modelsData?.routes,
    signedOut,
  });
  const said = noticeFor(status);
  // A default that works, or none yet, is what the picker already shows.
  const problem =
    said?.tone === "problem" && status.kind !== "none-chosen"
      ? modelActions.withCancel(said)
      : undefined;
  const fix = problem?.action?.kind === "choose" ? undefined : problem?.action;

  return (
    <SettingsRow
      description={
        <>
          New chats start with this model.
          {problem && (
            <span className="mt-0.5 block text-yellow-700 dark:text-yellow-300">
              {problem.text}
            </span>
          )}
          {problem?.account && <span className="block">{problem.account}</span>}
        </>
      }
      title="Default model"
      {...settingAnchor("default-model")}
    >
      {fix && (
        <Button
          onClick={() => {
            modelActions.act(fix);
          }}
          size="sm"
          variant="outline"
        >
          <ActionLabel action={fix} />
        </Button>
      )}
      <ModelPicker
        align="end"
        choice={choice}
        className={accountLabel ? "max-w-104" : "max-w-72"}
        connections={modelsData?.connections}
        disabled={!isWorkspaceUp}
        errors={modelsData?.errors}
        isError={isError}
        isLoading={isLoading}
        look="select"
        models={modelsData?.models}
        modelURI={reached.uri}
        notice={problem}
        onAction={modelActions.act}
        onAddProvider={() => {
          openLogin();
        }}
        onChoiceChange={(next) => {
          if (reached.uri) {
            setChoice(next);
            saveModelURI(reached.uri, next);
          }
        }}
        onOpenChange={(open) => {
          setPickerOpen(open);
          if (open && worthAskingAgain(modelsData)) {
            retry();
          }
        }}
        onClose={() => {
          setPickerOpen(false);
        }}
        onValueChange={(uri, picked) => {
          // A model's choices go with it: another starts on its defaults,
          // unless it was picked with a choice of its own.
          const nextChoice = picked
            ? picked.choice
            : uri === reached.uri
              ? choice
              : undefined;
          void pick(uri, nextChoice);
        }}
        open={pickerOpen}
        selectedModel={reached.model}
        signedOut={signedOutAccounts}
      />
      {confirming && (
        <ChangeDefaultModelDialog
          chats={confirming.chats}
          from={reached.uri}
          here={here}
          onCancel={() => {
            setConfirming(undefined);
          }}
          onChange={(chats) => {
            setConfirming(undefined);
            void (async () => {
              const left = confirming.chats.filter(
                (each) => !chats.includes(each),
              );
              if (!(await keepChatModels(left))) {
                return;
              }
              try {
                await saveDefault({
                  choice: confirming.choice,
                  modelURI: confirming.uri,
                });
              } catch {
                // The save says so itself, and the chats stay as they are.
                return;
              }
              await setChatModels(chats, confirming);
            })();
          }}
          to={confirming.uri}
        />
      )}
    </SettingsRow>
  );
}

/**
 * Has the chats the person left out of a new default stay on the models they
 * were shown on: one whose model was chosen on another computer and isn't
 * reached here runs on the default, and would change with it. Says so and
 * answers false where one can't be kept, and the default is then not to change.
 */
async function keepChatModels(chats: readonly ScheduledChat[]) {
  const following = chats.filter(({ isChosenHere }) => !isChosenHere);
  const answers = await Promise.allSettled(
    following.map(({ chat, modelURI }) =>
      rpcClient.workspace.chats.setModel.call({ id: chat.id, modelURI }),
    ),
  );
  const failed = following.filter(
    (_, index) => answers[index]?.status === "rejected",
  );
  const refused = answers.find((answer) => answer.status === "rejected");
  if (refused) {
    toast.error("Couldn’t change the default model", {
      cause: refused.reason,
      line: firstAndMore(failed.map(({ chat }) => chat.title)),
    });
  }
  return refused === undefined;
}

/** Sets the scheduled chats' model to the default just saved, saying which would not change. */
async function setChatModels(
  chats: readonly ScheduledChat[],
  { choice, uri }: Pick<DefaultToConfirm, "choice" | "uri">,
) {
  const answers = await Promise.allSettled(
    chats.map(({ chat }) =>
      rpcClient.workspace.chats.setModel.call({
        id: chat.id,
        modelChoice: choice ?? null,
        modelURI: uri,
      }),
    ),
  );
  const failed = chats.filter(
    (_, index) => answers[index]?.status === "rejected",
  );
  if (failed.length > 0) {
    toast.error(
      failed.length === 1
        ? "Couldn’t change a scheduled chat’s model"
        : `Couldn’t change the model of ${failed.length.toLocaleString(displayLocale)} scheduled chats`,
      { line: firstAndMore(failed.map(({ chat }) => chat.title)) },
    );
  }
}
