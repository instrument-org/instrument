/**
 * Builds a menu again when asked: once for every ask in one tick, since
 * coming to a window asks several times over, and not at all where it would
 * be the menu that is up. `read` answers what the menu is made of, and `key`
 * what tells one menu from another.
 */
export function createMenuRebuilder<T>({
  apply,
  read,
}: {
  apply: (made: T) => void;
  read: () => { key: string; made: T };
}) {
  let shown: string | undefined;
  let isAsked = false;
  const rebuild = () => {
    const { key, made } = read();
    if (key !== shown) {
      apply(made);
      shown = key;
    }
  };
  return {
    now: rebuild,
    soon: () => {
      if (isAsked) {
        return;
      }
      isAsked = true;
      setImmediate(() => {
        isAsked = false;
        rebuild();
      });
    },
  };
}
