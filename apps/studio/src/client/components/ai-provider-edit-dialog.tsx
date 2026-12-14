import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { rpcClient } from "@/client/rpc/client";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import { isDefinedError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useState } from "react";

import { providerMetadataAtom } from "../atoms/provider-metadata";
import { AIProviderIcon } from "./ai-provider-icon";
import { ConfirmRemoveProvider } from "./provider-config-list-item";
import { Alert, AlertDescription } from "./ui/alert";

interface AIProviderEditDialogProps {
  config: ClientAIProviderConfig;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  open: boolean;
}

export function AIProviderEditDialog({
  config,
  onOpenChange,
  onSuccess,
  open,
}: AIProviderEditDialogProps) {
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const providerMetadata = providerMetadataMap.get(config.type);
  const [apiKey, setAPIKey] = useState("");
  // A saved key shows masked until Replace opens a field for the new one.
  const [replacingKey, setReplacingKey] = useState(false);
  const [displayName, setDisplayName] = useState(config.displayName || "");
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  // A new key the provider turned away, which can be saved anyway, as a new
  // provider can be added anyway.
  const [keyRefused, setKeyRefused] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const updateMutation = useMutation(
    rpcClient.providerConfig.update.mutationOptions(),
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

  const handleClose = () => {
    handleOpenChange(false);
  };

  const hasChanges =
    displayName.trim() !== (config.displayName || "") || newKey !== "";

  if (!providerMetadata) {
    return null;
  }

  const label = config.displayName ?? providerMetadata.name;

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent
        edits={
          apiKey !== "" || displayName !== (config.displayName || "")
            ? "unsaved"
            : undefined
        }
        maxWidth="425px"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AIProviderIcon type={config.type} />
            {label}
          </DialogTitle>
          <DialogDescription>{providerMetadata.description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-4 py-4">
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="display-name">Name</Label>
                <div className="text-xs text-muted-foreground">
                  Custom name to identify this provider
                </div>
              </div>
              <Input
                id="display-name"
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  setErrorMessage(null);
                }}
                placeholder={`E.g. ${providerMetadata.name}`}
                spellCheck={false}
                type="text"
                value={displayName}
              />
            </div>

            {config.baseURL && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="base-url">Base URL</Label>
                </div>
                <Input
                  className="font-mono"
                  disabled
                  id="base-url"
                  readOnly
                  spellCheck={false}
                  type="text"
                  value={config.baseURL}
                />
              </div>
            )}
            {providerMetadata.requiresAPIKey && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="api-key">API Key</Label>
                </div>

                {config.maskedApiKey && !replacingKey ? (
                  <div className="flex items-center gap-2">
                    <Input
                      className="font-mono"
                      disabled
                      id="api-key"
                      readOnly
                      spellCheck={false}
                      type="text"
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
                    id="api-key"
                    onChange={(e) => {
                      handleApiKeyChange(e.target.value);
                    }}
                    placeholder={`${providerMetadata.api.keyFormat ?? ""}...xyz123`}
                    spellCheck={false}
                    type="text"
                    value={apiKey}
                  />
                )}
              </div>
            )}
            {errorMessage && (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-col gap-2">
                  <div>{errorMessage}</div>
                  {keyRefused && (
                    <Button
                      className="w-fit"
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
        </DialogBody>
        <DialogFooter className="flex items-center">
          <Button
            disabled={updateMutation.isPending}
            onClick={() => {
              setConfirmingRemove(true);
            }}
            variant="ghost-destructive"
          >
            Remove…
          </Button>
          <div className="flex-1" />
          <Button onClick={handleClose} type="button" variant="outline">
            Cancel
          </Button>
          <Button
            disabled={!hasChanges || updateMutation.isPending}
            onClick={() => {
              handleSave();
            }}
          >
            {updateMutation.isPending
              ? newKey
                ? "Checking…"
                : "Saving..."
              : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
      <ConfirmRemoveProvider
        id={config.id}
        label={label}
        onOpenChange={setConfirmingRemove}
        onRemoved={onSuccess}
        open={confirmingRemove}
      />
    </Dialog>
  );
}
