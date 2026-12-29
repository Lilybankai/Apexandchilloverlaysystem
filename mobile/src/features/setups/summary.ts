/** What Home and the tab bar show about this section. Owned by the setups builder. */
export type Summary = {
  /** Two new Bahrain setups */
  title: string;
  sub: string;
  rating: number | null;
  newCount: number;
};
export function useSetupsSummary(): Summary | null {
  return null;
}
