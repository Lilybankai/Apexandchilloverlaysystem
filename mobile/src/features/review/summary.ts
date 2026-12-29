/** What Home and the tab bar show about this section. Owned by the review builder. */
export type Summary = {
  /** Hale is quicker at Imola */
  title: string;
  sub: string;
  /** Positive: they are quicker. */
  gapMs: number;
  href: string;
  /** Set within the last few days and not opened yet. */
  isNew: boolean;
};
export function useReviewSummary(): Summary | null {
  return null;
}
