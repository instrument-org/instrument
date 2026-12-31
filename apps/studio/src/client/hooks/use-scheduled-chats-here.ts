import { useModelList } from "@/client/hooks/use-model-list";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { type Chat } from "@/client/components/window/chats";
import { type ModelsHere } from "@/client/lib/model-status";
import { hasRunLeft } from "@/client/lib/schedule-times";
import { rpcClient } from "@/client/rpc/client";
import {
  type AIGatewayModelURI,
  routeModel,
} from "@instrument-org/ai-gateway/client";
import { type Schedule } from "@instrument-org/workspace/client";
import {
  type QueryClient,
  queryOptions,
  useQuery,
} from "@tanstack/react-query";

/** A chat this computer runs on a schedule, and the model its runs use. */
export interface ScheduledChat {
  chat: Chat;
  /** Whether its model was picked on this computer: one picked on another gives way to the default once nothing here runs it. */
  isChosenHere: boolean;
  modelURI: AIGatewayModelURI.Type;
  schedule: Schedule;
}

/** The listed chats with a run still to come, paused ones included. An archived one runs nothing. */
function scheduledIn(chats: readonly Chat[]) {
  const now = Date.now();
  return chats.flatMap((chat) => {
    const { archived, schedule } = chat;
    return !archived && hasRunLeft(schedule, now) ? [{ chat, schedule }] : [];
  });
}

function scheduledModelsOptions(chats: ReturnType<typeof scheduledIn>) {
  const ids = chats.map(({ chat }) => chat.id);
  return queryOptions({
    ...rpcClient.workspace.chats.scheduledModels.queryOptions({
      input: { ids },
    }),
    enabled: ids.length > 0,
    // A chat's model changes with no word to this query.
    staleTime: 0,
  });
}

function withModels(
  chats: ReturnType<typeof scheduledIn>,
  models: {
    id: string;
    isChosenHere: boolean;
    modelURI: AIGatewayModelURI.Type;
  }[],
): ScheduledChat[] {
  return chats.flatMap(({ chat, schedule }) => {
    const model = models.find(({ id }) => id === chat.id);
    return model
      ? [
          {
            chat,
            isChosenHere: model.isChosenHere,
            modelURI: model.modelURI,
            schedule,
          },
        ]
      : [];
  });
}

/**
 * The chats this computer runs on a schedule, each with its model, read again
 * whenever a reader mounts.
 */
export function useScheduledChatsHere(): ScheduledChat[] {
  const { data: chats = [] } = useQuery({
    ...chatListOptions(),
    select: scheduledIn,
  });
  const { data: models = [] } = useQuery(scheduledModelsOptions(chats));
  return withModels(chats, models);
}

/** The same, read as they stand now. None where they can't be read, whose models then stay as they are. */
export async function readScheduledChatsHere(
  queryClient: QueryClient,
): Promise<ScheduledChat[]> {
  const chats = scheduledIn(
    queryClient.getQueryData(chatListOptions().queryKey) ?? [],
  );
  if (chats.length === 0) {
    return [];
  }
  const models = await queryClient
    .fetchQuery(scheduledModelsOptions(chats))
    .catch(() => []);
  return withModels(chats, models);
}

/** What this computer reaches models through, as a chat's reply box reads it. */
export function useModelsHere(): ModelsHere {
  const { data: list } = useModelList();
  const { data: disabled = [] } = useQuery(
    rpcClient.workspace.providerConfig.live.disabled.experimental_liveOptions(),
  );
  const { data: signedOut = [] } = useQuery(
    rpcClient.notices.live.signedOut.experimental_liveOptions(),
  );
  return {
    ...list,
    unavailable: new Set([...disabled, ...signedOut.map(({ id }) => id)]),
  };
}

/** Whether a run on the model finds something here to run it. */
function isReached(
  { connections = [], models = [], routes = {}, unavailable }: ModelsHere,
  uri: AIGatewayModelURI.Type,
) {
  return (
    routeModel({ connections, models, routes, unavailable, uri }).kind !==
    "none"
  );
}

/**
 * The chats whose scheduled runs would stop with the connection gone: ones
 * running now, on a model only it reaches. One whose model was picked on
 * another computer goes on with the default, while anything else is listed.
 */
export function stoppedWithout(
  connectionId: string,
  chats: readonly ScheduledChat[],
  here: ModelsHere,
): ScheduledChat[] {
  const models = here.models?.filter(
    ({ params }) => params.providerConfigId !== connectionId,
  );
  const left: ModelsHere = {
    ...here,
    connections: here.connections?.filter(({ id }) => id !== connectionId),
    models,
  };
  return chats.filter(
    ({ isChosenHere, modelURI, schedule }) =>
      !schedule.paused &&
      isReached(here, modelURI) &&
      !isReached(left, modelURI) &&
      (isChosenHere || !models?.length),
  );
}
