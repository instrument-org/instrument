import { hostsInWords } from "@instrument-org/shared/key-address-copy";

/** The host a key or sign-in goes to, in the words that lead into it. */
export function Destination({
  children,
  hosts = [],
  origin,
}: {
  children: string;
  /** Others it goes to beside it. */
  hosts?: string[];
  origin: string | undefined;
}) {
  if (origin === undefined) {
    return null;
  }
  const [, runtime, packageName] =
    /^(node|python)-package:(.+)$/.exec(origin) ?? [];
  const place =
    packageName === undefined
      ? hostsInWords([origin, ...hosts])
      : `the ${runtime === "node" ? "npm" : "PyPI"} package ${packageName}`;
  return (
    <p className="text-xs text-muted-foreground">
      {children}{" "}
      <span className="font-medium wrap-anywhere text-foreground">{place}</span>
      .
    </p>
  );
}
