import { Result } from "typescript-result";
import { z } from "zod";

import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { TypedError } from "../errors";

/** Told of the models a provider listed that could not be read, once for a list. */
export type OnDropped = (error: TypedError.Parse) => void;

/** The models in a provider's answer, unread, from the field it lists them in. */
export function listedModels(
  data: unknown,
  field: "data" | "models",
  config: Pick<AIGatewayProviderConfig.Type, "type">,
): Result<unknown[], TypedError.Parse> {
  const parsed = z
    .looseObject({ [field]: z.array(z.unknown()) })
    .safeParse(data);
  return parsed.success
    ? Result.ok(parsed.data[field] ?? [])
    : Result.error(validationError(config, parsed.error));
}

/**
 * Reads the models a provider listed one at a time, so one that does not fit
 * `schema`, or that `toModel` throws on, costs only itself: it is left out,
 * and `onDropped` hears of it. A model `toModel` answers undefined for is one
 * the app does not offer, and no failure. A list with nothing in it that can
 * be read is an error, as a changed shape is.
 */
export function readModels<Listed, Model>({
  config,
  listed,
  onDropped,
  schema,
  toModel,
}: {
  config: Pick<AIGatewayProviderConfig.Type, "type">;
  listed: unknown[];
  onDropped: OnDropped | undefined;
  schema: z.ZodType<Listed>;
  toModel: (model: Listed) => Model | undefined;
}): Result<Model[], TypedError.Parse> {
  const models: Model[] = [];
  const dropped: { cause: unknown; entry: unknown }[] = [];
  for (const entry of listed) {
    const parsed = schema.safeParse(entry);
    if (!parsed.success) {
      dropped.push({ cause: parsed.error, entry });
      continue;
    }
    try {
      const model = toModel(parsed.data);
      if (model !== undefined) {
        models.push(model);
      }
    } catch (cause) {
      dropped.push({ cause, entry });
    }
  }
  const [first] = dropped;
  if (first === undefined) {
    return Result.ok(models);
  }
  if (dropped.length === listed.length) {
    return Result.error(validationError(config, first.cause));
  }
  onDropped?.(
    new TypedError.Parse(
      `Dropped ${dropped.length} of ${listed.length} models from ${config.type}, the first ${nameOf(first.entry)}: ${reasonOf(first.cause)}`,
      { cause: first.cause },
    ),
  );
  return Result.ok(models);
}

/** A list read one entry at a time, keeping the entries that fit `entry`. */
export function arrayOfFitting<Entry extends z.ZodType>(entry: Entry) {
  return z.array(z.unknown()).transform((listed) =>
    listed.flatMap((each) => {
      const parsed = entry.safeParse(each);
      return parsed.success ? [parsed.data] : [];
    }),
  );
}

function validationError(
  config: Pick<AIGatewayProviderConfig.Type, "type">,
  cause: unknown,
) {
  return new TypedError.Parse(`Failed to validate models from ${config.type}`, {
    cause,
  });
}

/** What a model that could not be read calls itself, where it says. */
function nameOf(entry: unknown) {
  const { id, name, slug } =
    z
      .object({ id: z.unknown(), name: z.unknown(), slug: z.unknown() })
      .partial()
      .safeParse(entry).data ?? {};
  return [id, slug, name].find((each) => typeof each === "string") ?? "unnamed";
}

function reasonOf(cause: unknown) {
  return cause instanceof z.ZodError
    ? z.prettifyError(cause)
    : cause instanceof Error
      ? cause.message
      : String(cause);
}
