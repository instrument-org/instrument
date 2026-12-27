// The ids, paths and small records other parts of the workspace are described
// with.
export {
  type ApproximateLocation,
  ApproximateLocationSchema,
} from "../schemas/approximate-location";
export { type ChatId, ChatIdSchema } from "../schemas/chat-id";
export { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
export { type Refused } from "../schemas/refused";
export { type SessionMessageDataPart } from "../schemas/session/message-data-part";
export { StoreId } from "../schemas/store-id";
export { type PlatformSearchRequest } from "../schemas/web-search";
export {
  type BrowserTargetId,
  BrowserTargetIdSchema,
  browserTargetOf,
  browserTargetOrNull,
  parseBrowserTargetId,
  type VisitId,
  VisitIdSchema,
} from "../types";
