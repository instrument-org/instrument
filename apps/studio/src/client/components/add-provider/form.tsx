import { type MediaKind } from "@/client/lib/media-kind";
import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { fixURL } from "@/client/lib/fix-url";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  type AIProviderType,
} from "@instrument-org/shared";
import { isDefinedError } from "@orpc/client";
import { LockIcon } from "@phosphor-icons/react/Lock";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { type ReactNode, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { ProviderPicker } from "../provider-picker";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "../ui/accordion";
import { Alert, AlertDescription } from "../ui/alert";
import { ConnectOpenRouter } from "./connect-openrouter";
import { ProviderLinks } from "./provider-links";

type AddProviderAction =
  | {
      allowBypass: boolean;
      message: string;
      type: "SET_ERROR";
      validationFailed: boolean;
    }
  | {
      baseURL?: string;
      displayName?: string;
      providerType: AIProviderType;
      type: "SELECT_PROVIDER";
    }
  | { type: "CLEAR_ERROR" }
  | { type: "SET_API_KEY"; value: string }
  | { type: "SET_BASE_URL"; value: string }
  | { type: "SET_DISPLAY_NAME"; value: string };

interface AddProviderState {
  allowBypass: boolean;
  apiKey: string;
  baseURL: string;
  displayName: string;
  errorMessage: null | string;
  selectedProviderType: AIProviderType | undefined;
  validationFailed: boolean;
}

const initialState: AddProviderState = {
  allowBypass: false,
  apiKey: "",
  baseURL: "",
  displayName: "",
  errorMessage: null,
  selectedProviderType: undefined,
  validationFailed: false,
};

export function AddProviderForm({
  makes,
  onBack,
  onSuccess,
  providers,
  showTitle = true,
  submitLabel = "Save",
}: {
  /** Lists only the providers that make these. */
  makes?: MediaKind;
  onBack?: () => void;
  onSuccess: () => void;
  providers: ClientAIProviderConfig[];
  /** Off where the page around the form has the title already (setup). */
  showTitle?: boolean;
  submitLabel?: string;
}) {
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const [state, dispatch] = useReducer(addProviderReducer, initialState);
  const displayNameInputRef = useRef<HTMLInputElement>(null);
  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  const [advancedOpen, setAdvancedOpen] = useState<string | undefined>(
    undefined,
  );
  // A provider that can connect in the browser leads with that, and its key
  // field waits behind "Paste a key instead".
  const [pasteKey, setPasteKey] = useState(false);

  const createMutation = useMutation(
    rpcClient.providerConfig.create.mutationOptions(),
  );

  const providerMetadata = state.selectedProviderType
    ? providerMetadataMap.get(state.selectedProviderType)
    : undefined;

  const requiresAPIKey = providerMetadata?.requiresAPIKey ?? true;
  const isOpenAICompatible = state.selectedProviderType === "openai-compatible";

  const isSecondProviderOfSameType = state.selectedProviderType
    ? providers.some((p) => p.type === state.selectedProviderType)
    : false;

  const canConnect = state.selectedProviderType === "openrouter";
  const showKeyField = !canConnect || pasteKey;

  const hasSelectedProvider = state.selectedProviderType !== undefined;
  // A custom server may take no key at all, as a server on this computer often does.
  const keyOptional = isOpenAICompatible;
  const hasAPIKey =
    !requiresAPIKey || keyOptional || Boolean(state.apiKey.trim());
  const hasValidBaseURL = Boolean(state.baseURL.trim());

  const isFormValid = hasSelectedProvider && hasAPIKey && hasValidBaseURL;

  const handleApiKeyChange = (value: string) => {
    dispatch({ type: "SET_API_KEY", value });
  };

  const handleBaseURLChange = (value: string) => {
    dispatch({ type: "SET_BASE_URL", value });
  };

  const handleDisplayNameChange = (value: string) => {
    dispatch({ type: "SET_DISPLAY_NAME", value });
  };

  const renderDisplayNameField = (description: ReactNode) =>
    providerMetadata && (
      <LabeledField
        description={description}
        htmlFor="display-name"
        label="Name"
      >
        <Input
          id="display-name"
          onChange={(e) => {
            handleDisplayNameChange(e.target.value);
          }}
          placeholder={`E.g. My ${providerMetadata.name}`}
          ref={displayNameInputRef}
          spellCheck={false}
          type="text"
          value={state.displayName}
        />
      </LabeledField>
    );

  const renderBaseURLField = ({
    description,
    placeholder,
  }: {
    description: ReactNode;
    placeholder: string;
  }) => (
    <LabeledField description={description} htmlFor="base-url" label="Base URL">
      <Input
        className="font-mono"
        id="base-url"
        onChange={(e) => {
          handleBaseURLChange(e.target.value);
        }}
        placeholder={placeholder}
        spellCheck={false}
        type="text"
        value={state.baseURL}
      />
    </LabeledField>
  );

  const handleProviderSelect = (providerType: AIProviderType | undefined) => {
    if (providerType) {
      const selectedProviderMetadata = providerMetadataMap.get(providerType);
      const hasExistingProvider = providers.some(
        (p) => p.type === providerType,
      );

      const shouldSetDefaultDisplayName =
        providerType !== "openai-compatible" && !hasExistingProvider;

      const displayName = shouldSetDefaultDisplayName
        ? (selectedProviderMetadata?.name ?? "")
        : "";

      const baseURL = selectedProviderMetadata?.api.defaultBaseURL ?? "";

      dispatch({
        baseURL,
        displayName,
        providerType,
        type: "SELECT_PROVIDER",
      });

      setAdvancedOpen(undefined);
      setPasteKey(false);

      setTimeout(() => {
        if (!shouldSetDefaultDisplayName) {
          displayNameInputRef.current?.focus();
        } else if (providerType !== "openrouter") {
          apiKeyInputRef.current?.focus();
        }
      }, 0);
    }
  };

  // The base URL to save: only one the user changed, so a config follows the
  // default when it moves.
  const customBaseURL = () => {
    if (!state.baseURL.trim()) {
      return undefined;
    }
    const normalizedBaseURL = fixURL(state.baseURL);
    return normalizedBaseURL === providerMetadata?.api.defaultBaseURL
      ? undefined
      : normalizedBaseURL;
  };

  const handleSave = async (skipValidation = false) => {
    if (!state.selectedProviderType) {
      return;
    }

    const defaultBaseURL = providerMetadata?.api.defaultBaseURL ?? "";

    let baseURLToSave: string | undefined;

    if (state.baseURL.trim()) {
      const normalizedBaseURL = fixURL(state.baseURL);
      if (normalizedBaseURL !== state.baseURL) {
        dispatch({
          type: "SET_BASE_URL",
          value: normalizedBaseURL,
        });
      }
      // Only save the base URL if the user modified it from the default.
      // This allows us to update defaults in the future without affecting
      // existing configurations.
      if (normalizedBaseURL !== defaultBaseURL) {
        baseURLToSave = normalizedBaseURL;
      }
    }

    const config = {
      apiKey:
        requiresAPIKey && state.apiKey.trim()
          ? state.apiKey
          : AI_GATEWAY_API_KEY_NOT_NEEDED,
      baseURL: baseURLToSave,
      displayName: state.displayName.trim() || undefined,
      type: state.selectedProviderType,
    };
    try {
      const { contextTooSmall } = await createMutation.mutateAsync(
        { config, skipValidation },
        {
          onError: (error) => {
            if (isDefinedError(error)) {
              const isBadRequest = error.code === "BAD_REQUEST";
              dispatch({
                allowBypass: !isBadRequest,
                message: error.message,
                type: "SET_ERROR",
                validationFailed: true,
              });
            } else {
              dispatch({
                allowBypass: false,
                message: "Couldn’t check the provider",
                type: "SET_ERROR",
                validationFailed: true,
              });
            }
          },
        },
      );
      if (contextTooSmall) {
        toast.warning(
          `Context length is ${contextTooSmall.reported.toLocaleString()} tokens`,
          {
            description: `Chats need at least ${contextTooSmall.needed.toLocaleString()}. Raise the context length in the server’s model settings.`,
          },
        );
      }
      onSuccess();
    } catch {
      // Handled in onError
    }
  };

  const saving = createMutation.isPending;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleSave();
      }}
    >
      {showTitle && (
        <div className="mb-4 flex flex-col gap-2 text-center">
          <h2 className="font-serif text-xl leading-tight font-medium">
            Add an AI provider
          </h2>
        </div>
      )}
      <div className="flex flex-col gap-y-3 py-3">
        <div className="flex flex-col gap-y-1">
          <Label>Provider</Label>
        </div>

        <ProviderPicker
          makes={makes}
          onSelect={handleProviderSelect}
          selectedProvider={state.selectedProviderType}
        />

        {state.selectedProviderType && providerMetadata && (
          <>
            {isOpenAICompatible && (
              <>
                {renderDisplayNameField(
                  "Custom name to identify this provider",
                )}
                {renderBaseURLField({
                  description:
                    "The base URL of your OpenAI-compatible endpoint",
                  placeholder: "E.g. https://api.example.com/v1",
                })}
              </>
            )}

            {isSecondProviderOfSameType &&
              !isOpenAICompatible &&
              renderDisplayNameField(
                `Name this one so you can tell your ${providerMetadata.name} accounts apart.`,
              )}

            {requiresAPIKey ? (
              <>
                <div className="flex flex-col gap-y-1">
                  <Label htmlFor="api-key">
                    {keyOptional ? "API Key (optional)" : "API Key"}
                  </Label>
                  {!isOpenAICompatible && (
                    <ProviderLinks
                      keyURL={
                        canConnect ? undefined : providerMetadata.api.keyURL
                      }
                      name={providerMetadata.name}
                      url={providerMetadata.url}
                    />
                  )}
                </div>

                {canConnect && (
                  <ConnectOpenRouter
                    baseURL={customBaseURL()}
                    displayName={state.displayName.trim() || undefined}
                    onConnected={onSuccess}
                    onFailed={(message) => {
                      dispatch({
                        allowBypass: false,
                        message,
                        type: "SET_ERROR",
                        validationFailed: false,
                      });
                    }}
                  />
                )}

                {!showKeyField && (
                  <button
                    className="self-center text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    onClick={() => {
                      flushSync(() => {
                        setPasteKey(true);
                      });
                      apiKeyInputRef.current?.focus();
                    }}
                    type="button"
                  >
                    Paste a key instead
                  </button>
                )}
              </>
            ) : (
              <ProviderLinks
                name={providerMetadata.name}
                url={providerMetadata.url}
              />
            )}

            {requiresAPIKey && showKeyField && (
              <>
                <Input
                  className="font-mono"
                  data-secret-field=""
                  id="api-key"
                  onChange={(e) => {
                    handleApiKeyChange(e.target.value);
                  }}
                  placeholder={`${providerMetadata.api.keyFormat ?? ""}...xyz123`}
                  ref={apiKeyInputRef}
                  spellCheck={false}
                  type="text"
                  value={state.apiKey}
                />

                <div className="flex items-start gap-2">
                  <LockIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">
                    Your API key is encrypted and stored on your device
                  </p>
                </div>
              </>
            )}

            {!isOpenAICompatible && (
              <Accordion
                collapsible
                onValueChange={setAdvancedOpen}
                type="single"
                value={advancedOpen}
              >
                <AccordionItem className="border-b-0" value="advanced">
                  <AccordionTrigger
                    className="justify-start gap-1.5 py-3 text-xs font-normal
                      text-muted-foreground"
                  >
                    Advanced
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="flex flex-col gap-y-3">
                      {!isSecondProviderOfSameType &&
                        renderDisplayNameField(
                          "Custom name to identify this provider",
                        )}
                      {renderBaseURLField({
                        description: (
                          <>
                            Only change this if you know what you&apos;re doing.
                            Use the{" "}
                            <span
                              className="cursor-pointer underline
                                underline-offset-2 hover:text-foreground"
                              onClick={() => {
                                handleProviderSelect("openai-compatible");
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  handleProviderSelect("openai-compatible");
                                }
                              }}
                              role="button"
                              tabIndex={0}
                            >
                              OpenAI-compatible provider
                            </span>{" "}
                            if you want to add a custom OpenAI-compatible
                            provider.
                          </>
                        ),
                        placeholder: providerMetadata.api.defaultBaseURL,
                      })}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            )}
          </>
        )}

        {state.errorMessage && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-col gap-2">
              <div>{state.errorMessage}</div>
              {state.validationFailed && state.allowBypass && (
                <Button
                  className="w-fit"
                  onClick={() => handleSave(true)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Add anyway
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
      </div>
      <div className="flex justify-end gap-2">
        {onBack && (
          <Button onClick={onBack} type="button" variant="outline">
            Back
          </Button>
        )}
        {showKeyField && (
          <Button
            disabled={saving || !isFormValid}
            type="submit"
            variant="default"
          >
            {saving ? "Saving..." : submitLabel}
          </Button>
        )}
      </div>
    </form>
  );
}

function addProviderReducer(
  state: AddProviderState,
  action: AddProviderAction,
): AddProviderState {
  switch (action.type) {
    case "CLEAR_ERROR": {
      return {
        ...state,
        allowBypass: false,
        errorMessage: null,
        validationFailed: false,
      };
    }

    case "SELECT_PROVIDER": {
      return {
        ...state,
        allowBypass: false,
        baseURL: action.baseURL ?? "",
        displayName: action.displayName ?? "",
        errorMessage: null,
        selectedProviderType: action.providerType,
        validationFailed: false,
      };
    }

    case "SET_API_KEY": {
      return {
        ...state,
        allowBypass: false,
        apiKey: action.value,
        errorMessage: null,
        validationFailed: false,
      };
    }

    case "SET_BASE_URL": {
      return {
        ...state,
        allowBypass: false,
        baseURL: action.value,
        errorMessage: null,
        validationFailed: false,
      };
    }

    case "SET_DISPLAY_NAME": {
      return {
        ...state,
        displayName: action.value,
      };
    }

    case "SET_ERROR": {
      return {
        ...state,
        allowBypass: action.allowBypass,
        errorMessage: action.message,
        validationFailed: action.validationFailed,
      };
    }

    default: {
      return state;
    }
  }
}

function LabeledField({
  children,
  description,
  htmlFor,
  label,
}: {
  children: ReactNode;
  description?: ReactNode;
  htmlFor: string;
  label: ReactNode;
}) {
  return (
    <>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor={htmlFor}>{label}</Label>
        {description && (
          <div className="text-xs text-muted-foreground">{description}</div>
        )}
      </div>
      {children}
    </>
  );
}
