import {
  FILE_NAME_ALIASES,
  FILE_TYPE_ALIASES,
  FILE_TYPE_GLYPHS,
} from "@/client/components/extend/file-type-glyphs";
import {
  loadMaterialFileIcons,
  MATERIAL_FILE_ICON_THEME_CSS,
  materialFileIcon,
  useMaterialFileIconSprite,
} from "@/client/components/extend/material-file-icons";
import { useViewerIcon } from "@/client/atoms/viewer-icons";
import { folderGlyphUrl } from "@/client/components/icons/folder-glyph";
import { cn } from "@/client/lib/utils";
import {
  createFileTreeIconResolver,
  getBuiltInSpriteSheet,
} from "@pierre/trees";
import {
  ChevronDown,
  ChevronUp,
  Columns3,
  Grid2x2,
  Rows3,
  List,
} from "lucide-react";
import * as React from "react";

export function ArrowDown01Glyph(props: InlineRegistryIconProps) {
  return <ChevronDown {...props} />;
}
export function ArrowUp01Glyph(props: InlineRegistryIconProps) {
  return <ChevronUp {...props} />;
}
export function GridViewGlyph(props: InlineRegistryIconProps) {
  return <Grid2x2 {...props} />;
}
export function LayoutThreeColumnGlyph(props: InlineRegistryIconProps) {
  return <Columns3 {...props} />;
}
export function ListRowsGlyph(props: InlineRegistryIconProps) {
  return <Rows3 {...props} />;
}
export function TableGlyph(props: InlineRegistryIconProps) {
  return <List {...props} />;
}
// The folder glyph as one SVG source, drawn from a data URL wherever a folder
// is.
export function FileSystemFolderGlyph({
  className,
  "data-key-mark": keyMark,
  src,
}: {
  className?: string;
  "data-key-mark"?: string;
  src?: string;
}) {
  return (
    <img
      alt=""
      aria-hidden="true"
      className={className}
      data-key-mark={keyMark}
      draggable={false}
      src={src ?? folderGlyphUrl()}
    />
  );
}
// Per-token light/dark colors for the file-type icons. Tokens without an
// entry (font, nextjs, stylelint) take the default token's gray, which the
// paper surface swaps along with the rest of the palette.
const FILE_ICON_COLORS: Record<string, [light: string, dark: string]> = {
  astro: ["#a631be", "#d568ea"],
  babel: ["#d5a910", "#ffd452"],
  bash: ["#199f43", "#5ecc71"],
  biome: ["#1a85d4", "#69b1ff"],
  bootstrap: ["#693acf", "#9d6afb"],
  browserslist: ["#d5a910", "#ffd452"],
  bun: ["#594c5b", "#79697b"],
  c: ["#1a85d4", "#69b1ff"],
  claude: ["#d47628", "#ffa359"],
  cpp: ["#1a85d4", "#69b1ff"],
  css: ["#693acf", "#9d6afb"],
  database: ["#a631be", "#d568ea"],
  default: ["#84848a", "#adadb1"],
  docker: ["#1a85d4", "#69b1ff"],
  eslint: ["#693acf", "#9d6afb"],
  git: ["#ff8c5b", "#d5512f"],
  go: ["#1ca1c7", "#68cdf2"],
  graphql: ["#d32a61", "#ff678d"],
  html: ["#d47628", "#ffa359"],
  image: ["#d32a61", "#ff678d"],
  javascript: ["#d5a910", "#ffd452"],
  json: ["#d47628", "#ffa359"],
  markdown: ["#199f43", "#5ecc71"],
  mcp: ["#17a5af", "#64d1db"],
  npm: ["#d52c36", "#ff6762"],
  oxc: ["#1ca1c7", "#68cdf2"],
  postcss: ["#d52c36", "#ff6762"],
  prettier: ["#17a5af", "#64d1db"],
  python: ["#1a85d4", "#69b1ff"],
  react: ["#1ca1c7", "#68cdf2"],
  ruby: ["#d52c36", "#ff6762"],
  rust: ["#d47628", "#ffa359"],
  sass: ["#d32a61", "#ff678d"],
  svelte: ["#d52c36", "#ff6762"],
  svg: ["#d47628", "#ffa359"],
  svgo: ["#199f43", "#5ecc71"],
  swift: ["#d47628", "#ffa359"],
  table: ["#17a5af", "#64d1db"],
  tailwind: ["#1ca1c7", "#68cdf2"],
  terraform: ["#693acf", "#9d6afb"],
  text: ["#84848a", "#adadb1"],
  typescript: ["#1a85d4", "#69b1ff"],
  vite: ["#a631be", "#d568ea"],
  vscode: ["#1a85d4", "#69b1ff"],
  vue: ["#199f43", "#5ecc71"],
  wasm: ["#693acf", "#9d6afb"],
  webpack: ["#1a85d4", "#69b1ff"],
  yml: ["#d52c36", "#ff6762"],
  zig: ["#d47628", "#ffa359"],
  zip: ["#d47628", "#ffa359"],
  ...Object.fromEntries(
    Object.entries(FILE_TYPE_GLYPHS).map(([token, glyph]) => [
      token,
      glyph.colors,
    ]),
  ),
};
// The set's gaps (file-type-glyphs.ts) ride in as extension remaps onto our
// own symbols. A remapped icon carries no data-icon-token, so each symbol
// colors itself from its --fs-file-icon-* variable, with a light-dark()
// fallback where that is unset.
const FILE_TYPE_ICON_TOKENS: [
  token: string,
  markup: string,
  extensions: string[],
][] = [
  ...Object.entries(FILE_TYPE_GLYPHS).map(
    ([token, glyph]): [string, string, string[]] => [
      token,
      glyph.markup,
      glyph.extensions,
    ],
  ),
  ...Object.entries(FILE_TYPE_ALIASES).map(
    ([token, extensions]): [string, string, string[]] => [
      token,
      `<use href="#file-tree-builtin-${token}"/>`,
      extensions,
    ],
  ),
];
const FILE_TYPE_ICON_SYMBOLS = FILE_TYPE_ICON_TOKENS.map(([token, markup]) => {
  const [light, dark] = FILE_ICON_COLORS[token] ?? ["#84848a", "#adadb1"];
  return `<symbol id="file-system-icon-${token}" viewBox="0 0 16 16"><g style="color: var(--fs-file-icon-${token}, light-dark(${light}, ${dark}))">${markup}</g></symbol>`;
}).join("");
const FILE_TYPE_ICONS_BY_EXTENSION = Object.fromEntries(
  FILE_TYPE_ICON_TOKENS.flatMap(([token, , extensions]) =>
    extensions.map((extension) => [
      extension,
      { name: `file-system-icon-${token}`, viewBox: "0 0 16 16" },
    ]),
  ),
);
const FILE_TYPE_ICONS_BY_FILE_NAME = Object.fromEntries(
  Object.entries(FILE_NAME_ALIASES).flatMap(([token, fileNames]) =>
    fileNames.map((fileName) => [
      fileName,
      { name: `file-system-icon-${token}`, viewBox: "0 0 16 16" },
    ]),
  ),
);
// The @pierre/trees "complete" set — the full, colored suite with brand and
// framework glyphs — ships as an SVG sprite, rendered once per browser so
// every view falls back to the same file-type icon when a file has no
// thumbnail.
const FILE_ICON_SPRITE_SHEET = `${getBuiltInSpriteSheet("complete")}<svg data-icon-sprite aria-hidden="true" width="0" height="0">${FILE_TYPE_ICON_SYMBOLS}</svg>`;
const { resolveIcon: resolveFileIcon } = createFileTreeIconResolver({
  byFileExtension: FILE_TYPE_ICONS_BY_EXTENSION,
  byFileName: FILE_TYPE_ICONS_BY_FILE_NAME,
  colored: true,
  set: "complete",
});
function fileIconColorVariables(mode: 0 | 1) {
  return Object.entries(FILE_ICON_COLORS)
    .map(([token, colors]) => `--fs-file-icon-${token}: ${colors[mode]};`)
    .join(" ");
}
// The variables live on :root rather than the component root because the
// filter menus and dialogs portal outside it; the --fs-file-icon-*
// namespace keeps them collision-free.
const FILE_ICON_COLOR_CSS = `
:root { ${fileIconColorVariables(0)} }
.dark { ${fileIconColorVariables(1)} }
`;
export function FileSystemIconSpriteSheet() {
  const materialSprite = useMaterialFileIconSprite();
  React.useEffect(() => {
    void loadMaterialFileIcons();
  }, []);
  return (
    <>
      <span
        aria-hidden="true"
        className="hidden"
        dangerouslySetInnerHTML={{ __html: FILE_ICON_SPRITE_SHEET }}
      />
      {materialSprite ? (
        <span
          aria-hidden="true"
          className="hidden"
          dangerouslySetInnerHTML={{ __html: materialSprite }}
        />
      ) : null}
      <style>{FILE_ICON_COLOR_CSS}</style>
      <style>{MATERIAL_FILE_ICON_THEME_CSS}</style>
    </>
  );
}
/**
 * The sprite symbol drawing a file of this name. `fallbackExtension` covers a
 * file whose name carries no extension the set knows (a download named by its
 * URL, an attachment named by the user) but whose type is known from
 * elsewhere.
 */
export function resolveFileTypeIcon(
  fileName: string,
  fallbackExtension?: string,
) {
  const icon = withMaterialIcon(
    fileName,
    resolveFileIcon("file-tree-icon-file", fileName),
  );
  if (icon.token !== "default" || !fallbackExtension) return centerZip(icon);
  const fallbackName = `file.${fallbackExtension}`;
  return centerZip(
    withMaterialIcon(
      fallbackName,
      resolveFileIcon("file-tree-icon-file", fallbackName),
    ),
  );
}
/**
 * The set draws its zip 14 wide at the left of its 16, a unit left of every
 * other glyph's middle, which shows beside a centered label. Its view box
 * starts a unit left to center it, for the archives that borrow it too.
 */
const ZIP_ICON_NAMES = new Set([
  "file-tree-builtin-zip",
  "file-system-icon-zip",
]);
function centerZip(
  icon: ReturnType<typeof resolveFileIcon>,
): ReturnType<typeof resolveFileIcon> {
  return ZIP_ICON_NAMES.has(icon.name)
    ? { ...icon, viewBox: "-1 0 16 16" }
    : icon;
}
/**
 * Material's icon in place of the set's, for a file the set draws as a blank
 * page or one whose Material icon is preferred (material-file-icons.ts).
 */
function withMaterialIcon(
  fileName: string,
  icon: ReturnType<typeof resolveFileIcon>,
): ReturnType<typeof resolveFileIcon> {
  const material = materialFileIcon(fileName);
  if (!material || !(material.preferred || icon.token === "default")) {
    return icon;
  }
  return { name: material.name, viewBox: "0 0 16 16" };
}
/**
 * The icon for a file, by its name, except that a sound in a video's
 * container (a voice recording in WebM, typed `audio/` once read) is drawn as
 * a sound.
 */
function resolveEntryIcon(fileName: string, contentType?: string) {
  const icon = resolveFileTypeIcon(fileName);
  return icon.name === "file-system-icon-video" &&
    contentType?.startsWith("audio/")
    ? resolveFileTypeIcon("file.mp3")
    : icon;
}
export function FileTypeIcon({
  className,
  contentType,
  fallbackExtension,
  fileName,
}: {
  className?: string;
  /** The file's type where it was read from the file, which can overrule its extension. */
  contentType?: string;
  fallbackExtension?: string;
  fileName: string;
}) {
  // Draws again once Material's icons arrive, for the types they fill in.
  useMaterialFileIconSprite();
  // A viewer the person turned on for the type draws its own icon.
  const viewerIcon = useViewerIcon(fileName);
  if (viewerIcon !== undefined) {
    return (
      <img
        alt=""
        className={cn("shrink-0 object-contain", className)}
        draggable={false}
        src={viewerIcon}
      />
    );
  }
  return (
    <FileTypeGlyph
      className={className}
      icon={
        contentType === undefined
          ? resolveFileTypeIcon(fileName, fallbackExtension)
          : resolveEntryIcon(fileName, contentType)
      }
    />
  );
}
export function FileTypeGlyph({
  className,
  icon,
}: {
  className?: string;
  icon: ReturnType<typeof resolveFileTypeIcon>;
}) {
  return (
    <svg
      aria-hidden="true"
      className={cn("shrink-0 text-muted-foreground", className)}
      style={
        icon.token
          ? {
              color: `var(--fs-file-icon-${icon.token}, var(--fs-file-icon-default))`,
            }
          : undefined
      }
      viewBox={icon.viewBox ?? "0 0 16 16"}
    >
      <use href={`#${icon.name}`} />
    </svg>
  );
}
export type InlineRegistryIconProps = Omit<
  React.ComponentProps<"svg">,
  "children" | "strokeWidth"
> & { strokeWidth?: number };
