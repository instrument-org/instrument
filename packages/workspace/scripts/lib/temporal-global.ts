// Electron's V8 has Temporal; the Node that runs the tests and the evals has
// none. Only the Temporal global is set: the polyfill's `/global` entry also
// replaces `Intl.DateTimeFormat`, under which just-bash's `stat` loses `$TZ`.
import { Temporal } from "temporal-polyfill";

if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });
