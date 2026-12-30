import { type MediaKind } from "@/client/lib/media-kind";
import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import {
  type AIGatewayModelURI,
  readModelURI,
} from "@instrument-org/ai-gateway/client";

type ImageList = RPCOutput["workspace"]["imageModels"]["list"];
type VideoList = RPCOutput["workspace"]["videoModels"]["list"];

/** What picking an image or a video model reads of one. */
export type MediaModel = Pick<
  VideoList["models"][number],
  "id" | "maker" | "name" | "recommended" | "replacedBy" | "uri"
>;

/** A connection that makes images or videos, with the models it can be asked for. */
export interface MediaConnection {
  /** The model the app picks on it, when nobody has chosen one. */
  firstModelURI: AIGatewayModelURI.Type | undefined;
  models: MediaModel[];
}

/** Reads the connections that make images or videos, with every one's models. */
export async function readMediaModels(kind: MediaKind): Promise<{
  connections: ImageList["connections"];
  models: MediaModel[];
}> {
  return kind === "image"
    ? await rpcClient.workspace.imageModels.list.call()
    : await rpcClient.workspace.videoModels.list.call();
}

/** Makes this the model every chat makes images or videos with. */
export async function saveMediaModel(
  kind: MediaKind,
  modelURI: AIGatewayModelURI.Type,
): Promise<void> {
  await (kind === "image"
    ? rpcClient.workspace.imageModels.setModelURI.call({ modelURI })
    : rpcClient.workspace.videoModels.setModelURI.call({ modelURI }));
}

export function sayMediaModelNotSaved(kind: MediaKind, error: unknown) {
  toast.error(`Couldn’t change the ${kind} model`, { cause: error });
}

/**
 * The last connection added that `isIt`, with the models worth picking on it:
 * none that a newer one there replaced, and the app's own pick first.
 */
export async function readMediaConnection(
  kind: MediaKind,
  isIt: (connection: ImageList["connections"][number]) => boolean,
): Promise<MediaConnection | undefined> {
  const { connections, models } = await readMediaModels(kind);
  const connection = connections.findLast(isIt);
  if (!connection) {
    return undefined;
  }
  const { firstModelURI, id } = connection;
  const own = models.filter(
    (model) => readModelURI(model.uri)?.providerConfigId === id,
  );
  const listed = new Set(
    own.map((model) => readModelURI(model.uri)?.canonicalId),
  );
  const latest = own.filter(
    (model) => !model.replacedBy || !listed.has(model.replacedBy),
  );
  return {
    firstModelURI,
    models: [
      ...latest.filter((model) => model.uri === firstModelURI),
      ...latest.filter((model) => model.uri !== firstModelURI),
    ],
  };
}
