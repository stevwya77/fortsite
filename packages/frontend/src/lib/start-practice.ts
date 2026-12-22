import { json, type AttemptView, type NextItem } from '@/lib/api'

type Api = <T>(path: string, init?: RequestInit) => Promise<T>

/**
 * Opens an attempt for one suggested item: a drill on its skill, or its
 * question (picking up an unfinished try). Returns the attempt's ID.
 */
export async function startPractice(api: Api, item: Pick<NextItem, 'kind' | 'questionId' | 'skillId'>) {
  const { attempt } =
    item.kind === 'learn'
      ? await api<AttemptView>(`/skills/${item.skillId}/practice`, json('POST', { questionId: item.questionId ?? undefined }))
      : await api<AttemptView>(`/questions/${item.questionId}/attempts`, json('POST', {}))
  return attempt.id
}
