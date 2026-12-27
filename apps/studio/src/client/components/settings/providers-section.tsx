import { useModelList } from "@/client/hooks/use-model-list";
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
import { useDefaultModelURI } from "@/client/hooks/use-default-model-uri";
import { useIsWorkspaceUp } from "@/client/hooks/use-is-workspace-up";
import { reachModel } from "@/client/lib/model-status";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import {
  type AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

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

/** The model new chats start with, chosen in the picker a chat's composer uses. */
function DefaultModelRow() {
  const [modelURI, setModelURI, saveModelURI, choice, setChoice] =
    useDefaultModelURI();
  const isWorkspaceUp = useIsWorkspaceUp();
  const save = (uri: AIGatewayModelURI.Type, next: ModelChoice | undefined) => {
    saveModelURI(uri, next, {
      onError: (error) => {
        toast.error("Couldn’t change the default model", { cause: error });
      },
    });
  };
  const { data: modelsData, isError, isLoading, refetch } = useModelList();
  const { data: disabledProviders = [] } = useQuery(
    rpcClient.workspace.providerConfig.live.disabled.experimental_liveOptions(),
  );
  const { data: signedOutAccounts = [] } = useQuery(
    rpcClient.notices.live.signedOut.experimental_liveOptions(),
  );
  // The default as a new chat reaches it, which its composer shows.
  const reached = reachModel(
    {
      ...modelsData,
      unavailable: new Set([
        ...disabledProviders,
        ...signedOutAccounts.map((account) => account.id),
      ]),
    },
    modelURI,
  );

  return (
    <SettingsRow
      description="New chats start with this model."
      title="Default model"
      {...settingAnchor("default-model")}
    >
      <ModelPicker
        align="end"
        choice={choice}
        className="max-w-72"
        disabled={!isWorkspaceUp}
        errors={modelsData?.errors}
        isError={isError}
        isLoading={isLoading}
        look="select"
        models={modelsData?.models}
        modelURI={reached.uri}
        onAddProvider={() => {
          openLogin();
        }}
        onChoiceChange={(next) => {
          if (reached.uri) {
            setChoice(next);
            save(reached.uri, next);
          }
        }}
        onOpenChange={(open) => {
          if (open && modelsData?.errors.length) {
            void refetch();
          }
        }}
        onValueChange={(uri, picked) => {
          // A model's choices go with it: another starts on its defaults,
          // unless it was picked with a choice of its own.
          const nextChoice = picked
            ? picked.choice
            : uri === reached.uri
              ? choice
              : undefined;
          setModelURI(uri);
          setChoice(nextChoice);
          save(uri, nextChoice);
        }}
        selectedModel={reached.model}
      />
    </SettingsRow>
  );
}
