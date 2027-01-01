/**
 * An account as a sentence says it when it has to be told by its address:
 * "Work (sam@finchmail.example)", or its label alone where the person gave it
 * no name.
 */
export function labelWithAddress({
  address,
  label,
  name,
}: {
  address?: string;
  label: string;
  /** What the person calls it, which its label then is. */
  name?: string;
}): string {
  return name && address ? `${label} (${address})` : label;
}
