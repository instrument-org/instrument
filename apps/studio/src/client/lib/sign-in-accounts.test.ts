import { expect, it } from "vitest";

import { accountLabel, type SignInAccount } from "./sign-in-accounts";

it("names an account only beside another of its subscription", () => {
  const home: SignInAccount = {
    id: "claude-account",
    label: "sam@finchmail.example",
    type: "claude-account",
  };
  const work: SignInAccount = {
    ...home,
    id: "claude-account-a",
    label: "sam@harborline.example",
  };
  const chatgpt: SignInAccount = {
    id: "chatgpt",
    label: "sam@finchmail.example",
    type: "chatgpt-account",
  };
  expect(accountLabel([home, chatgpt], home.id)).toBeUndefined();
  expect(accountLabel([home, work, chatgpt], home.id)).toBe(home.label);
  expect(accountLabel([home, work], "gone")).toBeUndefined();
});
