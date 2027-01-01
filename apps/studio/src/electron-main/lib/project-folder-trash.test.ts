import path from "node:path";
import { expect, it } from "vitest";

import {
  judgeProjectFolder,
  type ProjectFolderFacts,
} from "./project-folder-trash";

/** A folder the projects are in, as this system spells its path. */
const work = (...names: string[]) => path.resolve("/work", ...names);

/** Folders on disk, the ones the app keeps in place, and the projects, as a test names them. */
function facts(
  projects: ProjectFolderFacts["projects"],
  {
    kept = [],
    onDisk = [work("garden"), work("garden", "beds"), work("travel")],
  }: { kept?: string[]; onDisk?: string[] } = {},
): ProjectFolderFacts {
  return {
    isFolder: (at) => Promise.resolve(onDisk.includes(at)),
    keptInPlace: (at) =>
      Promise.resolve(kept.includes(at) ? "Kept in place" : undefined),
    key: (at) => at.toLowerCase(),
    projects,
  };
}

it.each([
  {
    expected: { folder: work("garden") },
    name: "its own folder, another project's elsewhere",
    projects: [
      { folder: work("garden"), id: "garden" },
      { folder: work("travel"), id: "travel" },
    ],
  },
  {
    expected: { folder: work("garden") },
    name: "a folder a retired project had too, and the project itself retired",
    projects: [
      { folder: work("garden"), id: "garden", retired: true },
      { folder: work("Garden"), id: "old", retired: true },
    ],
  },
  {
    expected: { refused: "That project isn’t there anymore." },
    name: "no such project",
    projects: [{ folder: work("travel"), id: "travel" }],
  },
  {
    expected: { refused: "The project’s folder isn’t on this computer." },
    name: "no folder on this computer",
    projects: [{ id: "garden" }],
  },
  {
    expected: { refused: "The project’s folder isn’t on this computer." },
    name: "a folder gone from disk",
    projects: [{ folder: work("gone"), id: "garden" }],
  },
  {
    expected: { refused: "Another project uses this folder." },
    name: "the same folder as another project's, spelled otherwise",
    projects: [
      { folder: work("garden"), id: "garden" },
      { folder: work("Garden"), id: "plants" },
    ],
  },
  {
    expected: { refused: "Another project uses this folder." },
    name: "another project's other folder inside it",
    projects: [
      { folder: work("garden"), id: "garden" },
      {
        folder: work("travel"),
        folders: [{ path: work("garden", "beds") }],
        id: "travel",
      },
    ],
  },
  {
    expected: { refused: "Kept in place" },
    name: "a folder the app keeps in place",
    kept: [work("garden")],
    projects: [{ folder: work("garden"), id: "garden" }],
  },
])("judges $name", async ({ expected, kept, projects }) => {
  expect(
    await judgeProjectFolder("garden", facts(projects, kept ? { kept } : {})),
  ).toEqual(expected);
});

it("passes over a sibling whose name only starts the same", async () => {
  expect(
    await judgeProjectFolder(
      "garden",
      facts(
        [
          { folder: work("garden"), id: "garden" },
          { folder: work("garden-2"), id: "other" },
        ],
        { onDisk: [work("garden"), work("garden-2")] },
      ),
    ),
  ).toEqual({ folder: work("garden") });
});
