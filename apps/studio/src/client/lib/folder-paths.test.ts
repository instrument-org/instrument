import {
  displayHostPath,
  expandHomePath,
  folderNameFromPath,
  parentSegmentFromPath,
  shortenHomePath,
  typedHostPath,
} from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

describe("folderNameFromPath", () => {
  it.each([
    { expected: "test", label: "a posix path", path: "/Users/sam/Docs/test" },
    {
      expected: "test",
      label: "a Windows path",
      path: String.raw`C:\Users\sam\test`,
    },
    // The two implementations this replaced disagreed here: one answered with
    // the whole path, having found an empty last segment.
    {
      expected: "test",
      label: "a path with a trailing separator",
      path: "/Users/sam/Docs/test/",
    },
    { expected: "/", label: "the filesystem root", path: "/" },
    // A backslash is a character a name can hold on a Mac or Linux.
    {
      expected: String.raw`a\b`,
      label: "a posix name holding a backslash",
      path: String.raw`/Users/sam/a\b`,
    },
    {
      expected: "Reports",
      label: "a network share",
      path: String.raw`\\server\share\Reports`,
    },
    {
      expected: "Ledger",
      label: "an app's folder in iCloud by its app",
      path: "/Users/mac-user/Library/Mobile Documents/iCloud~com~example~Ledger",
    },
    {
      expected: "iCloud Drive",
      label: "iCloud Drive itself",
      path: "/Users/mac-user/Library/Mobile Documents/com~apple~CloudDocs",
    },
    {
      expected: "Documents",
      label: "iCloud Drive's own Documents",
      path: "/Users/mac-user/Library/Mobile Documents/com~apple~CloudDocs/Documents",
    },
    {
      expected: "Pages",
      label: "an Apple app's folder in iCloud",
      path: "/Users/mac-user/Library/Mobile Documents/com~apple~Pages",
    },
    {
      expected: "Ledger",
      label: "the Documents folder an app keeps in iCloud by the app",
      path: "/Users/mac-user/Library/Mobile Documents/iCloud~com~example~Ledger/Documents",
    },
    {
      expected: "Google Drive",
      label: "a Google Drive folder without its account",
      path: "/Users/mac-user/Library/CloudStorage/GoogleDrive-casey@example.com",
    },
    {
      expected: "OneDrive",
      label: "a cloud folder written from `~`",
      path: "~/Library/CloudStorage/OneDrive-Personal",
    },
    {
      expected: "iCloud~com~example~Ledger",
      label: "a folder named like one elsewhere as it is",
      path: "/Users/mac-user/Downloads/iCloud~com~example~Ledger",
    },
  ])("names $label", ({ expected, path }) => {
    expect(folderNameFromPath(path)).toBe(expected);
  });
});

describe("parentSegmentFromPath", () => {
  it.each([
    { expected: "Docs", path: "/Users/sam/Docs/test" },
    { expected: "sam", path: String.raw`C:\Users\sam\test` },
    { expected: undefined, path: "/Users" },
    { expected: "sam", path: String.raw`/Users/sam/a\b` },
    { expected: String.raw`a\b`, path: String.raw`/Users/sam/a\b/c` },
  ])("puts $path in $expected", ({ expected, path }) => {
    expect(parentSegmentFromPath(path)).toBe(expected);
  });
});

describe("shortenHomePath", () => {
  it.each([
    {
      expected: "~/Documents/Photos",
      filePath: "/Users/sam/Documents/Photos",
      home: "/Users/sam",
      label: "a path inside home",
    },
    {
      expected: "~",
      filePath: "/Users/sam",
      home: "/Users/sam",
      label: "home itself",
    },
    {
      expected: "~/Documents",
      filePath: "/Users/sam/Documents",
      home: "/Users/sam/",
      label: "a home directory with a trailing separator",
    },
    {
      // Windows separators survive: a list showing this next to a path on
      // another drive would otherwise mix `\` and `/` between its rows.
      expected: String.raw`~\Desktop\notes`,
      filePath: String.raw`C:\Users\sam\Desktop\notes`,
      home: String.raw`C:\Users\sam`,
      label: "a Windows path",
    },
    {
      expected: String.raw`D:\Archive\2026`,
      filePath: String.raw`D:\Archive\2026`,
      home: String.raw`C:\Users\sam`,
      label: "a Windows path on another drive",
    },
    {
      expected: "/Volumes/Media/clips",
      filePath: "/Volumes/Media/clips",
      home: "/Users/sam",
      label: "a path outside home",
    },
    {
      // A sibling whose name starts with the home directory's name is not a
      // child of it, so it must not be rewritten.
      expected: "/Users/samantha/Documents",
      filePath: "/Users/samantha/Documents",
      home: "/Users/sam",
      label: "a sibling sharing a name prefix",
    },
    {
      expected: "/Users/sam/Documents",
      filePath: "/Users/sam/Documents",
      home: undefined,
      label: "an unknown home directory",
    },
    {
      // On a Mac or Linux this is a folder called `sam\Documents` beside home.
      expected: String.raw`/Users/sam\Documents`,
      filePath: String.raw`/Users/sam\Documents`,
      home: "/Users/sam",
      label: "a sibling whose name holds a backslash",
    },
  ])("shortens $label", ({ expected, filePath, home }) => {
    expect(shortenHomePath(filePath, home)).toBe(expected);
  });
});

describe("displayHostPath", () => {
  it.each([
    {
      expected: "sam/Documents/Photos",
      home: "/Users/sam",
      label: "a path inside home",
      path: "/Users/sam/Documents/Photos",
    },
    {
      expected: "sam",
      home: "/Users/sam",
      label: "home itself",
      path: "/Users/sam",
    },
    {
      expected: "sam/Documents",
      home: "/Users/sam",
      label: "a path written from `~`",
      path: "~/Documents",
    },
    {
      expected: String.raw`sam\Documents`,
      home: String.raw`C:\Users\sam`,
      label: "a Windows path inside home",
      path: String.raw`C:\Users\sam\Documents`,
    },
    {
      expected: "/Users/samantha/Documents",
      home: "/Users/sam",
      label: "a sibling sharing a name prefix",
      path: "/Users/samantha/Documents",
    },
    {
      expected: "/Volumes/Backup",
      home: "/home/sam",
      label: "a path outside home",
      path: "/Volumes/Backup",
    },
    // A backslash is a character a name can hold on a Mac or Linux.
    {
      expected: String.raw`sam/Documents/a\b`,
      home: "/Users/sam",
      label: "a posix name holding a backslash",
      path: String.raw`/Users/sam/Documents/a\b`,
    },
    {
      expected: String.raw`/Users/sam\Documents`,
      home: "/Users/sam",
      label: "a sibling whose name holds a backslash",
      path: String.raw`/Users/sam\Documents`,
    },
    {
      expected: "iCloud Drive/Taxes/2026",
      home: "/Users/sam",
      label: "a path in iCloud Drive",
      path: "/Users/sam/Library/Mobile Documents/com~apple~CloudDocs/Taxes/2026",
    },
    {
      expected: "iCloud Drive/Ledger/Notes",
      home: "/Users/sam",
      label: "a path in an app's iCloud folder",
      path: "/Users/sam/Library/Mobile Documents/iCloud~com~example~Ledger/Documents/Notes",
    },
    {
      expected: "Google Drive/My Drive",
      home: "/Users/sam",
      label: "a cloud path in another computer's home",
      path: "/Users/casey/Library/CloudStorage/GoogleDrive-casey@example.com/My Drive",
    },
    {
      expected: String.raw`sam\Documents`,
      home: String.raw`C:\Users\sam`,
      label: "a Windows path written from `~`",
      path: String.raw`~\Documents`,
    },
  ])("reads $label as $expected", ({ expected, home, path }) => {
    expect(displayHostPath(path, home)).toBe(expected);
  });
});

describe("expandHomePath", () => {
  it.each([
    { expected: "/Users/sam", home: "/Users/sam", path: "~" },
    {
      expected: "/Users/sam/Documents",
      home: "/Users/sam/",
      path: "~/Documents",
    },
    {
      expected: String.raw`C:\Users\sam\Documents`,
      home: String.raw`C:\Users\sam`,
      path: "~/Documents",
    },
    { expected: "~user/x", home: "/Users/sam", path: "~user/x" },
    {
      expected: "/Volumes/Backup",
      home: "/Users/sam",
      path: "/Volumes/Backup",
    },
    // A backslash is a character a name can hold on a Mac or Linux, and a
    // separator where home is a Windows path.
    {
      expected: String.raw`/Users/sam/a\b`,
      home: "/Users/sam",
      path: String.raw`~/a\b`,
    },
    {
      expected: String.raw`/Users/a\b/Documents`,
      home: String.raw`/Users/a\b`,
      path: "~/Documents",
    },
    {
      expected: String.raw`~\Documents`,
      home: "/Users/sam",
      path: String.raw`~\Documents`,
    },
    {
      expected: String.raw`C:\Users\sam\Documents\a`,
      home: String.raw`C:\Users\sam`,
      path: String.raw`~\Documents/a`,
    },
  ])("writes $path out as $expected", ({ expected, home, path }) => {
    expect(expandHomePath(path, home)).toBe(expected);
  });
});

describe("typedHostPath", () => {
  it.each([
    {
      expected: "~/Documents/Instrument",
      home: "/Users/sam",
      label: "a folder in home",
      path: "/Users/sam/Documents/Instrument",
    },
    {
      expected: "/Volumes/Backup/Instrument",
      home: "/Users/sam",
      label: "a folder outside home",
      path: "/Volumes/Backup/Instrument",
    },
    // File Explorer takes no `~`, so a Windows path stays whole.
    {
      expected: String.raw`C:\Users\sam\Documents\Instrument`,
      home: String.raw`C:\Users\sam`,
      label: "a Windows folder in home",
      path: String.raw`C:\Users\sam\Documents\Instrument`,
    },
  ])("spells $label as $expected", ({ expected, home, path }) => {
    expect(typedHostPath(path, home)).toBe(expected);
  });
});
