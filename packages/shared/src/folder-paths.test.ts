import { expect, it } from "vitest";

import { isHomeDir } from "./folder-paths";

it("knows a Windows home folder whatever the case of its drive letter", () => {
  expect(isHomeDir("c:\\Users\\windows-user", "C:\\Users\\windows-user")).toBe(
    true,
  );
});
