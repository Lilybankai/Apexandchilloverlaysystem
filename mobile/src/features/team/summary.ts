/** What Home and the tab bar show about this section. Owned by the team builder. */
export type Summary = {
  /** A team car is being relayed right now. */
  live: boolean;
  position: number | null;
  /** Small line: Your team is racing, P4 */
  line: string;
  /** Big line: You're in next / Carl is driving */
  headline: string;
  /** Clock time of my next stint, or time left; null when unknown. */
  clock: string | null;
};
export function useTeamSummary(): Summary | null {
  return null;
}
