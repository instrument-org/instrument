// Types for model-stub.mjs, for the TypeScript that starts one.

export type StubReply =
  | string
  | {
      hold?: string;
      input?: Record<string, unknown>;
      paceMs?: number;
      said?: string;
      text?: string;
      tool?: string;
      tools?: { input?: Record<string, unknown>; tool: string }[];
    };

export interface StubRequest {
  at: number;
  kind: "side" | "turn";
  prompt: string;
  reply: StubReply;
  script?: string;
  step?: number;
}

export interface ModelStub {
  baseURL: string;
  close: () => Promise<void>;
  modelId: string;
  reached: (name: string) => Promise<void>;
  release: (name: string) => void;
  requests: StubRequest[];
}

export function streamOf(reply: StubReply, id?: string, callIdOf?: (index: number) => string): string;

export function startModelStub(
  replies?: StubReply[],
  options?: {
    paceMs?: number;
    scripts?: Record<string, StubReply[]>;
    sideScripts?: Record<string, StubReply[]>;
  },
): Promise<ModelStub>;

export function registerStub(
  rpc: (route: string, input: unknown) => Promise<unknown>,
  stub: { baseURL: string; modelId: string },
  name: string,
): Promise<{ id: string; uri: string }>;
