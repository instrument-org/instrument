import { OUR_MODELS } from "@instrument-org/shared";

import { type AIGatewayImageModel } from "../schemas/image-model";
import { fetchOpenRouterImageModels } from "./fetch-models/openrouter-images";
import { KNOWN_IMAGE_MODELS } from "./image-capabilities";
import { type MediaKind, mediaModels } from "./media-models";
import {
  type ImageGenerationProviderType,
  makesImages,
} from "./providers/metadata";

/**
 * The order the app picks an image model in before the person has chosen
 * one: the person's own connections that make images, ordered by quality as
 * of 2026-01-30, then Instrument's.
 */
export const FIRST_IMAGE_MODEL_ORDER: ImageGenerationProviderType[] = [
  "openrouter",
  "google",
  "openai",
  "x-ai",
  "grok-account",
  "vercel",
  "fireworks",
  "deepinfra",
  OUR_MODELS.providerType,
];

const IMAGES = mediaModels({
  catalogs: { openrouter: fetchOpenRouterImageModels },
  firstOrder: FIRST_IMAGE_MODEL_ORDER,
  known: KNOWN_IMAGE_MODELS,
  makes: makesImages,
  noParams: {},
  noun: "image",
} satisfies MediaKind<ImageGenerationProviderType, AIGatewayImageModel.Type>);

export const findImageModel = IMAGES.find;
export const firstImageModelURI = IMAGES.firstURI;
export const imageModelWords = IMAGES.words;
export const listImageModels = IMAGES.list;
