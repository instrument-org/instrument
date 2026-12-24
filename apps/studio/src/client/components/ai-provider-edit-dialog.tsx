import { Field } from "@/client/components/add-provider/fields";
import {
  DefaultButton,
  PROVIDER_DIALOG_WIDTH,
  ProviderTile,
  SheetFrame,
} from "@/client/components/add-provider/sheet-frame";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { pressDefaultOnReturn } from "@/client/components/ui/press-default";
import { rpcClient } from "@/client/rpc/client";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import { isDefinedError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useState } from "react";

import { providerMetadataAtom } from "../atoms/provider-metadata";
import { ConfirmRemoveProvider } from "./provider-config-list-item";
import { Alert, AlertDescription } from "./ui/alert";

interface AIProviderEditDialogProps {
  config: ClientAIProviderConfig;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  open: boolean;
  /** Starts on the field for a new key, for one that stopped working. */
  replacesKey?: boolean;
}

export function AIProviderEditDialog({
  config,
  onOpenChange,
  onSuccess,
  open,
  replacesKey = false,
}: AIProviderEditDialogProps) {
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const providerMetadata = providerMetadataMap.get(config.type);
  const [apiKey, setAPIKey] = useState("");
  // A saved key shows masked until Replace opens a field for the new one.
  const [replacingKey, setReplacingKey] = useState(replacesKey);
  const [displayName, setDisplayName] = useState(config.displayName || "");
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  // A new key the provider turned away, which can be saved anyway, as a new
  // provider can be added anyway.
  const [keyRefused, setKeyRefused] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const updateMutation = useMutation(
    rpcClient.workspace.providerConfig.update.mutationOptions(),
  );

  const handleOpenChange = (newOpen: boolean) => {
    if (newOpen) {
      setAPIKey("");
      setReplacingKey(false);
      setDisplayName(config.displayName || "");
      setErrorMessage(null);
      setKeyRefused(false);
    }
    onOpenChange(newOpen);
  };

  const handleApiKeyChange = (value: string) => {
    setAPIKey(value);
    setErrorMessage(null);
    setKeyRefused(false);
  };

  const newKey = apiKey.trim();

  const handleSave = (skipValidation = false) => {
    updateMutation.mutate(
      {
        ...(newKey && { apiKey: newKey, skipValidation }),
        displayName: displayName.trim() || undefined,
        id: config.id,
      },
      {
        onError: (error) => {
          const refused =
            isDefinedError(error) && error.code === "UNAUTHORIZED";
          setKeyRefused(refused);
          setErrorMessage(
            refused || (isDefinedError(error) && error.code === "BAD_REQUEST")
              ? error.message
              : "Couldn’t save the provider",
          );
        },
        onSuccess: () => {
          onSuccess?.();
        },
      },
    );
  };

  const hasChanges =
    displayName.trim() !== (config.displayName || "") || newKey !== "";

  if (!providerMetadata) {
    return null;
  }

  const label = config.displayName ?? providerMetadata.name;
  const isServer = config.type === "openai-compatible";

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent
        aria-describedby={undefined}
        className="flex flex-col gap-0 overflow-hidden bg-background p-0"
        edits={
          apiKey !== "" || displayName !== (config.displayName || "")
            ? "unsaved"
            : undefined
        }
        maxWidth={PROVIDER_DIALOG_WIDTH}
        onKeyDown={pressDefaultOnReturn}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus({ preventScroll: true });
          }
        }}
      >
        <DialogTitle className="sr-only">{label}</DialogTitle>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (hasChanges && !updateMutation.isPending) {
              handleSave();
            }
          }}
        >
          <SheetFrame
            footer={
              <>
                <Button
                  disabled={updateMutation.isPending}
                  onClick={() => {
                    setConfirmingRemove(true);
                  }}
                  type="button"
                  variant="ghost-destructive"
                >
                  Remove…
                </Button>
                <span className="flex gap-2">
                  <Button
                    onClick={() => {
                      handleOpenChange(false);
                    }}
                    type="button"
                    variant="outline"
                  >
                    Cancel
                    <span aria-hidden className="contents">
                      <ShortcutKeys accelerator="Escape" />
                    </span>
                  </Button>
                  <DefaultButton
                    disabled={!hasChanges || updateMutation.isPending}
                  >
                    {updateMutation.isPending
                      ? newKey
                        ? "Checking…"
                        : "Saving…"
                      : "Save"}
                  </DefaultButton>
                </span>
              </>
            }
            line={
              config.maskedApiKey
                ? "Added with an API key."
                : isServer
                  ? "A server that works with the OpenAI API."
                  : `${providerMetadata.description}.`
            }
            mark={<ProviderTile type={config.type} />}
            title={label}
          >
            <div className="mt-5 flex flex-col gap-5">
              {config.baseURL && (
                <Field
                  label={
                    providerMetadata.requiresAPIKey && !isServer
                      ? "Base URL"
                      : "Address"
                  }
                >
                  {(id) => (
                    <Input
                      className="font-mono"
                      disabled
                      id={id}
                      readOnly
                      spellCheck={false}
                      value={config.baseURL}
                    />
                  )}
                </Field>
              )}
              {providerMetadata.requiresAPIKey && (
                <Field label={isServer ? "API key (optional)" : "API key"}>
                  {(id) =>
                    config.maskedApiKey && !replacingKey ? (
                      <div className="flex items-center gap-2">
                        <Input
                          className="font-mono"
                          disabled
                          id={id}
                          readOnly
                          spellCheck={false}
                          value={config.maskedApiKey}
                        />
                        <Button
                          onClick={() => {
                            setReplacingKey(true);
                          }}
                          type="button"
                          variant="outline"
                        >
                          Replace
                        </Button>
                      </div>
                    ) : (
                      <Input
                        autoFocus={replacingKey}
                        className="font-mono"
                        data-secret-field=""
                        id={id}
                        onChange={(event) => {
                          handleApiKeyChange(event.target.value);
                        }}
                        placeholder={
                          isServer
                            ? undefined
                            : `${providerMetadata.api.keyFormat ?? ""}...xyz123`
                        }
                        spellCheck={false}
                        type="text"
                        value={apiKey}
                      />
                    )
                  }
                </Field>
              )}
              <Field label="Name">
                {(id) => (
                  <Input
                    id={id}
                    onChange={(event) => {
                      setDisplayName(event.target.value);
                      setErrorMessage(null);
                    }}
                    placeholder={`E.g. ${providerMetadata.name}`}
                    spellCheck={false}
                    type="text"
                    value={displayName}
                  />
                )}
              </Field>
              {errorMessage && (
                <Alert variant="destructive">
                  <AlertDescription className="gap-2 text-foreground">
                    {errorMessage}
                    {keyRefused && (
                      <Button
                        onClick={() => {
                          handleSave(true);
                        }}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        Save anyway
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
              )}
            </div>
          </SheetFrame>
        </form>
      </DialogContent>
      <ConfirmRemoveProvider
        id={config.id}
        label={label}
        onOpenChange={setConfirmingRemove}
        onRemoved={onSuccess}
        open={confirmingRemove}
        type={config.type}
      />
    </Dialog>
  );
}
