import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import {
  type AppOfSlug,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import { type BrowserExtension } from "@/client/components/window/browser-extensions";
import { type Project } from "@/client/components/window/chats";
import { rpcClient } from "@/client/rpc/client";
import { type AIProviderType } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

/** What the app has an icon for, by the name the action log keeps it under. */
export interface IconsByName {
  /** The workspace's apps, then the directory's. */
  apps: ReadonlyMap<string, AppOfSlug>;
  extensions: ReadonlyMap<string, BrowserExtension>;
  /** Deleted projects too; of two with one name, the one in use. */
  projects: ReadonlyMap<string, Project>;
  /** The AI providers with a company behind them. */
  providers: ReadonlyMap<string, AIProviderType>;
}

/**
 * The lists the window already keeps, by name, for `ActionIcon`. Read once
 * by a screen for all its rows, since a history has thousands.
 */
export function useIconsByName(): IconsByName {
  const apps = useAppsBySlug();
  const extensions = useQuery(
    rpcClient.browserExtensions.live.list.experimental_liveOptions(),
  ).data;
  const projects = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  ).data;
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  return {
    apps: new Map([...apps.values()].map((app) => [app.name, app])),
    extensions: new Map(
      (extensions ?? []).map((extension) => [extension.name, extension]),
    ),
    projects: new Map(
      // The last of a name is the one kept, so those in use go last.
      [
        ...(projects ?? []).filter((project) => project.retired),
        ...(projects ?? []).filter((project) => !project.retired),
      ].map((project) => [project.name, project]),
    ),
    providers: new Map(
      [...providerMetadataMap.values()]
        .filter(({ type }) => type !== "openai-compatible")
        .map(({ name, type }) => [name, type]),
    ),
  };
}
