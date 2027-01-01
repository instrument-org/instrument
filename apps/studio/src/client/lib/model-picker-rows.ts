import {
  type AIGatewayModel,
  outranksRelease,
  readModelRelease,
  readModelURI,
} from "@instrument-org/ai-gateway/client";
import {
  type AIProviderType,
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  GROK_ACCOUNT_PROVIDER_CONFIG,
  OUR_MODELS,
} from "@instrument-org/shared";
import { boundedFuzzy } from "@/shared/bounded-fuzzy";
import { isSignInAccountType, SIGN_IN_ACCOUNT_NAMES } from "@/shared/notices";

import { joinFuzzyFields } from "./join-fuzzy-fields";

/**
 * What the model picker lays out, as data: the connections its rail lists and
 * the rows each one's list shows. Pure, so what a list holds for a given
 * catalog is checked in node rather than by opening the panel.
 */

/** One connected provider: a key, a plan, or Instrument. Two keys of one kind are two connections. */
export interface Connection {
  id: string;
  isOurs: boolean;
  /** As Settings names it: "Anthropic", "ChatGPT account", or an account's email when there are several. */
  name: string;
  provider: AIProviderType;
}

export type PickerRow =
  | { model: AIGatewayModel.Type; type: "auto" }
  /**
   * A group's heading; under a search, the connection's, with the account
   * after it where one plan has several signed in.
   */
  | { account?: string; label: string; type: "header" }
  | {
      /** Under a search, where the name came from, for the highlight. */
      nameRanges?: null | number[];
      model: AIGatewayModel.Type;
      /** One plain line under the name: why it cannot be used, what replaced it, or its model family. */
      sub?: string;
      type: "model";
    }
  /** The foot of a list opened on its recommendations: the rest, one press away. */
  | { type: "show-all" }
  /** The foot of a list showing everything, when it can be folded back. */
  | { type: "show-fewer" };

/**
 * The plans signed in by account, by what one of them is called alone. Two
 * accounts of one plan are named by their emails, so the picker names the
 * plan beside them.
 */
const ACCOUNT_PLANS: Partial<Record<AIProviderType, string>> = {
  [CHATGPT_ACCOUNT_PROVIDER_CONFIG.type]:
    CHATGPT_ACCOUNT_PROVIDER_CONFIG.displayName,
  [CLAUDE_ACCOUNT_PROVIDER_CONFIG.type]:
    CLAUDE_ACCOUNT_PROVIDER_CONFIG.displayName,
  [GROK_ACCOUNT_PROVIDER_CONFIG.type]: GROK_ACCOUNT_PROVIDER_CONFIG.displayName,
};

/**
 * Which account of its plan a connection is, where the plan has several: only
 * then is a connection named by its account, and otherwise by the plan.
 */
export function accountNameOf({
  name,
  provider,
}: Pick<Connection, "name" | "provider">): string | undefined {
  return isSignInAccountType(provider) &&
    name !== ACCOUNT_PLANS[provider] &&
    name !== SIGN_IN_ACCOUNT_NAMES[provider]
    ? name
    : undefined;
}

/** What a connection alone is called: an account goes by its plan, never by its address. */
function railNameOf(entry: Pick<Connection, "name" | "provider">): string {
  return accountNameOf(entry) === undefined
    ? entry.name
    : (ACCOUNT_PLANS[entry.provider] ?? entry.name);
}

/** One entry of the picker's rail: a connection, or a plan's accounts together. */
export interface RailGroup<Entry> {
  /** The connection's id, or the plan's for its accounts together. */
  id: string;
  members: Entry[];
  /** The connection's name, or the plan's for its accounts, which the menu over the list names. */
  name: string;
  provider: AIProviderType;
}

/**
 * The rail's entries in order: each connection alone, except a plan's
 * accounts, which share the entry of the first of them.
 */
export function railGroups<
  Entry extends { id: string; name: string; provider: AIProviderType },
>(entries: Entry[]): RailGroup<Entry>[] {
  const groups: RailGroup<Entry>[] = [];
  for (const entry of entries) {
    const plan = ACCOUNT_PLANS[entry.provider];
    const same = plan
      ? groups.find((group) => group.provider === entry.provider)
      : undefined;
    if (same) {
      same.members.push(entry);
      same.name = plan ?? same.name;
    } else {
      groups.push({
        id: plan ? `plan:${entry.provider}` : entry.id,
        members: [entry],
        name: railNameOf(entry),
        provider: entry.provider,
      });
    }
  }
  return groups;
}

/**
 * The chosen model on another account of its plan, which choosing that account
 * picks. None where the account doesn't list the model or can't run it, or
 * where the chosen model isn't on one of the plan's accounts.
 */
export function chosenModelOn<
  Model extends Pick<AIGatewayModel.Type, "uri"> & { restricted?: unknown },
>({
  accountId,
  chosen,
  models,
}: {
  accountId: string;
  /** The chosen model's address. */
  chosen: string | undefined;
  models: readonly Model[];
}): Model | undefined {
  const from = chosen === undefined ? null : readModelURI(chosen);
  if (!from || from.providerConfigId === accountId) {
    return undefined;
  }
  return models.find((model) => {
    const read = readModelURI(model.uri);
    return (
      !model.restricted &&
      read?.providerConfigId === accountId &&
      read.provider === from.provider &&
      read.canonicalId === from.canonicalId
    );
  });
}

const isOurs = (model: AIGatewayModel.Type) =>
  model.params.provider === OUR_MODELS.providerType;

/** Whether something newer replaced the model, or its maker retired its line. */
const isOlder = (model: AIGatewayModel.Type) =>
  model.replacedBy !== undefined || model.tags.includes("legacy");

const isAuto = (model: AIGatewayModel.Type) =>
  model.providerId === OUR_MODELS.text.id;

/**
 * One of the brand models our gateway curates (`instrument/claude`), as
 * opposed to another maker's model it passes through under our connection.
 */
export const isOurOwnModel = (model: AIGatewayModel.Type) =>
  model.author === OUR_MODELS.author;

/** The connections in the order the list names them, Instrument first. */
export function connectionsOf(models: AIGatewayModel.Type[]): Connection[] {
  const byId = new Map<string, Connection>();
  for (const model of models) {
    const id = model.params.providerConfigId;
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        isOurs: isOurs(model),
        name: model.providerName.trim(),
        provider: model.params.provider,
      });
    }
  }
  return [...byId.values()].toSorted(
    (a, b) => Number(b.isOurs) - Number(a.isOurs),
  );
}

/** A connection's models other than Auto, sorted into the groups its list shows. */
function groupsOf(models: AIGatewayModel.Type[], connectionId: string) {
  const own = models.filter(
    (model) => model.params.providerConfigId === connectionId,
  );
  const rest = inListOrder(own.filter((model) => !isAuto(model)));
  const restricted = rest.filter((model) => model.restricted);
  const older = newestFirstByLine(
    rest.filter((model) => !model.restricted && isOlder(model)),
  );
  const latest = rest.filter(
    (model) => !restricted.includes(model) && !older.includes(model),
  );
  const recommended = latest.filter((model) =>
    model.tags.includes("recommended"),
  );
  return {
    auto: own.find(isAuto),
    latest,
    older,
    own,
    recommended,
    restricted,
    // Folding only helps where it hides something and leaves something, and
    // never on a lineup of our own models, which is short and shown whole in
    // the gateway's order with a recommendation marked on its row.
    folds:
      !rest.every(isOurOwnModel) &&
      recommended.length > 0 &&
      recommended.length < rest.length,
  };
}

/**
 * Whether a connection's list, opened folded, would leave `model` out: a
 * chosen model the recommendations skip opens the whole list instead.
 */
export function isFoldedAway(
  models: AIGatewayModel.Type[],
  model: AIGatewayModel.Type,
): boolean {
  const groups = groupsOf(models, model.params.providerConfigId);
  return groups.folds && !isAuto(model) && !groups.recommended.includes(model);
}

/**
 * One connection's list. Instrument leads with Auto. A list with
 * recommendations opens on them, under Recommended, with the rest behind Show
 * all; showing all only adds groups under them, so nothing already on screen
 * moves. Models that something newer replaced go under Older versions, each
 * saying what replaced it, and ones this user cannot run go last, saying why.
 * Every row carries its maker's mark, so the groups are by kind, not maker.
 */
export function rowsForConnection({
  connectionId,
  models,
  showAll,
}: {
  connectionId: string;
  models: AIGatewayModel.Type[];
  showAll: boolean;
}): PickerRow[] {
  const { auto, folds, latest, older, own, recommended, restricted } = groupsOf(
    models,
    connectionId,
  );
  const row = (model: AIGatewayModel.Type) => modelRow(model, own);
  const rows: PickerRow[] = auto ? [{ model: auto, type: "auto" }] : [];

  const section = (label: string, group: AIGatewayModel.Type[]) => {
    if (group.length > 0) {
      rows.push({ label, type: "header" }, ...group.map(row));
    }
  };

  if (folds) {
    section("Recommended", leadingDefaultMakers(recommended));
    if (!showAll) {
      rows.push({ type: "show-all" });
      return rows;
    }
    section(
      "Other models",
      byMaker(latest.filter((model) => !recommended.includes(model))),
    );
    section("Older versions", older);
    section("Requires a paid plan", restricted);
    rows.push({ type: "show-fewer" });
    return rows;
  }

  // A list with nothing older and nothing out of reach needs no heading over
  // its one group.
  if (older.length > 0 || restricted.length > 0) {
    section("Latest", leadingDefault(latest));
  } else {
    rows.push(...leadingDefault(latest).map(row));
  }
  section("Older versions", older);
  section("Requires a paid plan", restricted);
  return rows;
}

const fuzzy = boundedFuzzy({ intraMode: 1 });

/**
 * Every connection searched at once, matches grouped under the connection
 * that serves them, so one model reached three ways reads as three places to
 * get it. A search that finds nothing by name is tried again more loosely:
 * against the connection's name too ("openrouter sonnet"), and with a word
 * run into its version split from it ("opus5.5", "gpt6"). Loosening only
 * after nothing matched leaves every search that finds something today as
 * it was.
 */
export function rowsForSearch({
  models,
  query,
}: {
  models: AIGatewayModel.Type[];
  query: string;
}): PickerRow[] {
  const strict = searchConnections({ models, query, withConnection: false });
  if (strict.length > 0) {
    return strict;
  }
  return searchConnections({
    models,
    query: query.replaceAll(/(\p{L}{2,})(\d)/gu, "$1 $2"),
    withConnection: true,
  });
}

function searchConnections({
  models,
  query,
  withConnection,
}: {
  models: AIGatewayModel.Type[];
  query: string;
  withConnection: boolean;
}): PickerRow[] {
  const rows: PickerRow[] = [];
  const connections = connectionsOf(models);
  for (const connection of connections) {
    const own = inListOrder(
      models.filter((model) => model.params.providerConfigId === connection.id),
    );
    const joined = own.map((model) =>
      joinFuzzyFields(
        withConnection ? [connection.name, model.name] : [model.name],
      ),
    );
    const haystack = joined.map((fields) => fields.haystack);
    const indexes = fuzzy.filter(haystack, query);
    if (!indexes?.length) {
      continue;
    }
    const info = fuzzy.info(indexes, haystack, query);
    const matches = fuzzy.sort(info, haystack, query).flatMap((at) => {
      const index = info.idx[at] ?? -1;
      const model = own[index];
      return model ? [{ at, index, model }] : [];
    });
    const plan = ACCOUNT_PLANS[connection.provider];
    const accounts = connections.filter(
      (other) => other.provider === connection.provider,
    ).length;
    rows.push(
      plan && accounts > 1
        ? { account: connection.name, label: plan, type: "header" }
        : { label: railNameOf(connection), type: "header" },
    );
    // A search with a number in it names a version, which the match finds.
    const ordered = /\d/.test(query)
      ? matches
      : currentFirst(matches, ({ model }) => model);
    for (const { at, index, model } of ordered) {
      if (isAuto(model)) {
        rows.push({ model, type: "auto" });
        continue;
      }
      const nameRanges = joined[index]
        ?.splitRanges(info.ranges[at] ?? null)
        .at(withConnection ? 1 : 0);
      rows.push({
        ...modelRow(model, own),
        nameRanges: nameRanges ?? null,
      });
    }
  }
  return rows;
}

/**
 * A model's row, with why it cannot be used, what replaced it, or the model
 * family our gateway names behind it, in that order.
 */
function modelRow(
  model: AIGatewayModel.Type,
  sameConnection: AIGatewayModel.Type[],
): Extract<PickerRow, { type: "model" }> {
  const replacedBy =
    model.replacedBy &&
    sameConnection
      .find((entry) => entry.canonicalId === model.replacedBy)
      ?.name.trim();
  const sub =
    model.restricted?.message ??
    (replacedBy ? `Replaced by ${replacedBy}` : model.family);
  return { model, type: "model", ...(sub && { sub }) };
}

/**
 * The order a search by name alone lists its matches in: recommended models,
 * then other current ones, then those something newer replaced, newest first,
 * then those this user cannot run. Enter picks the first.
 */
function currentFirst<Match>(
  matches: Match[],
  modelOf: (match: Match) => AIGatewayModel.Type,
): Match[] {
  const rank = (model: AIGatewayModel.Type) => {
    if (model.restricted) {
      return 3;
    }
    if (isOlder(model)) {
      return 2;
    }
    return isAuto(model) || model.tags.includes("recommended") ? 0 : 1;
  };
  return matches.toSorted((a, b) => {
    const [first, second] = [modelOf(a), modelOf(b)];
    const byRank = rank(first) - rank(second);
    return byRank === 0 && rank(first) === 2
      ? compareByLine(first, second)
      : byRank;
  });
}

const leadsList = (model: AIGatewayModel.Type) =>
  model.tags.includes("default") && model.tags.includes("recommended");

/**
 * The provider's own pick first (Sonnet on a Claude key, rather than Fable
 * by its name), when it is also one we recommend; the rest keep their order.
 */
function leadingDefault(models: AIGatewayModel.Type[]) {
  return [
    ...models.filter(leadsList),
    ...models.filter((model) => !leadsList(model)),
  ];
}

/**
 * Grouped by maker, the makers of the provider's own picks first, and each
 * maker's models led by its pick.
 */
function leadingDefaultMakers(models: AIGatewayModel.Type[]) {
  const leading = new Set(
    models.filter(leadsList).map((model) => model.author),
  );
  const grouped = byMaker(leadingDefault(models));
  return [
    ...grouped.filter((model) => leading.has(model.author)),
    ...grouped.filter((model) => !leading.has(model.author)),
  ];
}

/** Grouped by who made them, so a maker's marks run together down the list. */
function byMaker(models: AIGatewayModel.Type[]) {
  return models.toSorted((a, b) => a.author.localeCompare(b.author));
}

/** Each line of models together, by name, with its newest release first. */
function newestFirstByLine(models: AIGatewayModel.Type[]) {
  return models.toSorted(compareByLine);
}

function compareByLine(a: AIGatewayModel.Type, b: AIGatewayModel.Type) {
  const [first, second] = [a, b].map((model) =>
    readModelRelease(model.canonicalId),
  );
  const byLine = (first?.series ?? a.canonicalId).localeCompare(
    second?.series ?? b.canonicalId,
    undefined,
    { numeric: true },
  );
  if (byLine !== 0 || !first || !second) {
    return byLine;
  }
  return (
    Number(outranksRelease(second, first)) -
    Number(outranksRelease(first, second))
  );
}

/** Connections whose catalog comes in an order worth keeping. */
const KEEP_CATALOG_ORDER = new Set<AIProviderType>([
  OUR_MODELS.providerType,
  CHATGPT_ACCOUNT_PROVIDER_CONFIG.type,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG.type,
]);

/**
 * One connection's models by name, numbers read as numbers, except where the
 * catalog's own order is kept.
 */
function inListOrder(models: AIGatewayModel.Type[]) {
  return models.toSorted((a, b) =>
    KEEP_CATALOG_ORDER.has(a.params.provider)
      ? 0
      : a.name
          .trim()
          .localeCompare(b.name.trim(), undefined, { numeric: true }),
  );
}
