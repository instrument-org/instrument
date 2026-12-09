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
import { ModelPicker } from "@/client/components/model-picker";
import { Button } from "@/client/components/ui/button";
import { Card } from "@/client/components/ui/card";
import { useDefaultModelURI } from "@/client/hooks/use-default-model-uri";
import { reachModel } from "@/client/lib/model-status";
import { rpcClient } from "@/client/rpc/client";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useState } from "react";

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
    <div className="flex flex-col gap-4">
      <h3 className="text-base font-semibold">AI providers</h3>
      <DefaultModelRow
        onAddProvider={() => {
          setShowAddProvider(true);
        }}
      />
      <div
        className="flex shrink-0 items-center justify-between"
        {...settingAnchor("add-provider")}
      >
        <h3 className="text-sm font-medium text-muted-foreground">
          AI providers
        </h3>
        <Button
          onClick={() => {
            setShowAddProvider(true);
          }}
        >
          <PlusIcon className="size-4" />
          Add provider
        </Button>
      </div>

      <div className="flex flex-col gap-3">
        <InstrumentAccountCard />
        <ChatGPTAccountCard />
        <ClaudeAccountCard />
        <GrokAccountCard />
        {providerConfigs?.map((config) => (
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
      </div>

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
    </div>
  );
}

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
    <Card className="p-4">
      <div
        className="flex items-center justify-between gap-4"
        {...settingAnchor("default-model")}
      >
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium">Default model</p>
          <p className="text-xs text-muted-foreground">
            New chats start with this model.
          </p>
        </div>
        <ModelPicker
          align="end"
          choice={choice}
          className="min-w-0 shrink"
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
      </div>
    </Card>
  );
}
