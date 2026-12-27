import 'server-only'
import { topicResults } from './adaptive'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SkillAnalyticsResponse } from '@/lib/api/types'
import type { Database } from '@/server/db/database.types'

type Client = SupabaseClient<Database>

const HISTORY_LIMIT = 100

/**
 * Progress for one skill, computed from the learner's own records.
 * Returns null when the skill does not exist or is not theirs (RLS).
 */
export async function skillAnalytics(supabase: Client, skillId: string): Promise<SkillAnalyticsResponse | null> {
    const [topics, summary, history] = await Promise.all([
        topicResults(supabase, skillId),
        supabase.rpc('skill_summary', { p_skill: skillId }),
        supabase
            .from('progress_metrics')
            .select('activity_type, score, max_score, created_at')
            .eq('skill_id', skillId)
            .order('created_at', { ascending: false })
            .limit(HISTORY_LIMIT),
    ])
    if (summary.error || history.error) throw new Error('Could not load progress.')
    if (!summary.data) return null
    return {
        topics: topics.map(({ topic, mastery, attempts, difficulty, reviewAt, due }) => ({
            topic,
            mastery,
            attempts,
            difficulty,
            reviewAt,
            due,
        })),
        summary: summary.data as unknown as SkillAnalyticsResponse['summary'],
        history: (history.data ?? []).map((row) => ({
            activity_type: (row.activity_type ?? 'quiz') as 'quiz' | 'code' | 'chat',
            score: row.score,
            max_score: row.max_score,
            created_at: row.created_at,
        })),
    }
}
