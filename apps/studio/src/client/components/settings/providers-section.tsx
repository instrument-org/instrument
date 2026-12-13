import { APP_NAME } from "@instrument-org/shared";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { AddProviderDialog } from "@/client/components/add-provider/dialog";
import { AIProviderEditDialog } from "@/client/components/ai-provider-edit-dialog";
import { ProviderConfigListItem } from "@/client/components/provider-config-list-item";
import { ChatGPTAccountCard } from "@/client/components/settings/chatgpt-account-card";
import { ClaudeAccountCard } from "@/client/components/settings/claude-account-card";
import { GrokAccountCard } from "@/client/components/settings/grok-account-card";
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
import { reachModel } from "@/client/lib/model-status";
import { rpcClient } from "@/client/rpc/client";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useState } from "react";

/**
 * Settings › AI providers: the model new chats start with, then the paid
 * subscriptions a person brings, Instrument's own first, then the providers added
 * with a key, which is where one is added.
 */
export function ProvidersSection() {
  const { data: providerConfigs } = useQuery(
    rpcClient.providerConfig.live.list.experimental_liveOptions(),
  );
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const providerSwitch = useProviderSwitch();

  const [showAddProvider, setShowAddProvider] = useState(false);
  const [selectedConfig, setSelectedConfig] =
    useState<ClientAIProviderConfig | null>(null);

  return (
    <SettingsPageBody>
      <SettingsPageHead title="AI providers" />
      <SettingsCard>
        <DefaultModelRow
          onAddProvider={() => {
            setShowAddProvider(true);
          }}
        />
      </SettingsCard>
      <SettingsSection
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
              setShowAddProvider(true);
            }}
            size="sm"
            {...settingAnchor("add-provider")}
          >
            <PlusIcon />
            Add provider
          </Button>
        }
        title="API keys"
      >
        {providerConfigs === undefined ? null : providerConfigs.length === 0 ? (
          <SettingsEmpty
            description="Add a provider to use its models with your own key."
            title="No API keys"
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
                  setSelectedConfig(config);
                }}
                onSetEnabled={(enabled) => {
                  providerSwitch.setEnabled(config.id, enabled);
                }}
              />
            ))}
          </SettingsCard>
        )}
      </SettingsSection>

      {selectedConfig && (
        <AIProviderEditDialog
          config={selectedConfig}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedConfig(null);
            }
          }}
          onSuccess={() => {
            setSelectedConfig(null);
          }}
          open={Boolean(selectedConfig)}
        />
      )}

      {showAddProvider && (
        <AddProviderDialog
          onOpenChange={(open) => {
            if (!open) {
              setShowAddProvider(false);
            }
          }}
          onSuccess={() => {
            setShowAddProvider(false);
          }}
          open={showAddProvider}
          providers={providerConfigs ?? []}
        />
      )}
    </SettingsPageBody>
  );
}

/**
 * Draws the model picker's button, a quiet word in a chat's composer, as the
 * small white select the other pages of Settings have. Set from here, on
 * what the picker's `className` reaches, because the picker is the
 * composer's too.
 */
const AS_SELECT =
  "max-w-72 [&>[role=combobox]]:h-8 [&>[role=combobox]]:bg-card [&>[role=combobox]]:pl-2.5! [&>[role=combobox]]:shadow-sm dark:[&>[role=combobox]]:border dark:[&>[role=combobox]]:border-input dark:[&>[role=combobox]]:bg-input/30 dark:[&>[role=combobox]]:shadow-none [&>[role=combobox]>span]:text-sm [&>[role=combobox]>span]:leading-5 [&>[role=combobox]>span]:font-normal [&>[role=combobox]>span]:text-foreground";

/** The model new chats start with, chosen in the picker a chat's composer uses. */
function DefaultModelRow({ onAddProvider }: { onAddProvider: () => void }) {
  const [modelURI, setModelURI, saveModelURI, choice, setChoice] =
    useDefaultModelURI();
  const {
    data: modelsData,
    isError,
    isLoading,
    refetch,
  } = useQuery(rpcClient.gateway.models.live.list.experimental_liveOptions());
  const { data: disabledProviders = [] } = useQuery(
    rpcClient.providerConfig.live.disabled.experimental_liveOptions(),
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
        className={AS_SELECT}
        errors={modelsData?.errors}
        isError={isError}
        isLoading={isLoading}
        models={modelsData?.models}
        modelURI={reached.uri}
        onAddProvider={onAddProvider}
        onChoiceChange={(next) => {
          if (reached.uri) {
            setChoice(next);
            saveModelURI(reached.uri, next);
          }
        }}
        onOpenChange={(open) => {
          if (open && modelsData?.errors.length) {
            void refetch();
          }
        }}
        onValueChange={(uri) => {
          // A model's choices go with it: another starts on its defaults.
          const nextChoice = uri === reached.uri ? choice : undefined;
          setModelURI(uri);
          setChoice(nextChoice);
          saveModelURI(uri, nextChoice);
        }}
        selectedModel={reached.model}
      />
    </SettingsRow>
  );
}
