import { applyThemeClass } from "@/client/lib/initial-theme";
import { setSearchEngine } from "@/shared/resolve-url-or-search";
import { rpcClient } from "@/client/rpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";

type Theme = "dark" | "light" | "system";

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
}

interface ThemeProviderState {
  resolvedTheme: "dark" | "light";
  setTheme: (theme: Theme) => void;
  theme: Theme;
}

const ThemeProviderContext = createContext<ThemeProviderState | undefined>(
  undefined,
);

export function ThemeProvider({
  children,
  defaultTheme = "system",
  ...props
}: ThemeProviderProps) {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );

  // `mutate` alone: the mutation's result is a new object on every render,
  // and the context value below, which the command menu and every theme
  // control read, would be new with it.
  const { mutate: setThemeMutate } = useMutation(
    rpcClient.preferences.setTheme.mutationOptions(),
  );

  const searchEngine = preferences?.searchEngine;
  useEffect(() => {
    if (searchEngine) {
      setSearchEngine(searchEngine);
    }
  }, [searchEngine]);

  const theme = preferences?.theme || defaultTheme;

  const [systemTheme, setSystemTheme] = useState<"dark" | "light">(() =>
    window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light",
  );

  const resolvedTheme: "dark" | "light" =
    theme === "system" ? systemTheme : theme;

  useEffect(() => {
    applyThemeClass(theme);

    if (theme === "system") {
      const queryMedia = window.matchMedia("(prefers-color-scheme: dark)");
      const listener = (e: MediaQueryListEvent) => {
        applyThemeClass("system");
        setSystemTheme(e.matches ? "dark" : "light");
      };
      queryMedia.addEventListener("change", listener);
      return () => {
        queryMedia.removeEventListener("change", listener);
      };
    }

    return;
  }, [theme]);

  const value = {
    resolvedTheme,
    setTheme: (t: Theme) => {
      setThemeMutate({ theme: t });
    },
    theme,
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }

  return context;
};
