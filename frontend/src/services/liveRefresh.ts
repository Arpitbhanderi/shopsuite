import { createContext, useContext, useRef } from 'react';

// When shop records change (a save on this device or another one), App bumps
// this number instead of rebuilding the page. Pages reload their data when it
// changes, so searches, filters, open rows and scroll position stay as they were.
export const RefreshContext = createContext(0);

/** Add the returned number to a page's data-loading effect dependencies. */
export const useRefreshKey = () => useContext(RefreshContext);

/**
 * True only until the first load finishes. Pages show "Loading…" in place of a
 * list only the first time; later refreshes update the list where it stands.
 */
export function useFirstLoad() {
  const first = useRef(true);
  return {
    get first() {
      return first.current;
    },
    done() {
      first.current = false;
    },
  };
}
