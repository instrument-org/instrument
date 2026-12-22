import {
  type AIGatewayProviderConfig,
  makesVideo,
  TEST_VIDEO_MAKER_OVERRIDE_KEY,
  type VideoMaker,
} from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import path from "node:path";

const CLIP = path.resolve(import.meta.dirname, "../fixtures/stand-in-clip.mp4");

/** Takes every request and hands back one kept clip at the first check. */
const maker: VideoMaker = {
  check: () =>
    Promise.resolve({ read: () => fs.readFile(CLIP), status: "completed" }),
  start: () => Promise.resolve({ requestId: "stand-in" }),
};

/**
 * The run's connections with none that can buy a video: each that makes them
 * hands back a kept clip, since a real one costs up to a dollar or more.
 */
export function withVideoStandIn<Config extends AIGatewayProviderConfig.Type>(
  configs: Config[],
): Config[] {
  return configs.map((config) =>
    makesVideo(config.type)
      ? { ...config, [TEST_VIDEO_MAKER_OVERRIDE_KEY]: maker }
      : config,
  );
}
