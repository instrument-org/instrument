import { FiltersEngine } from "@ghostery/adblocker";
import { parentPort, workerData } from "node:worker_threads";

/** What `buildEngine` hands the worker: the lists' text and the engine's resources. */
export interface EngineSources {
  lists: string;
  resources: string;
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

// The worker `buildEngine` starts, which parses the lists into an engine and
// answers it serialized, for main to read back in a few milliseconds.
// Parsing takes seconds of CPU on a slow computer, which on main would hold
// up every window's loading and every call it answers. Imports nothing of
// the app's, so a test starts it as it is. Outside a worker (a test of the
// module that starts it, where `?nodeWorker` imports it plainly) it does
// nothing.
if (parentPort) {
  const { lists, resources } = workerData as EngineSources;
  const engine = FiltersEngine.parse(readableRules(lists));
  engine.updateResources(resources, `${resources.length}`);
  parentPort.postMessage(engine.serialize());
}
