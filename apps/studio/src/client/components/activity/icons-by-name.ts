import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import {
  type AppOfSlug,
  useAppsBySlug,
  useRecordedAppName,
} from "@/client/components/window/apps-by-slug";
import { type BrowserExtension } from "@/client/components/window/browser-extensions";
import { type Project } from "@/client/components/window/chats";
import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type Words } from "@/shared/activity-timeline";
import { type AIProviderType } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { omit } from "radashi";

/** What the app has an icon for, mostly by the name the action log keeps it under. */
export interface IconsByName {
  /** The app a row names: by its slug, else by its name, of the workspace's and then the directory's. */
  appOf: (app: {
    name: string;
    slug?: string | undefined;
  }) => AppOfSlug | undefined;
  extensions: ReadonlyMap<string, BrowserExtension>;
  /** Deleted projects too; of two with one name, the one in use. */
  projects: ReadonlyMap<string, Project>;
  /** The AI providers with a company behind them. */
  providers: ReadonlyMap<string, AIProviderType>;
}

/** What History's rows are read with (`Words`). */
export function useHistoryWords(): Words {
  return { appName: useRecordedAppName(), trash: osConventions().trash };
}

/**
 * The lists the window already keeps, by name, for `ActionIcon`. Read once
 * by a screen for all its rows, since a history has thousands.
 */
export function useIconsByName(): IconsByName {
  const apps = useAppsBySlug();
  const nameOf = useRecordedAppName();
  const byName = new Map([...apps.values()].map((app) => [app.name, app]));
  const extensions = useQuery(
    rpcClient.browserExtensions.live.list.experimental_liveOptions(),
  ).data;
  const projects = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  ).data;
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  return {
    appOf: ({ name, slug }) => {
      const app = slug === undefined ? undefined : apps.get(slug);
      if (app) {
        return app;
      }
      // By its name alone it may be any of the service's accounts.
      const named = byName.get(nameOf({ name }));
      return named && omit(named, ["face"]);
    },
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
