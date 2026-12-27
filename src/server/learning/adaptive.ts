import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/server/db/database.types'

type Result = Database['public']['Functions']['topic_results']['Returns'][number]

export function recommend(row: Result, now = Date.now()) {
    const difficulty: 'Easy' | 'Medium' | 'Hard' =
        row.mastery < 0.6 ? 'Easy' : row.mastery < 0.8 ? 'Medium' : 'Hard'
    const days = difficulty === 'Easy' ? 1 : difficulty === 'Medium' ? 3 : 7
    const reviewAt = new Date((row.last_attempt ? Date.parse(row.last_attempt) : 0) + days * 86_400_000)
    return { ...row, difficulty, reviewAt: reviewAt.toISOString(), due: reviewAt.getTime() <= now }
}

export async function topicResults(db: SupabaseClient<Database>, skill: string) {
    const { data, error } = await db.rpc('topic_results', { p_skill: skill })
    if (error) throw new Error('Could not load topic progress.')
    return data.map((row) => recommend(row))
}

export function chooseTopic(rows: ReturnType<typeof recommend>[], requested?: string) {
    if (requested) return rows.find((row) => row.topic.toLowerCase() === requested.toLowerCase())
    // A general practice session prioritizes overdue topics, then the weakest topic.
    return rows.find((row) => row.due) ?? rows[0]
}
