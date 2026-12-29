/** What the next drivers have said, for the pit wall: "Sam is ready". */
import { useQuery } from '@tanstack/react-query';
import { DEMO_USER, useAuth } from '@/lib/auth';
import { unwrap } from '@/lib/companion';
import { ApiError, rpc, source } from '@/lib/data';

export type NextAnswer = { team_id: string; event_id: string; stint_id: string; seq: number; user_id: string; name: string; answer: 'ready' | 'cannot'; answered_at: string };
type Reply = { ok: true; answers: NextAnswer[] } | { ok: false; reason: string };

/** Only answers that still stand: the stint has not started and is still that person's. */
export function useNextAnswers(every: number | false = 15_000) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['next-answers', userId], enabled: !!userId, refetchInterval: every, staleTime: 5_000,
    queryFn: () => source<NextAnswer[]>({
      demo: () => [{ team_id: 'demo-planner', event_id: 'demo-event', stint_id: 'demo-s4', seq: 4, user_id: DEMO_USER, name: 'You', answer: 'ready', answered_at: new Date().toISOString() }],
      live: async () => {
        try { return unwrap(await rpc<Reply>('companion_next_answers')).answers; }
        catch (e) { if (e instanceof ApiError && e.kind === 'not_deployed') return []; throw e; }
      },
    }),
  });
}
export const nextAnswerText = (a: NextAnswer, me: string | null) => {
  const who = a.user_id === me ? 'You' : a.name;
  return a.answer === 'cannot' ? `${who} can't make it` : `${who} ${who === 'You' ? 'are' : 'is'} ready`;
};
