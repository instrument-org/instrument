import { useState } from "react";

/**
 * The words of a search kept in its page's address, for its field. The
 * address takes each change a render or more late, and a field set back to the
 * older address meanwhile drops the Japanese, Chinese or Korean word being
 * composed in it. So the field has what was typed at once, and takes the
 * address only when something else moved it.
 */
export function useAddressSearch(
  address: string,
  onSearch: (words: string) => void,
): [words: string, search: (words: string) => void] {
  const [state, setState] = useState({
    address,
    /** What was typed that the address has yet to reach, oldest first. */
    sent: [] as readonly string[],
    words: address,
  });
  let { words } = state;
  if (address !== state.address) {
    const reached = state.sent.indexOf(address);
    words = reached === -1 ? address : words;
    setState({
      address,
      sent: reached === -1 ? [] : state.sent.slice(reached + 1),
      words,
    });
  }
  return [
    words,
    (next) => {
      setState((current) => ({
        ...current,
        sent: next === current.address ? [] : [...current.sent, next],
        words: next,
      }));
      onSearch(next);
    },
  ];
}
