import { renderWithProviders } from "@/tests/render";
import { type FileOpenControl } from "@/client/hooks/use-file-open-control";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PdfOpenError } from "./document-viewers/viewer-error";
import { ViewerErrorContext } from "./document-viewers/viewer-error";
import { MakeViewerOfferContext } from "./extension-viewer";
import {
  FilePreviewFallback,
  ShownVersionContext,
} from "./file-preview-fallback";

const { control } = vi.hoisted(() => ({
  control: { current: {} as Partial<FileOpenControl> },
}));

// Which app the file opens in is the main process's answer; each case says it.
vi.mock("../hooks/use-file-open-control", () => ({
  useFileOpenControl: () => control.current,
}));
vi.mock("./theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));
vi.mock("./open-target-icon", () => ({
  OpenTargetIcon: () => null,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      computer: {
        describe: {
          queryOptions: () => ({
            queryFn: () => [
              {
                kind: "file",
                modifiedAt: Date.UTC(2026, 10, 26, 20, 14),
                name: "Lantern.px",
                path: "/Users/sam/Pixel art/Lantern.px",
                size: 48_000,
              },
            ],
            queryKey: ["describe"],
          }),
        },
        places: {
          queryOptions: () => ({ enabled: false, queryKey: ["places"] }),
        },
        iCloudApp: {
          key: () => ["iCloudApp"],
          queryOptions: () => ({ enabled: false, queryKey: ["iCloudApp"] }),
        },
      },
    },
  }),
}));

const file = {
  filename: "Lantern.px",
  hostPath: "/Users/sam/Pixel art/Lantern.px",
  url: "instrument://computer-test/Users/sam/Pixel%20art/Lantern.px",
};

const resolved = (
  overrides: Partial<FileOpenControl>,
): Partial<FileOpenControl> => ({
  appName: null,
  isPending: false,
  open: vi.fn(),
  openLabel: "Open",
  showOpen: false,
  showOpenWithDropdown: false,
  ...overrides,
});

const NO_APP = /^No app on .+ opens this kind of file\.$/;

describe("FilePreviewFallback", () => {
  it("shows the file's facts beside its name", async () => {
    control.current = resolved({});
    renderWithProviders(
      <FilePreviewFallback file={file} filename="Lantern.px" />,
    );

    expect(screen.getByRole("heading", { name: "Lantern.px" })).toBeTruthy();
    expect(await screen.findByText("Document · 48 KB")).toBeTruthy();
    expect(screen.getByText(/^Modified Nov 26, 2026 at /)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Show in .+: Pixel art$/ }),
    ).toBeTruthy();
  });

  it("says no app opens a file nothing on the computer opens, with no Open", () => {
    control.current = resolved({});
    renderWithProviders(
      <FilePreviewFallback file={file} filename="Lantern.px" />,
    );

    expect(screen.getByText(NO_APP)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Open/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save as…" })).toBeNull();
  });

  it("shows an offer to make a viewer in place of the no-app line", () => {
    control.current = resolved({});
    renderWithProviders(
      <MakeViewerOfferContext value={<p>Make one</p>}>
        <FilePreviewFallback file={file} filename="Lantern.px" />
      </MakeViewerOfferContext>,
    );

    expect(screen.getByRole("heading", { name: "Lantern.px" })).toBeTruthy();
    expect(screen.getByText("Make one")).toBeTruthy();
    expect(screen.queryByText(NO_APP)).toBeNull();
  });

  it("offers the app the system would use, with the others on its arrow", () => {
    control.current = resolved({
      appName: "Sketch",
      openLabel: "Open With Sketch",
      showOpen: true,
      showOpenWithDropdown: true,
    });
    renderWithProviders(
      <FilePreviewFallback file={file} filename="Lantern.px" />,
    );

    expect(
      screen.getAllByRole("button", { name: "Open With Sketch" }),
    ).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Open With" })).toBeTruthy();
    expect(screen.queryByText(NO_APP)).toBeNull();
  });

  it("says nothing of opening while the app is looked up", () => {
    control.current = resolved({ isPending: true });
    renderWithProviders(
      <FilePreviewFallback file={file} filename="Lantern.px" />,
    );

    expect(screen.queryByText(NO_APP)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Open/ })).toBeNull();
  });

  it("opens a version by its number, with its size and line", () => {
    control.current = resolved({
      appName: "Sketch",
      openLabel: "Open With Sketch",
      showOpen: true,
    });
    renderWithProviders(
      <ShownVersionContext
        value={{
          line: "Made the lamp brighter",
          name: "Lantern.px",
          number: 2,
          size: 12_000,
        }}
      >
        <FilePreviewFallback
          file={{ ...file, hostPath: "/blobs/copy" }}
          filename="copy"
        />
      </ShownVersionContext>,
    );

    expect(screen.getByRole("heading", { name: "Lantern.px" })).toBeTruthy();
    expect(screen.getByText("Made the lamp brighter")).toBeTruthy();
    expect(screen.getByText("Document · 12 KB")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Open v2 With Sketch" }),
    ).toBeTruthy();
  });

  it("says why a PDF that asks for a password has no preview", () => {
    control.current = resolved({});
    renderWithProviders(
      <ViewerErrorContext
        value={
          new PdfOpenError({ code: undefined, details: "", reason: "password" })
        }
      >
        <FilePreviewFallback
          file={{ ...file, filename: "Taxes.pdf", hostPath: "/Taxes.pdf" }}
          filename="Taxes.pdf"
        />
      </ViewerErrorContext>,
    );

    expect(screen.getByText("This PDF is password protected")).toBeTruthy();
  });

  it("names a picture with no file behind it and offers nothing", () => {
    control.current = resolved({});
    renderWithProviders(<FilePreviewFallback filename="pasted.pdf" />);

    expect(screen.getByRole("heading", { name: "pasted.pdf" })).toBeTruthy();
    expect(screen.queryByText(NO_APP)).toBeNull();
  });
});
