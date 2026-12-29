/** What a report says, and the reasons offered. Pure. */
export type Subject =
  | { kind: 'person'; name: string; id?: string }
  | { kind: 'setup'; title: string; owner: string; id: string }
  | { kind: 'answer'; question: string; answer: string };

export const REASONS: Record<Subject['kind'], readonly string[]> = {
  person: ['Rude or abusive', 'Offensive name', 'Unwanted messages', 'Something else'],
  setup: ['Offensive name or notes', 'Not a real setup', 'Copied from someone', 'Something else'],
  answer: ['Wrong or unsafe', 'Offensive', 'Something else'],
};
export const subjectLine = (s: Subject) =>
  s.kind === 'person' ? s.name : s.kind === 'setup' ? `${s.title}, by ${s.owner}` : 'This answer from the engineer';

const line = (t: string, max: number) => t.replace(/\s+/g, ' ').trim().slice(0, max);
/** The first line becomes the title of the league's ticket. */
export function reportMessage(s: Subject, reason: string, note: string): string {
  const about = s.kind === 'person' ? [`Driver: ${line(s.name, 80)}`, s.id ? `Id: ${s.id}` : '']
    : s.kind === 'setup' ? [`Setup: ${line(s.title, 120)}`, `Shared by: ${line(s.owner, 80)}`, `Id: ${s.id}`]
    : [`Question: ${line(s.question, 400)}`, `Answer: ${line(s.answer, 1200)}`];
  return [`Phone app report, ${s.kind}: ${reason}`, ...about, note.trim() ? `Note: ${note.trim().slice(0, 1000)}` : ''].filter(Boolean).join('\n');
}
