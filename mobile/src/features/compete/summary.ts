/** What Home and the tab bar show about this section. Owned by the compete builder. */
export type Summary = {
  nextRace: { title: string; sub: string; when: string; startsAt: string; reminder: boolean } | null;
  /** My place on the last board I set a time on, e.g. 5. */
  boardRank: number | null;
};
export function useCompeteSummary(): Summary | null {
  return null;
}
