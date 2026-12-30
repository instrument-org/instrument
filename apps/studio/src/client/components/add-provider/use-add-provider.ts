import { displayLocale } from "@/client/lib/display-locale";
import { type AddableProvider } from "@/client/atoms/provider-metadata";
import { type MediaKind } from "@/client/lib/media-kind";
import { fixURL } from "@/client/lib/fix-url";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  type AIProviderConfigId,
  type AIProviderType,
} from "@instrument-org/shared";
import { isDefinedError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { providerPageWords } from "./provider-words";

/** A key or a server just added. */
export interface AddedProvider {
  id: AIProviderConfigId;
  type: AIProviderType;
}

export type AddProviderPage = ReturnType<typeof useAddProvider>;

/**
 * Adding one provider: what its page says, what has been typed, and saving
 * it. The sheet and setup draw it their own way, over `AddProviderFields`.
 * What is added goes to `onAdded`, whose wait the page holds through, unless
 * the page has been left by then.
 */
export function useAddProvider({
  connectsNow = false,
  isAddedAlready,
  makes,
  onAdded,
  provider,
}: {
  /** Tries the provider as it stands on arriving, for a server with no key. */
  connectsNow?: boolean;
  /** Another of its kind is there, so this one asks for a name. */
  isAddedAlready: boolean;
  makes?: MediaKind;
  onAdded: (added: AddedProvider) => Promise<void> | void;
  provider: AddableProvider;
}) {
  const { api, name, requiresAPIKey, type } = provider;
  const isServer = type === "openai-compatible";
  const [apiKey, setApiKey] = useState("");
  const [address, setAddress] = useState(api.defaultBaseURL);
  const initialName = isServer || isAddedAlready ? "" : name;
  const [displayName, setDisplayName] = useState(initialName);
  const [error, setError] = useState<{
    canAddAnyway: boolean;
    message: string;
  }>();
  // OpenRouter connects in the browser, and its key field waits behind
  // "Paste a key instead".
  const [isPasting, setIsPasting] = useState(type !== "openrouter");
  const [isFinishing, setIsFinishing] = useState(false);
  const create = useMutation(
    rpcClient.workspace.providerConfig.create.mutationOptions(),
  );

  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  const finish = async (id: AIProviderConfigId) => {
    if (!isShown.current) {
      return;
    }
    setIsFinishing(true);
    await onAdded({ id, type });
    setIsFinishing(false);
  };

  const typedAddress = address.trim() && fixURL(address);
  // Kept only when it was changed, so a provider follows its default address
  // when that moves.
  const baseURL =
    typedAddress && typedAddress !== api.defaultBaseURL
      ? typedAddress
      : undefined;
  // Several servers with no name of their own would all read the same.
  const nameToSave =
    displayName.trim() ||
    (isServer && typedAddress ? URL.parse(typedAddress)?.host : undefined);

  const isBusy = create.isPending || isFinishing;
  const isReady =
    typedAddress !== "" &&
    (!requiresAPIKey || isServer || apiKey.trim() !== "");

  const add = async ({ isUnchecked = false } = {}) => {
    if (isBusy || !isReady) {
      return;
    }
    setError(undefined);
    if (typedAddress !== address) {
      setAddress(typedAddress);
    }
    const created = await create
      .mutateAsync(
        {
          config: {
            apiKey:
              requiresAPIKey && apiKey.trim()
                ? apiKey
                : AI_GATEWAY_API_KEY_NOT_NEEDED,
            baseURL,
            displayName: nameToSave,
            type,
          },
          skipValidation: isUnchecked,
        },
        {
          onError: (failure) => {
            setError(
              isDefinedError(failure)
                ? {
                    canAddAnyway: failure.code !== "BAD_REQUEST",
                    message: failure.message,
                  }
                : {
                    canAddAnyway: false,
                    message: "Couldn’t check the provider.",
                  },
            );
          },
        },
      )
      .catch(() => {
        // Said by `onError`.
        return undefined;
      });
    if (!created) {
      return;
    }
    const { contextTooSmall, id } = created;
    if (contextTooSmall) {
      toast.warning(
        `Context length is ${contextTooSmall.reported.toLocaleString(displayLocale)} tokens`,
        {
          description: `Chats need at least ${contextTooSmall.needed.toLocaleString(displayLocale)}. Raise the context length in the server’s model settings.`,
        },
      );
    }
    await finish(id);
  };

  const hasTried = useRef(false);
  const connectOnArriving = useEffectEvent(() => {
    if (connectsNow && !hasTried.current) {
      hasTried.current = true;
      void add();
    }
  });
  useEffect(() => {
    connectOnArriving();
  }, []);

  /** Typing over what was refused takes the refusal away. */
  const typeInto = (set: (value: string) => void) => (value: string) => {
    set(value);
    setError(undefined);
  };

  return {
    add,
    address,
    apiKey,
    baseURL,
    displayName,
    error,
    /** Another way in than typing a key failed. */
    fail: (message: string) => {
      setError({ canAddAnyway: false, message });
    },
    finish,
    /** Typed words that leaving would lose. */
    hasTyped:
      apiKey !== "" ||
      displayName !== initialName ||
      address !== api.defaultBaseURL,
    isAddedAlready,
    isBusy,
    isPasting,
    isReady,
    nameToSave,
    pasteInstead: () => {
      setIsPasting(true);
    },
    provider,
    setAddress: typeInto(setAddress),
    setApiKey: typeInto(setApiKey),
    setDisplayName: typeInto(setDisplayName),
    ...providerPageWords(provider, { isPasting, makes }),
  };
}
