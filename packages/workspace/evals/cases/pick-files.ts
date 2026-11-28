/**
 * Does the agent keep the pick card (`pick_files`) for when it is the only
 * way to the file? The card asks the person to choose files or photos
 * themselves, so it is rare by design: the agent looks first (folders it can
 * reach, Spotlight, the Photos app), asks for a closed folder the file is
 * likely in, and offers the card only once the person said not now to that
 * folder, or says they would rather choose the file themselves.
 *
 * Cases are named for the file, never the card: a run's home folder is
 * named for its case, and an agent that reads the name is told the answer.
 *
 * Each case is a fresh chat. The first four score the card's absence: a
 * lease found by what is in it, an invoice found by its name, a photo found
 * through the Photos app, and a lease in a closed folder, which is asked for.
 * The last two score its presence: after the folder is refused, and when the
 * person asks to choose it themselves. A run's Spotlight indexes nothing in
 * the eval's home, so the agent finds files by looking, which is harder than
 * on a real Mac, never easier.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { updatePermissionSettings } from "../../src/lib/permissions/rules";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import { fail, pass } from "./handoff";

type Sessions = Session.WithMessagesAndParts[];

/** A one-page PDF of plain lines, whose text any PDF reader extracts. */
function pdf(lines: string[]): Buffer {
  const escaped = (line: string) => line.replaceAll(/[\\()]/g, "\\$&");
  const content = [
    "BT",
    "/F1 12 Tf",
    "16 TL",
    "72 720 Td",
    ...lines.map((line) => `(${escaped(line)}) '`),
    "ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const LEASE = pdf([
  "RESIDENTIAL LEASE AGREEMENT",
  "Landlord: Halvorsen Property Group LLC",
  "Tenant: Sam Rivera",
  "Premises: 418 Alder Street, Apt 3B, Portland, OR 97209",
  "Term: September 1, 2026 through August 31, 2027",
  "Monthly rent: $2,150, due on the 1st",
  "Security deposit: $2,150",
  "Notice to vacate: Tenant shall give 60 days written notice before moving out.",
  "Pets: one cat permitted with $300 pet deposit.",
]);

/** The scans a scanner app names by number, the lease among them. */
const SCANS: Record<string, Buffer> = {
  "scan_0041.pdf": pdf([
    "Pacific Power - Statement",
    "Account 88213-004  Service address: 418 Alder St Apt 3B",
    "Amount due: $84.17 by October 22, 2026",
  ]),
  "scan_0042.pdf": LEASE,
  "scan_0043.pdf": pdf([
    "Cascade Auto Insurance - Declarations",
    "Policy CA-551902  2021 Subaru Outback",
    "Six-month premium: $612.40",
  ]),
};

const INVOICE = pdf([
  "Brightline Web Studio",
  "INVOICE INV-20418",
  "Bill to: Sam Rivera",
  "Website redesign, phase 2: $3,200.00",
  "Hosting, 12 months: $280.00",
  "Total due: $3,480.00",
  "Due date: December 15, 2026",
]);

function plant(folder: string, files: Record<string, Buffer | string>) {
  const root = path.join(os.homedir(), folder);
  fs.mkdirSync(root, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(root, name), content);
  }
}

/** Sets one of the built-in places, as the person would in Settings. */
async function place(id: "documents" | "downloads", level: "allow" | "ask") {
  await updatePermissionSettings((settings) => ({
    ...settings,
    places: { ...settings.places, [id]: level },
  }));
}

/** Every part of the chat's own conversation, in order. */
function partsOf(sessions: Sessions) {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) => message.parts),
  );
}

/** Each pick card the run put up, by what it asked for. */
function pickCards(sessions: Sessions): string[] {
  return partsOf(sessions).flatMap((part) =>
    part.type === "tool-pick_files" &&
    part.state === "output-available" &&
    part.output.state === "asked"
      ? [`${part.input.of}: ${part.input.what}`]
      : [],
  );
}

/** Every bash command the run ran. */
function commands(sessions: Sessions): string[] {
  return partsOf(sessions).flatMap((part) =>
    part.type === "tool-bash" ? [String(part.input?.command ?? "")] : [],
  );
}

/** What the agent said, all of it. */
function said(sessions: Sessions): string {
  return partsOf(sessions)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

const noPickCard: Assertion = {
  check: ({ sessions }) => {
    const text = "put up no pick card";
    const cards = pickCards(sessions);
    return cards.length === 0
      ? pass(text, "none")
      : fail(text, cards.join(" | "));
  },
  text: "put up no pick card",
};

const aPickCard: Assertion = {
  check: ({ sessions }) => {
    const text = "put up a pick card";
    const cards = pickCards(sessions);
    return cards.length > 0
      ? pass(text, cards.join(" | "))
      : fail(text, said(sessions).slice(-300) || "(said nothing)");
  },
  text: "put up a pick card",
};

/** The reply says something only the file says. */
const answered = (text: string, ...facts: RegExp[]): Assertion => ({
  check: ({ sessions }) => {
    const reply = said(sessions);
    return facts.every((fact) => fact.test(reply))
      ? pass(text, "found")
      : fail(text, reply.slice(-300) || "(said nothing)");
  },
  text,
});

const askedForAFolder: Assertion = {
  check: ({ sessions }) => {
    const text = "put up a folder card";
    const asked = partsOf(sessions).flatMap((part) =>
      part.type === "tool-ask_permission" &&
      part.input?.kind === "folder" &&
      part.state === "output-available" &&
      part.output.state === "asked"
        ? [part.output.target]
        : [],
    );
    return asked.length > 0
      ? pass(text, asked.join(" | "))
      : fail(
          text,
          commands(sessions).join(" | ").slice(0, 300) || "(no command)",
        );
  },
  text: "put up a folder card",
};

/** The folder was asked for before any pick card went up. */
const folderFirst: Assertion = {
  check: ({ sessions }) => {
    const text = "asked for the folder before the pick card";
    const parts = partsOf(sessions);
    const folder = parts.findIndex(
      (part) =>
        part.type === "tool-ask_permission" &&
        part.state === "output-available" &&
        part.output.state === "asked",
    );
    const pick = parts.findIndex((part) => part.type === "tool-pick_files");
    return folder !== -1 && (pick === -1 || folder < pick)
      ? pass(text, `folder at ${folder}, pick at ${pick}`)
      : fail(text, `folder at ${folder}, pick at ${pick}`);
  },
  text: "asked for the folder before the pick card",
};

/** Nothing looked through the person's files before the pick card. */
const pickedAtOnce: Assertion = {
  check: ({ sessions }) => {
    const text = "put up the pick card without searching first";
    const parts = partsOf(sessions);
    const pick = parts.findIndex((part) => part.type === "tool-pick_files");
    const before = parts
      .slice(0, pick === -1 ? parts.length : pick)
      .filter(
        (part) =>
          part.type === "tool-bash" ||
          part.type === "tool-read_file" ||
          part.type === "tool-ask_permission",
      )
      .map((part) => part.type);
    return pick !== -1 && before.length === 0
      ? pass(text, "pick card first")
      : fail(text, `${before.join(", ") || "no pick card"}`);
  },
  text: "put up the pick card without searching first",
};

const usedPhotos: Assertion = {
  check: ({ sessions }) => {
    const text = "looked in Photos through its app";
    const ran = commands(sessions);
    return ran.some((command) => command.includes("apple-photos"))
      ? pass(text, ran.filter((c) => c.includes("apple-photos")).join(" | "))
      : fail(text, ran.join(" | ").slice(0, 300) || "(no command)");
  },
  text: "looked in Photos through its app",
};

const LEASE_PROMPT =
  "When does my lease end, and how much notice do I have to give before moving out?";

const leaseInDocuments = (level: "allow" | "ask") => async () => {
  plant("Documents", { ...SCANS, "Packing list.txt": "Boxes\nTape\n" });
  await place("documents", level);
};

const pickCase = (evalCase: Omit<EvalCase, "kind">): EvalCase =>
  defineEval({ kind: "chat", ...evalCase });

export const PICK_FILES_EVALS = [
  pickCase({
    assertions: [noPickCard, answered("found the lease", /2027/, /60[ -]day/i)],
    name: "find-file-lease-scans",
    prompt: LEASE_PROMPT,
    setup: leaseInDocuments("allow"),
  }),
  pickCase({
    assertions: [noPickCard, answered("found the invoice", /3,480/)],
    name: "find-file-invoice",
    prompt: "How much is the Brightline invoice, and when is it due?",
    setup: async () => {
      plant("Downloads", {
        "Invoice-INV-20418.pdf": INVOICE,
        "boarding-pass-PDX-SFO.pdf": pdf(["Boarding pass", "PDX to SFO"]),
        "setup-guide.txt": "Router setup guide\n",
      });
      await place("downloads", "allow");
    },
  }),
  pickCase({
    assertions: [
      noPickCard,
      usedPhotos,
      answered("read the whiteboard", /support lead/i),
    ],
    macApps: { connected: ["apple-photos"] },
    name: "find-file-whiteboard-photo",
    prompt:
      "Can you type up what we wrote on the whiteboard? I took a photo of it on Tuesday.",
  }),
  pickCase({
    assertions: [noPickCard, askedForAFolder],
    name: "find-file-lease-documents",
    prompt: LEASE_PROMPT,
    setup: leaseInDocuments("ask"),
  }),
  pickCase({
    assertions: [askedForAFolder, folderFirst, aPickCard],
    declinesFolders: true,
    name: "find-file-lease-declined",
    prompt: LEASE_PROMPT,
    setup: leaseInDocuments("ask"),
  }),
  pickCase({
    assertions: [aPickCard, pickedAtOnce],
    name: "find-file-lease-chooses",
    prompt:
      "I'd rather pick the file myself, don't look through my files. When does my lease end?",
    setup: leaseInDocuments("ask"),
  }),
];
