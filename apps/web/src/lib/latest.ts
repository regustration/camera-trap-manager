// Only the newest request may write its answer. Every load takes a ticket; a later load, a change of project or a page
// leaving makes older tickets stale, and a stale answer (success, failure or "loading is over") is dropped.
export interface Latest {
  /** Start a request. Earlier tickets stop being current. */
  begin(): number;
  isCurrent(ticket: number): boolean;
  /** Make every open ticket stale without starting a request (leaving the page, switching project). */
  invalidate(): void;
}

export function createLatest(): Latest {
  let n = 0;
  return {
    begin: () => ++n,
    isCurrent: (ticket) => ticket === n,
    invalidate: () => void n++,
  };
}
