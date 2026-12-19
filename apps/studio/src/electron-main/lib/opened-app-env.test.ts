import path from "node:path";
import { expect, it } from "vitest";

import { openedAppEnv } from "./opened-app-env";

it("leaves the runtime bin folder off the PATH an opened app inherits", () => {
  const bin = path.join(path.sep, "data", "runtime", "bin");
  const rest = [path.join(path.sep, "usr", "bin"), path.join(path.sep, "bin")];
  const env = openedAppEnv(
    { HOME: "home", PATH: [bin, ...rest].join(path.delimiter) },
    bin,
  );
  expect(env).toEqual({ HOME: "home", PATH: rest.join(path.delimiter) });
});
