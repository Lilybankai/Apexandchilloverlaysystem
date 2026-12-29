/** Account wording and checks. The password and code rules match the desktop (electron/auth.js). */
export const MIN_PASSWORD = 8;
export const PRIVACY_URL = 'https://aio.apexandchillracing.co.uk/legal.html#privacy';

export const emailProblem = (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? null : 'Enter the email you use for Apex.');
export const passwordProblem = (v: string) => (v.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters.` : null);
/** The emailed code, with any spaces from copying taken out; null when it cannot be one. */
export function cleanCode(v: string): string | null {
  const c = v.replace(/\s+/g, '');
  return /^[A-Za-z0-9-]{6,}$/.test(c) ? c : null;
}
export const cleanName = (v: string) => v.trim().replace(/\s+/g, ' ').slice(0, 60);

type Ent = { entitled: boolean; source: string | null; status: string; trialEnd: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd?: boolean };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function date(iso: string | null): string {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : '';
}
export function membershipText(e: Ent | null): { title: string; sub: string } {
  if (!e || e.status === 'unknown') return { title: 'Not checked', sub: 'We could not reach Apex. Pull down to check again.' };
  if (e.status === 'demo') return { title: 'Demo', sub: 'Everything here is made-up data.' };
  if (!e.entitled) {
    return e.status === 'past_due' ? { title: 'Paused', sub: 'The last payment did not go through.' }
      : e.status === 'none' ? { title: 'Not active', sub: 'There is no membership on this account.' }
      : { title: 'Ended', sub: 'The membership on this account has ended.' };
  }
  if (e.source === 'free') return { title: 'Active', sub: 'Your access is free, with no end date.' };
  const end = date(e.currentPeriodEnd), trial = date(e.trialEnd);
  if (e.status === 'past_due') return { title: 'Active, payment due', sub: 'The last payment did not go through. You still have access for now.' };
  if (e.cancelAtPeriodEnd) return { title: 'Ending', sub: end ? `Yours until ${end}.` : 'It will not renew.' };
  if (e.status === 'trialing') return { title: 'Free trial', sub: trial ? `Runs until ${trial}.` : 'Your trial is running.' };
  return { title: 'Active', sub: end ? `Renews on ${end}.` : 'Your membership is running.' };
}
