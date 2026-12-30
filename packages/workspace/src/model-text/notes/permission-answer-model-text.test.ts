import { describe, expect, it } from "vitest";

import { permissionAnswerModelNote } from "./permission-answer-model-text";

describe("permissionAnswerModelNote", () => {
  it.each([
    [
      { answer: "allowed", kind: "folder", target: "/Users/mac-user/Desktop" },
      "The person allowed the folder /Users/mac-user/Desktop in this chat.",
    ],
    [
      { answer: "allowed", kind: "app", target: "Reminders", through: "macos" },
      "macOS now lets Instrument into Reminders.",
    ],
    [
      {
        answer: "allowed",
        kind: "folder",
        target: "C:/Users/windows-user/Documents",
        through: "windows-protection",
      },
      "The person let Instrument through Windows ransomware protection for the folder C:/Users/windows-user/Documents.",
    ],
    [
      {
        answer: "allowed",
        file: true,
        kind: "folder",
        target: "/Users/mac-user/notes.txt",
      },
      "The person allowed the file /Users/mac-user/notes.txt in this chat.",
    ],
    [
      {
        answer: "allowed",
        file: true,
        home: true,
        kind: "folder",
        target: "/Users/mac-user/notes.txt",
      },
      "The person allowed their whole home folder in this chat, /Users/mac-user/notes.txt included. The folders in it that ask first still ask.",
    ],
  ] as const)("tells who let the app in: %o", (data, said) => {
    expect(permissionAnswerModelNote(data)).toContain(said);
  });

  // A "Not now" must read as a decision to work around, never as leave to
  // try another way in, whatever the card was for.
  it.each([
    [
      { answer: "declined", kind: "folder", target: "/Users/mac-user/Pantry" },
      "The person said not now to the folder /Users/mac-user/Pantry. If you needed only a file or a few in it, call pick_files now so they can choose those themselves, rather than asking in words. Otherwise carry on without it",
    ],
    [
      {
        answer: "declined",
        file: true,
        kind: "folder",
        target: "/Users/mac-user/notes.txt",
      },
      "The person said not now to the file /Users/mac-user/notes.txt. Carry on without it",
    ],
    [
      { answer: "declined", kind: "app", target: "Mail", through: "macos" },
      "The person said not now to Mail. Carry on without it",
    ],
    [
      { answer: "always", kind: "app", target: "Mail" },
      "The person allowed Mail for every chat.",
    ],
  ] as const)("tells what the person said: %o", (data, said) => {
    expect(permissionAnswerModelNote(data)).toContain(said);
  });
});

describe("permissionAnswerModelNote for a waited-on page", () => {
  const page = { title: "Sign In", url: "https://login.example.com/" };
  it.each([
    [
      { answer: "allowed", kind: "page", page, target: "tab_1" },
      `The user pressed Done on tab tab_1. It is now at https://login.example.com/ ("Sign In"). Look at the page before going on, since Done says only that they finished.`,
    ],
    [
      {
        answer: "allowed",
        checkPassed: true,
        kind: "page",
        page: { title: "Cart", url: "https://shop.example.com/cart" },
        target: "tab_1",
      },
      `The human check in tab tab_1 is gone, so the card closed by itself. It is now at https://shop.example.com/cart ("Cart"). Look at the page before going on.`,
    ],
    [
      {
        answer: "allowed",
        kind: "page",
        page: { title: "Your orders", url: "https://shop.example.com/orders" },
        pageFinished: true,
        target: "tab_1",
      },
      `The page in tab tab_1 looks like the user has finished what you waited on them for, so the card closed by itself; they pressed nothing. It is now at https://shop.example.com/orders ("Your orders"). Look at the page before going on, and wait on them there again if something is still theirs to do.`,
    ],
    // A sign-in that finished in a tab of its own closes the one the card
    // was on, so its address is only where it stood when asked.
    [
      { answer: "allowed", closed: true, kind: "page", page, target: "tab_1" },
      `The user pressed Done on tab tab_1. That tab is closed; it was at https://login.example.com/ ("Sign In") when you asked. Look at the chat's open tabs before going on, since Done says only that they finished.`,
    ],
  ] as const)("says where the page is: %o", (data, said) => {
    expect(permissionAnswerModelNote(data)).toContain(said);
  });
});

describe("permissionAnswerModelNote for a command run as administrator", () => {
  const command = "systemsetup -settimezone America/New_York";
  it.each([
    [
      {
        answer: "allowed",
        kind: "admin",
        run: { exitCode: 0, is: "ran", output: "set time zone" },
        target: command,
      },
      "Ran as administrator. Exit code 0.\nset time zone",
    ],
    [
      {
        answer: "allowed",
        kind: "admin",
        run: { exitCode: 3, is: "ran", output: "" },
        target: command,
      },
      "Ran as administrator. Exit code 3.",
    ],
    [
      { answer: "declined", kind: "admin", target: command },
      "The user didn't allow this command, and nothing ran. Don't run it another way. They can make the change themselves on its page of the system's settings, which a Markdown link opens, as your system information shows.",
    ],
    [
      {
        answer: "declined",
        kind: "admin",
        run: { is: "canceled" },
        target: command,
      },
      "The user didn't allow this command, and nothing ran.",
    ],
    [
      {
        answer: "allowed",
        kind: "admin",
        run: { is: "failed", message: "Not an administrator" },
        target: command,
      },
      "couldn't run it as an administrator: Not an administrator",
    ],
    [
      {
        answer: "allowed",
        kind: "admin",
        run: { is: "unknown" },
        target: command,
      },
      "whether it ran is unknown",
    ],
    [
      { answer: "without-admin", kind: "admin", target: command },
      "The user chose not to run this as an administrator, and nothing ran. Find a way to do it without one. If there is none, they can change it themselves on its page of the system's settings, which a Markdown link opens.",
    ],
    [
      { answer: "ran-by-hand", kind: "admin", target: command },
      "The user says they ran this command themselves, outside Instrument. Check that it took effect without running it again, then go on.",
    ],
  ] as const)("tells how it went: %o", (data, said) => {
    expect(permissionAnswerModelNote(data)).toContain(said);
  });
});
