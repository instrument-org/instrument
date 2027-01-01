import { workspaceDevice } from "@/tests/workspace-device";
import { describe, expect, it } from "vitest";

import {
  type ListedModel,
  connectionOnComputer,
  modelOnComputer,
  modelToMoveOn,
  newModelOn,
  offeredComputers,
  pickedComputer,
  pickerModelsOf,
} from "./computer-picker";
import { type WorkspaceDevice } from "./settings/computers-section";

const HERE = workspaceDevice({
  device: "dev_MACB00K1",
  form: "laptop",
  name: "MacBook",
  platform: "darwin",
  thisDevice: true,
});

/** Another computer, awake, saying whether it takes turns. */
const other = (device: string, takesTurns: boolean) =>
  workspaceDevice({
    device,
    form: "desktop",
    name: device,
    platform: "darwin",
    state: { since: 0, state: "awake", takesTasks: takesTurns, takesTurns },
    thisDevice: false,
  });

describe("the computers a message can run on", () => {
  it.each([
    ["this computer alone", [HERE], []],
    [
      "another computer that takes no turns",
      [HERE, other("dev_ST0D10XX", false)],
      [],
    ],
    [
      "another computer that takes turns, this one first",
      [other("dev_ST0D10XX", true), HERE, other("dev_W1ND0WSX", false)],
      ["dev_MACB00K1", "dev_ST0D10XX"],
    ],
  ])("with %s", (_case, devices, offered) => {
    expect(offeredComputers(devices).map(({ device }) => device)).toEqual(
      offered,
    );
  });
});

describe("the model a message runs on at another computer", () => {
  const sonnet: ListedModel = {
    default: true,
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    provider: "anthropic",
  };
  const gpt: ListedModel = {
    id: "gpt-6.3",
    name: "GPT 6.3",
    provider: "openai",
  };
  const models = [gpt, sonnet];

  it.each([
    ["the one picked from its list", { picked: gpt, own: sonnet }, gpt],
    ["this composer's own where it lists that", { own: gpt }, gpt],
    [
      "its default where it lists neither",
      {
        own: { id: "grok-5", provider: "xai" },
        picked: { id: "gone", provider: "openai" },
      },
      sonnet,
    ],
    [
      "its first where it marks no default",
      { models: [gpt, { ...sonnet, default: undefined }] },
      gpt,
    ],
    [
      "none where it lists none this build reads",
      { models: undefined, own: gpt },
      undefined,
    ],
  ])("is %s", (_case, given, expected) => {
    expect(
      modelOnComputer({ models, own: undefined, picked: undefined, ...given }),
    ).toEqual(expected);
  });
});

describe("the model a message moved to a computer changes to", () => {
  const SONNET_HERE =
    "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here";
  const listing = (...models: ListedModel[]): WorkspaceDevice => ({
    ...other("dev_ST0D1001", true),
    models,
  });
  const sonnet: ListedModel = {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    provider: "anthropic",
  };
  const gpt: ListedModel = {
    default: true,
    id: "gpt-6.3",
    name: "GPT 6.3",
    provider: "openai",
  };

  it.each([
    [
      "is that computer's default where it lacks it",
      {},
      listing(gpt),
      gpt.name,
    ],
    ["is none where it has it", {}, listing(gpt, sonnet), undefined],
    [
      "is none where its default is the same model through another provider",
      {},
      listing({ ...sonnet, default: true, provider: "claude-account" }),
      undefined,
    ],
    [
      "is none where it lists nothing",
      {},
      other("dev_ST0D1001", true),
      undefined,
    ],
    [
      "is the chat's own here, after another was picked for the other computer",
      { asked: gpt },
      HERE,
      "Sonnet as named here",
    ],
  ])("%s", (_case, given, computer, expected) => {
    expect(
      newModelOn({
        asked: undefined,
        computer,
        ownName: "Sonnet as named here",
        ownURI: SONNET_HERE,
        ...given,
      }),
    ).toBe(expected);
  });
});

it("names the chat's own model as people know it when the message moves here", () => {
  expect(
    modelToMoveOn({
      asked: undefined,
      computer: HERE,
      ownName: "Claude Sonnet 5.5",
      ownURI:
        "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
    }),
  ).toMatchObject({ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" });
});

describe("another computer's models as the model picker takes them", () => {
  it("lists each under one connection per kind there, named as this computer names the kind, leaving out a kind it does not know", () => {
    const models = pickerModelsOf({
      device: "dev_ST0D10XX",
      models: [
        {
          author: "anthropic",
          contextLength: 1_000_000,
          default: true,
          id: "claude-sonnet-5-5",
          name: "Claude Sonnet 5.5",
          provider: "anthropic",
          tags: ["recommended"],
        },
        { id: "gpt-6.3", name: "GPT 6.3", provider: "openai" },
        { id: "hologram-1", name: "Hologram", provider: "holograms" },
      ],
      providerNames: new Map([["anthropic", "Anthropic"]]),
    });
    expect(
      models.map(({ contextLength, providerName, tags, uri }) => ({
        contextLength,
        providerName,
        tags,
        uri,
      })),
    ).toEqual([
      {
        contextLength: 1_000_000,
        providerName: "Anthropic",
        tags: ["recommended"],
        uri: "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=dev_ST0D10XX%3Aanthropic",
      },
      {
        contextLength: undefined,
        providerName: "openai",
        tags: [],
        uri: "openai/gpt-6.3?provider=openai&providerConfigId=dev_ST0D10XX%3Aopenai",
      },
    ]);
  });
});

describe("another computer's accounts", () => {
  const opus: ListedModel = {
    connections: ["claude-account", "claude-account-2"],
    id: "claude-opus-5.5",
    name: "Claude Opus 5.5",
    provider: "claude-account",
  };
  const home = {
    account: "sams",
    id: "claude-account",
    name: "sam@example.com",
    provider: "claude-account",
  };
  const work = {
    default: true,
    id: "claude-account-2",
    name: "sam@work.example",
    provider: "claude-account",
  };

  it("lists a model under each account there that lists it, named as that computer names it", () => {
    expect(
      pickerModelsOf({
        connections: [home, work],
        device: "dev_ST0D10XX",
        models: [opus],
        providerNames: new Map(),
      }).map(({ params, providerName }) => [
        params.providerConfigId,
        providerName,
      ]),
    ).toEqual([
      ["dev_ST0D10XX:claude-account", "sam@example.com"],
      ["dev_ST0D10XX:claude-account-2", "sam@work.example"],
    ]);
  });

  it.each([
    ["the one picked", { own: { id: work.id }, picked: home.id }, home.id],
    [
      "the account the chat is on before a pick, whatever its id there",
      { own: { account: "sams", id: work.id } },
      home.id,
    ],
    [
      "its connection of the same id where it lacks the account",
      { own: { account: "someone-elses", id: work.id } },
      work.id,
    ],
    [
      "the first where it has neither",
      { own: { account: "someone-elses", id: "claude-account-9" } },
      home.id,
    ],
    [
      "the one new chats start on where the chat's is signed out there",
      {
        connections: [
          { ...home, account: undefined },
          work,
          { ...home, id: "claude-account-3", signedOut: true },
        ],
        own: { account: "sams", id: "claude-account-3" },
      },
      work.id,
    ],
    [
      "the one new chats start on where it can't run the chat's model",
      {
        own: { account: "someone-elses", id: "claude-account-9" },
        runsOwn: false,
      },
      work.id,
    ],
    ["the one new chats start on for a new chat", {}, work.id],
    [
      "none where that computer names none",
      { connections: undefined },
      undefined,
    ],
  ])("shows the model under %s", (_case, given, expected) => {
    expect(
      connectionOnComputer({
        connections: [home, work],
        model: opus,
        own: undefined,
        picked: undefined,
        runsOwn: true,
        ...given,
      }),
    ).toBe(expected);
  });
});

describe("the computer a message runs on", () => {
  const there = other("dev_ST0D10XX", true);

  it("stays on the computer the chat's turn runs on, whatever was picked", () => {
    expect(
      pickedComputer({
        computers: [HERE, there],
        picked: HERE.device,
        runsOn: there.device,
      }),
    ).toBe(there);
  });

  it.each([
    ["the computer kept for the chat", there.device, there],
    ["this one when this one was kept", null, HERE],
    ["this one before a pick", undefined, HERE],
    [
      "this one when the kept computer no longer takes messages",
      "dev_G0NE0000",
      HERE,
    ],
  ])("opens on %s", (_case, kept, expected) => {
    expect(
      pickedComputer({
        computers: [HERE, there],
        kept,
        picked: undefined,
        runsOn: undefined,
      }),
    ).toBe(expected);
  });
});
