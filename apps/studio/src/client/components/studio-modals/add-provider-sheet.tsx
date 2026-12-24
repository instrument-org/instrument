import { ProviderLead } from "@/client/components/toast-brand-leads";
import { type MediaKind } from "@/client/lib/media-kind";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import {
  type AIProviderConfigId,
  AIProviderConfigIdSchema,
  type AIProviderType,
  APP_NAME,
} from "@instrument-org/shared";
import { AddProviderFields } from "@/client/components/add-provider/fields";
import {
  Added,
  ProviderList,
  ProviderRow,
  ProviderRows,
  ProviderSearch,
} from "@/client/components/add-provider/provider-list";
import { ADD_PROVIDER_TITLES } from "@/client/components/add-provider/provider-words";
import {
  DefaultButton,
  ProviderTile,
  SheetFrame,
} from "@/client/components/add-provider/sheet-frame";
import {
  EnableProvider,
  useProviderSwitch,
} from "@/client/components/settings/provider-switch";
import {
  type AddedProvider,
  useAddProvider,
} from "@/client/components/add-provider/use-add-provider";
import {
  hasNoCredits,
  useCreditsCheck,
} from "@/client/components/add-provider/use-openrouter-credits";
import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { BrandMark } from "@/client/components/brand-mark";
import { BrowserHandoffButton } from "@/client/components/browser-handoff-button";
import { ClaudeSignInCode } from "@/client/components/claude-sign-in-code";
import {
  ConnectIcon,
  claudeWaitingLine,
  grokWaitingLine,
} from "@/client/components/connect-button";
import { ModelMakerIcon } from "@/client/components/model-maker-icon";
import { type LastConnection } from "@/client/components/setup/last-connection";
import { isShortList } from "@/client/components/setup/model-choices";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { Button } from "@/client/components/ui/button";
import { openSettings } from "@/client/atoms/settings-modal";
import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { DEFAULT_ANSWER } from "@/client/components/ui/press-default";
import { RadioGroup } from "@/client/components/ui/radio-group";
import { Spinner } from "@/client/components/ui/spinner";
import {
  useChatGPTConnect,
  useClaudeConnect,
  useGrokConnect,
  useInstrumentConnect,
} from "@/client/hooks/use-connect";
import {
  type ConnectFlow,
  type ConnectResult,
} from "@/client/hooks/use-connect-flow";
import {
  type PlanProvider,
  useConnectedPlans,
} from "@/client/hooks/use-connected-plans";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { type OfferCopy, useOfferCopy } from "@/client/hooks/use-offer-copy";
import { includedFeatures, modelsHeldBack } from "@/client/lib/billing";
import {
  CONNECT_NAMES,
  CONNECT_PLANS,
  connectPageCopy,
  connectToast,
  noCreditsPageCopy,
  waitingPageCopy,
} from "@/client/lib/connect-copy";
import { showConnectToast } from "@/client/lib/connect-toast";
import {
  type MediaConnection,
  type MediaModel,
  readMediaConnection,
  saveMediaModel,
  sayMediaModelNotSaved,
} from "@/client/lib/media-models";
import { takePlanStep } from "@/client/lib/take-plan-step";
import { toast } from "@/client/lib/toast";
import {
  LongList,
  MAIN_MODEL_TITLE,
  MainModelList,
  ShortList,
  useMainModelChoice,
} from "@/client/components/setup/steps/model";
import { rpcClient } from "@/client/rpc/client";
import {
  type ConnectOutcome,
  type ConnectProvider,
} from "@instrument-org/shared";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { KeyIcon } from "@phosphor-icons/react/Key";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { fork } from "radashi";
import { type ReactNode, useEffect, useState } from "react";

const PLAN_PROVIDERS: PlanProvider[] = ["chatgpt", "claude", "grok"];
/** The subscriptions that make images and videos: a Grok account's do, ChatGPT's and Claude's don't. */
const MEDIA_PLAN_PROVIDERS: PlanProvider[] = ["grok"];

type View =
  | { kind: "answer"; outcome: ConnectOutcome; provider: ConnectProvider }
  | { kind: "list" }
  /** A provider with several image or video models was connected: which to use. */
  | { kind: "media-model"; media: MediaConnection; type: AIProviderType }
  /** A provider connected or a key was added: its main model, as setup asks it. */
  | { kind: "model"; connection?: LastConnection }
  /** OpenRouter's key was saved, on an account with nothing to spend. */
  | { kind: "no-credits"; id: AIProviderConfigId; onContinue: () => void }
  /** One provider's own page, where its key goes. */
  | { connectsNow?: boolean; kind: "provider"; type: AIProviderType };

/**
 * The Add a provider sheet: the paid subscriptions people bring (ChatGPT,
 * Claude, Grok), the providers that take a key, and local models, each row
 * marked when it is connected already, or with Enable when it is disabled in
 * Settings, which ends the sheet as adding it does. A plan connects right in its row,
 * through the same flow as setup; an answer other than ready takes the sheet
 * over, in setup's words, with the other providers beside it and a way to
 * try again. Signed out of Instrument, its free trial is offered too, and its
 * Google sign-in hands the account to what comes next
 * (`onInstrumentSignedIn`); signed in with no plan, the step its account
 * needs is offered in that row's place. A key goes on its provider's own page. Once a
 * plan connects, or a key is added, the sheet asks for the main model the way
 * setup does, which is where the default for new chats changes. For the image
 * model or the video model (`makes`) it lists only the providers that make
 * them, by the models they make them with (so no free trial for videos), and
 * ends on choosing one, or on a toast naming the only one there is.
 */
export function AddProviderSheet({
  forStoppedChat = false,
  makes,
  onBack,
  onComplete,
  onDone,
  onInstrumentSignedIn,
  onTyped,
}: {
  /** The model step starts on the new provider's model, for a chat to go on with. */
  forStoppedChat?: boolean;
  /** Only the providers that make these, ending on the model that makes them. */
  makes?: MediaKind;
  /** Back to what opened the sheet, beside Done. */
  onBack?: () => void;
  /** A provider connected, or a key was added, and the default model `picked` for new chats, if one was. */
  onComplete: (picked?: AIGatewayModelURI.Type) => void;
  /** Closed without adding one. */
  onDone: () => void;
  /** Signed in to Instrument with Google. */
  onInstrumentSignedIn: (result: ConnectResult) => void;
  /** Whether the page up holds typed words that closing would lose. */
  onTyped?: (hasTyped: boolean) => void;
}) {
  const flows = {
    chatgpt: useChatGPTConnect({ takesSignedIn: true }),
    claude: useClaudeConnect({ takesSignedIn: true }),
    grok: useGrokConnect({ takesSignedIn: true }),
    instrument: useInstrumentConnect({ takesSignedIn: true }),
  };
  const connected = useConnectedPlans();
  const { isOff, isRead: isSwitchRead } = useProviderSwitch();
  const accounts = useConnectedAccounts(isOff);
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const { data: billingStatus } = useBillingStatus();
  const hasFreeImages =
    billingStatus !== undefined &&
    includedFeatures(billingStatus).includes("images");
  const { data: providerConfigs } = useQuery(
    rpcClient.workspace.providerConfig.live.list.experimental_liveOptions(),
  );
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  // What Instrument's row says, from the snapshot the build shipped with until
  // the server answers (`billing-offer-snapshot.ts`).
  const offerCopy = useOfferCopy({ enabled: hasToken === false });
  // The rows wait for what this computer knows, so they appear once rather
  // than a row at a time, or as one provider and then another.
  const rowsReady =
    connected !== undefined &&
    isSwitchRead &&
    providerConfigs !== undefined &&
    hasToken !== undefined;
  const [view, setView] = useState<View>({ kind: "list" });
  // Kept here, so Back from a provider's page finds the list as it was.
  const [query, setQuery] = useState("");
  const planProviders = makes ? MEDIA_PLAN_PROVIDERS : PLAN_PROVIDERS;
  const showList = () => {
    setView({ kind: "list" });
  };

  /**
   * Ends on the model, once `connection` has been added for images or videos:
   * a choice of them where it makes them with several, and otherwise a toast
   * naming the one it does, saved before the sheet goes.
   */
  const chooseMediaModel = async (
    kind: MediaKind,
    connection: { id?: AIProviderConfigId; type: AIProviderType },
    addedTitle: string,
  ) => {
    const media = await readMediaConnection(kind, ({ id, type }) =>
      connection.id ? id === connection.id : type === connection.type,
    ).catch(() => undefined);
    const first = media?.firstModelURI;
    if (media && media.models.length > 1) {
      setView({ kind: "media-model", media, type: connection.type });
      return;
    }
    const model = media?.models.find(({ uri }) => uri === first)?.name;
    const description = model && `Chats now make ${kind}s with ${model}.`;
    try {
      if (first) {
        await saveMediaModel(kind, first);
      }
      toast.success(addedTitle, {
        description,
        lead: <ProviderLead type={connection.type} />,
      });
    } catch (error) {
      sayMediaModelNotSaved(kind, error);
    }
    onComplete();
  };

  const keySaved = async (added: AddedProvider, said: string) => {
    if (added.type === "openrouter" && (await hasNoCredits(added.id))) {
      setView({
        id: added.id,
        kind: "no-credits",
        onContinue: () => void endOnModel(added, said),
      });
      return;
    }
    await endOnModel(added, said);
  };

  const endOnModel = async ({ id, type }: AddedProvider, said: string) => {
    if (makes) {
      const name = providerMetadataMap.get(type)?.name ?? type;
      await chooseMediaModel(makes, { id, type }, `${name} ${said}`);
      return;
    }
    setView({
      kind: "model",
      connection: { kind: "key", providerConfigId: id },
    });
  };

  const providerAdded = (added: AddedProvider) => keySaved(added, "key added");

  const accountEnabled = async (
    provider: PlanProvider,
    id: AIProviderConfigId,
  ) => {
    if (makes) {
      await chooseMediaModel(
        makes,
        { id, type: `${provider}-account` },
        `${CONNECT_NAMES[provider]} enabled`,
      );
      return;
    }
    setView({ kind: "model", connection: { kind: "sign-in", provider } });
  };

  const settle = (provider: ConnectProvider, result: ConnectResult) => {
    const { outcome } = result;
    if (outcome.kind === "canceled") {
      return;
    }
    if (outcome.kind === "ready" && provider === "instrument") {
      onInstrumentSignedIn(result);
      return;
    }
    if (outcome.kind === "ready" && makes) {
      void chooseMediaModel(
        makes,
        { type: "grok-account" },
        connectToast(outcome, provider)?.title ?? CONNECT_NAMES[provider],
      );
      return;
    }
    if (outcome.kind === "ready") {
      showConnectToast(result, provider);
      setView({ kind: "model", connection: { kind: "sign-in", provider } });
      return;
    }
    setView({ kind: "answer", outcome, provider });
  };
  const connect = (provider: ConnectProvider) => {
    // One sign-in at a time: the browser has room for one.
    for (const other of Object.keys(flows) as ConnectProvider[]) {
      if (other !== provider) {
        flows[other].cancel();
      }
    }
    void flows[provider].start().then((result) => {
      if (result) {
        settle(provider, result);
      }
    });
  };

  const rowFor = (provider: ConnectProvider, title?: string) => {
    const account =
      provider !== "instrument" && connected?.[provider]
        ? accounts[provider]
        : undefined;
    const offId = account?.offId;
    return (
      <ConnectRow
        connectedAs={account && (account.line ?? "Connected")}
        enable={
          provider !== "instrument" &&
          offId && (
            <EnableProvider
              id={offId}
              name={CONNECT_NAMES[provider]}
              onEnabled={() => accountEnabled(provider, offId)}
            />
          )
        }
        flow={flows[provider]}
        offerCopy={offerCopy}
        key={provider}
        onCancel={flows[provider].cancel}
        onStart={() => {
          connect(provider);
        }}
        provider={provider}
        title={title}
        waitingLine={waitingLineFor(provider, flows)}
        below={
          provider === "claude" &&
          flows.claude.phase === "signing-in" &&
          flows.claude.status?.signingIn &&
          flows.claude.status.signInLink && (
            <ClaudeSignInCode
              className="-mt-1 pr-4 pb-3 pl-15"
              link={flows.claude.status.signInLink}
            />
          )
        }
      />
    );
  };
  // Instrument's plans make images and no videos.
  const offersInstrument = makes !== "video";
  // Signed in with no plan, what stands in the way of its models, in the
  // words the model picker says it in. Images come with a free account.
  const planStep =
    offersInstrument && (makes !== "image" || !hasFreeImages)
      ? modelsHeldBack(billingStatus, new Date())
      : undefined;
  const planAction = planStep?.action;
  const instrumentRow =
    offersInstrument && hasToken === false ? (
      rowFor("instrument")
    ) : planStep && planAction ? (
      <ProviderRow
        data-connect-row="instrument"
        end={
          <Button
            onClick={() => {
              takePlanStep(planAction);
            }}
            size="sm"
            variant="brand"
          >
            {planAction.label}
          </Button>
        }
        key="instrument"
        line={planStep.title}
        mark={<BrandMark className="size-8" />}
        name={APP_NAME}
      />
    ) : undefined;

  if (view.kind === "model") {
    return (
      <ModelView
        connection={view.connection}
        forStoppedChat={forStoppedChat}
        onSaved={onComplete}
        onSkip={() => {
          onComplete();
        }}
      />
    );
  }

  if (view.kind === "media-model" && makes) {
    return (
      <MediaModelView
        kind={makes}
        media={view.media}
        onDone={() => {
          onComplete();
        }}
        type={view.type}
      />
    );
  }

  // Back from the browser while the plan is checked: the sheet waits with
  // it, as setup does, rather than leaving the wait to one line in a row.
  const returning = PLAN_PROVIDERS.find(
    (provider) =>
      flows[provider].phase === "checking" ||
      (provider === "claude" &&
        flows.claude.phase === "signing-in" &&
        flows.claude.status?.finishing),
  );
  if (returning) {
    return (
      <ReturningView
        line={waitingLineFor(returning, flows)}
        onCancel={flows[returning].cancel}
        provider={returning}
      />
    );
  }

  const adding =
    view.kind === "provider" ? providerMetadataMap.get(view.type) : undefined;
  if (view.kind === "provider" && adding) {
    return (
      <ProviderPage
        connectsNow={view.connectsNow}
        isAddedAlready={
          providerConfigs?.some(({ type }) => type === view.type) ?? false
        }
        key={view.type}
        makes={makes}
        onAdded={providerAdded}
        onBack={showList}
        onOtherServer={() => {
          setView({ kind: "provider", type: "openai-compatible" });
        }}
        onTyped={onTyped}
        provider={adding}
      />
    );
  }

  if (view.kind === "no-credits") {
    return (
      <NoCreditsView
        id={view.id}
        onContinue={view.onContinue}
        rows={
          <>
            {planProviders.map((provider) => rowFor(provider))}
            {instrumentRow}
            <ProviderRow
              end={
                <CaretRightIcon className="size-3.5 text-muted-foreground" />
              }
              mark={<KeyIcon className="size-5 text-muted-foreground" />}
              name={noCreditsPageCopy().otherKey}
              onClick={() => {
                setView({ kind: "provider", type: "openrouter" });
              }}
            />
          </>
        }
      />
    );
  }

  if (view.kind === "answer") {
    const copy = connectPageCopy(view.outcome, view.provider);
    const retrying = flows[view.provider];
    return (
      <SheetFrame
        footer={
          <>
            <Button onClick={showList} variant="ghost">
              Back
            </Button>
            <BrowserHandoffButton
              {...(!retrying.waiting && DEFAULT_ANSWER)}
              onCancel={retrying.cancel}
              onStart={() => {
                connect(view.provider);
              }}
              variant="brand"
              waiting={retrying.waiting}
            >
              Try {CONNECT_NAMES[view.provider]} again
              <span aria-hidden className="contents">
                <ShortcutKeys accelerator="Enter" />
              </span>
            </BrowserHandoffButton>
          </>
        }
      >
        <div className="flex flex-col items-center text-center">
          <AnswerMark
            badge={
              view.outcome.kind === "out-of-usage" ? ClockIcon : WarningIcon
            }
          >
            <ConnectIcon className="size-7" provider={view.provider} />
          </AnswerMark>
          <h2 className="font-serif text-[22px] font-medium text-foreground">
            {copy?.title}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {retrying.waiting
              ? waitingLineFor(view.provider, flows)
              : copy?.subtitle}
          </p>
        </div>
        <div className="mt-6 pb-1">
          <ProviderRows>
            {planProviders
              .filter((provider) => provider !== view.provider)
              .map((provider) =>
                rowFor(provider, `Use ${CONNECT_NAMES[provider]} instead`),
              )}
            {view.provider !== "instrument" && instrumentRow}
            <ProviderRow
              end={
                <CaretRightIcon className="size-3.5 text-muted-foreground" />
              }
              line={KEY_LINES[makes ?? "chat"]}
              mark={<KeyIcon className="size-5 text-muted-foreground" />}
              name="An API key"
              onClick={showList}
            />
          </ProviderRows>
        </div>
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      // Tall enough that searching doesn't change the sheet's height.
      bodyClassName={makes ? undefined : "h-110"}
      footer={
        <>
          {onBack && (
            <Button onClick={onBack} variant="ghost">
              Back
            </Button>
          )}
          <Button className="ml-auto" onClick={onDone} variant="outline">
            Done
          </Button>
        </>
      }
      line={<WaysIn offersInstrument={offersInstrument} />}
      search={!makes && <ProviderSearch onChange={setQuery} value={query} />}
      title={ADD_PROVIDER_TITLES[makes ?? "chat"]}
    >
      {rowsReady && (
        <ProviderList
          configs={providerConfigs}
          isOff={isOff}
          makes={makes}
          onConnect={(type) => {
            setView({ connectsNow: true, kind: "provider", type });
          }}
          onEnabled={(enabled) => keySaved(enabled, "enabled")}
          onOpen={(type) => {
            setView({ kind: "provider", type });
          }}
          query={query}
          subscriptions={[
            ...(instrumentRow
              ? [
                  {
                    row: instrumentRow,
                    words: `${APP_NAME} ${planStep?.title ?? `${offerCopy.title} ${offerCopy.line}`}`,
                  },
                ]
              : []),
            ...planProviders.map((provider) => ({
              row: rowFor(provider),
              words: `${CONNECT_NAMES[provider]} ${CONNECT_PLANS[provider]}`,
            })),
          ]}
        />
      )}
    </SheetFrame>
  );
}

/** What the sheet takes, under its title. */
function WaysIn({ offersInstrument }: { offersInstrument: boolean }) {
  return (
    <>
      <span hidden={!offersInstrument}>
        {/* copy: neil */}
        Use {APP_NAME}’s AI, or bring your own paid AI subscription or API key.
      </span>
      {!offersInstrument && (
        <span>
          {/* copy: jeremy */}
          Bring your own paid AI subscription or API key.
        </span>
      )}
    </>
  );
}

/** Some of the providers that take a key, for the row that leads to them all. */
const KEY_LINES: Record<"chat" | MediaKind, string> = {
  chat: "Anthropic, OpenAI, OpenRouter and more",
  image: "OpenAI, Google, OpenRouter and more",
  video: "Google, OpenRouter, xAI and more",
};

/** One provider's own page: its key, or its address, and Add. */
function ProviderPage({
  onBack,
  onOtherServer,
  onTyped,
  ...adding
}: Parameters<typeof useAddProvider>[0] & {
  onBack: () => void;
  onOtherServer: () => void;
  onTyped?: (hasTyped: boolean) => void;
}) {
  const page = useAddProvider(adding);
  const { hasTyped } = page;
  useEffect(() => {
    onTyped?.(hasTyped);
    return () => {
      onTyped?.(false);
    };
  }, [hasTyped, onTyped]);
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void page.add();
      }}
    >
      <SheetFrame
        footer={
          <>
            <Button onClick={onBack} type="button" variant="ghost">
              Back
            </Button>
            {page.isPasting && (
              <DefaultButton disabled={page.isBusy || !page.isReady}>
                {page.isBusy
                  ? "Checking…"
                  : adding.provider.requiresAPIKey
                    ? "Add"
                    : "Connect"}
              </DefaultButton>
            )}
          </>
        }
        line={page.line}
        mark={<ProviderTile type={adding.provider.type} />}
        title={page.title}
      >
        <AddProviderFields onOtherServer={onOtherServer} page={page} />
      </SheetFrame>
    </form>
  );
}

/**
 * Which of the models a provider just added makes images or videos with.
 * Skip leaves the setting where it is.
 */
function MediaModelView({
  kind,
  media: { firstModelURI, models },
  onDone,
  type,
}: {
  kind: MediaKind;
  media: MediaConnection;
  onDone: () => void;
  type: AIProviderType;
}) {
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const [picked, setPicked] = useState(firstModelURI ?? models[0]?.uri);
  const save = useMutation({
    mutationFn: (uri: AIGatewayModelURI.Type) => saveMediaModel(kind, uri),
    onError: (error) => {
      sayMediaModelNotSaved(kind, error);
    },
    onSuccess: onDone,
  });
  const rowProps = (model: MediaModel) => ({
    icon: <ModelMakerIcon author={model.maker} />,
    id: `media-model-${model.uri}`,
    isSelected: model.uri === picked,
    name: model.name,
    value: model.uri,
  });
  return (
    <SheetFrame
      footer={
        <>
          <Button onClick={onDone} variant="ghost">
            Skip
          </Button>
          <DefaultButton
            disabled={save.isPending}
            onClick={() => {
              if (picked) {
                save.mutate(picked);
              }
            }}
          >
            Done
          </DefaultButton>
        </>
      }
      line={`${providerMetadataMap.get(type)?.name ?? type} is connected. You can change this later in Settings.`}
      mark={<ProviderTile type={type} />}
      title={`Choose ${kind === "image" ? "an" : "a"} ${kind} model`}
    >
      <RadioGroup
        aria-label={`${kind === "image" ? "Image" : "Video"} model`}
        className="mt-5 grid-cols-[minmax(0,1fr)] gap-0"
        onValueChange={(uri) => {
          setPicked(models.find((model) => model.uri === uri)?.uri);
        }}
        value={picked ?? ""}
      >
        {isShortList(models) ? (
          <ShortList chosen={picked} models={models} rowProps={rowProps} />
        ) : (
          <LongList
            count={models.length}
            groups={(query) => mediaModelGroups(models, query)}
            rowProps={rowProps}
          />
        )}
      </RadioGroup>
    </SheetFrame>
  );
}

/** A catalog's recommended models before the rest, or the ones a search finds. */
function mediaModelGroups(models: MediaModel[], query: string) {
  const needle = query.trim().toLowerCase();
  const found = models.filter(({ name }) =>
    name.toLowerCase().includes(needle),
  );
  const [recommended, more] = fork(found, (model) => !!model.recommended);
  return [
    { label: "Recommended", models: recommended },
    { label: recommended.length > 0 ? "More models" : "Models", models: more },
  ].filter((group) => group.models.length > 0);
}

/**
 * Setup's main model step in the sheet: the same list and line, with Skip
 * leaving the default where it is and Done making the one picked the
 * default for new chats.
 */
function ModelView({
  connection,
  forStoppedChat,
  onSaved,
  onSkip,
}: {
  /** What was just connected, whose models the list holds to. */
  connection?: LastConnection;
  forStoppedChat: boolean;
  /** The model made the default, absent when none was listed to pick. */
  onSaved: (modelURI?: AIGatewayModelURI.Type) => void;
  onSkip: () => void;
}) {
  const choice = useMainModelChoice(connection, {
    startsOnNew: forStoppedChat,
  });
  return (
    <SheetFrame
      footer={
        <>
          <Button onClick={onSkip} variant="ghost">
            Skip
          </Button>
          <DefaultButton
            disabled={choice.isLoading || choice.isSaving}
            onClick={() => {
              choice.save(onSaved);
            }}
          >
            {choice.doneLabel("Done")}
          </DefaultButton>
        </>
      }
      line={choice.subtitle}
      title={MAIN_MODEL_TITLE}
    >
      <MainModelList choice={choice} className="mt-5" />
    </SheetFrame>
  );
}

/**
 * An OpenRouter key on an account with nothing to spend, in setup's words:
 * the other providers, a different key, a check again once credits are
 * added, and going on with it as it is, since the key is saved already.
 */
function NoCreditsView({
  id,
  onContinue,
  rows,
}: {
  id: AIProviderConfigId;
  onContinue: () => void;
  rows: ReactNode;
}) {
  const copy = noCreditsPageCopy();
  // Held while the models are read, which can take a moment.
  const [isGoingOn, setIsGoingOn] = useState(false);
  const goOn = () => {
    setIsGoingOn(true);
    onContinue();
  };
  const credits = useCreditsCheck(id, goOn);
  return (
    <SheetFrame
      footer={
        <>
          <Button disabled={isGoingOn} onClick={goOn} variant="ghost">
            Continue anyway
          </Button>
          <DefaultButton
            disabled={isGoingOn || credits.isChecking}
            onClick={() => {
              void credits.checkAgain();
            }}
          >
            {credits.isChecking ? "Checking…" : copy.retry}
          </DefaultButton>
        </>
      }
    >
      <div className="flex flex-col items-center text-center">
        <AnswerMark badge={WarningIcon}>
          <AIProviderIcon className="size-7" colored type="openrouter" />
        </AnswerMark>
        <h2 className="font-serif text-[22px] font-medium text-foreground">
          {copy.title}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {credits.isStillNone ? copy.stillNone : copy.subtitle}
        </p>
      </div>
      <div className="mt-6 pb-1">
        <ProviderRows>{rows}</ProviderRows>
      </div>
    </SheetFrame>
  );
}

/** Signed in and back from the browser, while the plan is checked. */
function ReturningView({
  line,
  onCancel,
  provider,
}: {
  line: ReactNode;
  onCancel: () => void;
  provider: PlanProvider;
}) {
  const copy = waitingPageCopy(provider, "back");
  return (
    <SheetFrame
      footer={
        <Button className="ml-auto" onClick={onCancel} variant="ghost">
          Cancel
        </Button>
      }
    >
      <div className="flex flex-col items-center py-6 text-center">
        <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted">
          <ConnectIcon className="size-7" provider={provider} />
        </div>
        <h2 className="font-serif text-[22px] font-medium text-foreground">
          {copy.title}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">{copy.subtitle}</p>
        <div className="mt-6 flex items-center gap-3 text-sm text-muted-foreground">
          <Spinner className="size-4 shrink-0" delay={0} />
          <span data-waiting-line>{line}</span>
        </div>
      </div>
    </SheetFrame>
  );
}

/**
 * Each plan's connected account, for its row to say: its email, or how many
 * when there are several, leaving out those disabled in Settings. With every
 * one of them disabled, `offId` is the first, to enable. Changing one is
 * Settings' job, which the row's Manage opens.
 */
function useConnectedAccounts(
  isOff: (id: string) => boolean,
): Record<PlanProvider, { line?: string; offId?: AIProviderConfigId }> {
  const { data: chatgpt } = useQuery(
    rpcClient.workspace.chatgptAccount.live.status.experimental_liveOptions(),
  );
  const { data: claude } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const { data: grok } = useQuery(
    rpcClient.workspace.grokAccount.live.status.experimental_liveOptions(),
  );
  const standing = (
    signedIn: { email?: string | null; id: string; label?: string }[],
  ) => {
    const [only, ...others] = signedIn.filter(({ id }) => !isOff(id));
    if (!only) {
      const off = signedIn[0];
      return off ? { offId: AIProviderConfigIdSchema.parse(off.id) } : {};
    }
    const name = only.email ?? only.label;
    return {
      line:
        others.length > 0
          ? `${others.length + 1} accounts connected`
          : name && `Connected as ${name}`,
    };
  };
  return {
    chatgpt: standing(
      (chatgpt?.accounts ?? []).filter(({ state }) => state === "signed-in"),
    ),
    // An account Claude gives no email for is labeled with its own name.
    claude: standing(
      (claude?.accounts ?? []).flatMap((account) =>
        account.kind === "signed-in"
          ? [{ email: account.email, id: account.id }]
          : [],
      ),
    ),
    grok: standing(
      (grok?.accounts ?? []).filter(({ state }) => state === "signed-in"),
    ),
  };
}

/** A plan's row: its mark and plans, and Sign in, Manage, Enable, or the wait. */
function ConnectRow({
  below,
  connectedAs,
  enable,
  flow,
  offerCopy,
  onCancel,
  onStart,
  provider,
  title,
  waitingLine,
}: {
  below?: ReactNode;
  /** The connected account, in place of the plans, as "Connected as …". */
  connectedAs?: string;
  /** Its Enable button, while it is disabled in Settings. */
  enable?: ReactNode;
  flow: ConnectFlow<void>;
  /** What Instrument's own row says. */
  offerCopy: OfferCopy;
  onCancel: () => void;
  onStart: () => void;
  provider: ConnectProvider;
  /** In place of the provider's own name, as "Use Claude instead". */
  title?: string;
  waitingLine: ReactNode;
}) {
  const isInstrument = provider === "instrument";
  return (
    <ProviderRow
      below={below}
      data-connect-row={provider}
      end={
        enable ? (
          enable
        ) : connectedAs ? (
          <Button
            onClick={() => {
              openSettings({
                setting: `${provider}-account`,
                tab: "Providers",
              });
            }}
            size="sm"
            variant="ghost"
          >
            Manage
          </Button>
        ) : (
          <BrowserHandoffButton
            onCancel={onCancel}
            onStart={onStart}
            size="sm"
            variant={isInstrument ? "brand" : "default"}
            waiting={flow.waiting}
          >
            {isInstrument ? "Continue" : "Sign in"}
          </BrowserHandoffButton>
        )
      }
      isOff={!!enable}
      line={
        enable ? (
          "Disabled"
        ) : connectedAs ? (
          <Added>{connectedAs}</Added>
        ) : flow.waiting ? (
          waitingLine
        ) : isInstrument ? (
          offerCopy.line
        ) : (
          CONNECT_PLANS[provider]
        )
      }
      mark={
        isInstrument ? (
          <BrandMark className="size-8" />
        ) : (
          <ConnectIcon className="size-5" provider={provider} />
        )
      }
      name={title ?? (isInstrument ? offerCopy.title : CONNECT_NAMES[provider])}
    />
  );
}

/**
 * The provider's mark, badged with what the answer is about, as setup's own
 * answer pages show it (`BrandTile`).
 */
function AnswerMark({
  badge: Badge,
  children,
}: {
  badge: typeof WarningIcon;
  children: ReactNode;
}) {
  return (
    <div className="relative mb-4 flex size-14 items-center justify-center rounded-2xl border bg-card shadow-xs">
      {children}
      <span className="absolute -right-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full bg-warning-100 text-warning-700 shadow-(--shadow-badge) ring-1 ring-background">
        <Badge className="size-3" weight="bold" />
      </span>
    </div>
  );
}

function waitingLineFor(
  provider: ConnectProvider,
  flows: {
    claude: ReturnType<typeof useClaudeConnect>;
    grok: ReturnType<typeof useGrokConnect>;
  } & Record<ConnectProvider, ConnectFlow<void>>,
): ReactNode {
  const flow = flows[provider];
  if (flow.phase === "checking") {
    return `Checking your ${CONNECT_NAMES[provider]} subscription`;
  }
  switch (provider) {
    case "claude": {
      return claudeWaitingLine(flows.claude.status);
    }
    case "grok": {
      return grokWaitingLine(flows.grok.userCode);
    }
    case "chatgpt": {
      return "Finish signing in with ChatGPT in your browser";
    }
    case "instrument": {
      return "Finish signing in with Google in your browser";
    }
  }
}
