import {
  type CosmeticFilter,
  FiltersEngine,
  parseFilters,
  Resources,
} from "@ghostery/adblocker";
import { parentPort, workerData } from "node:worker_threads";

/** What `buildEngine` hands the worker: the lists' text and the engine's resources. */
export interface EngineSources {
  /** The SHA-256 of `resources`, which the engine keeps to name what it holds. */
  checksum: string;
  /** Lists that may not run the scripts uBlock Origin trusts only its own with. */
  lists: string;
  resources: string;
  /** uBlock Origin's own lists. */
  trustedLists: string;
}

/**
 * A rule whose last option is a regular expression ending in `$`, as
 * `/^https:\/\/a\.com\//$script,to=com|de,ipaddress=/^64\.120$/`. The engine
 * looks for the options after the last `$`, finds only the closing `/`, and
 * takes the whole line for the pattern, where `|de|` matches any address with
 * "de" in it (ghostery/adblocker#5878). A `/` inside a pattern is written
 * `\/`, so a bare one after `=` or `:` starts an option's value.
 */
const MISREAD_RULE = /(?<!\\)\$.*[:=]\/.*(?<!\\)\$\/[a-z]*$/;

/** `lists` without the rules the engine would misread, which it has no support for either way. */
function readableRules(lists: string) {
  return lists
    .split("\n")
    .filter((line) => !MISREAD_RULE.test(line.trimEnd()))
    .join("\n");
}

/**
 * Whether a rule leaves alone the scripts uBlock Origin lets only its own
 * lists run, such as the ones that write HTML into a page or set its cookies.
 * The engine reads which those are and runs them for any list. Asked of a rule
 * as the engine parsed it, under the name it would run, since a rule can be
 * split over lines and a script has other names.
 */
function runsNoTrustedScript(rule: CosmeticFilter, resources: Resources) {
  const name = rule.isScriptInject() ? rule.parseScript()?.name : undefined;
  if (name === undefined) {
    return true;
  }
  const script = resources.getScriptletCanonicalName(name);
  return !resources.scriptlets.some(
    (each) => each.name === script && each.requiresTrust,
  );
}

// The worker `buildEngine` starts, which parses the lists into an engine and
// answers it serialized, for main to read back in a few milliseconds.
// Parsing takes seconds of CPU on a slow computer, which on main would hold
// up every window's loading and every call it answers. Imports nothing of
// the app's, so a test starts it as it is. Outside a worker (a test of the
// module that starts it, where `?nodeWorker` imports it plainly) it does
// nothing.
if (parentPort) {
  const { checksum, lists, resources, trustedLists } =
    workerData as EngineSources;
  const scripts = Resources.parse(resources, { checksum });
  const others = parseFilters(readableRules(lists));
  const trusted = parseFilters(readableRules(trustedLists));
  const engine = new FiltersEngine({
    cosmeticFilters: [
      ...others.cosmeticFilters.filter((rule) =>
        runsNoTrustedScript(rule, scripts),
      ),
      ...trusted.cosmeticFilters,
    ],
    networkFilters: [...others.networkFilters, ...trusted.networkFilters],
    preprocessors: [...others.preprocessors, ...trusted.preprocessors],
  });
  engine.updateResources(resources, checksum);
  parentPort.postMessage(engine.serialize());
}
