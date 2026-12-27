import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/server/db/database.types'
import { MaterialError } from './material'

export async function assessmentTask(
    db: SupabaseClient<Database>,
    skill: string,
    kind: 'quiz' | 'challenge',
    id?: string,
) {
    if (!id) return null
    const { data, error } = await db
        .from('learning_tasks')
        .select('id,title,topic,description,unlocked')
        .eq('skill_id', skill)
        .eq('id', id)
        .eq('task_type', kind)
        .maybeSingle()
    if (error || !data) throw new MaterialError('This task has changed. Reopen the roadmap.')
    if (!data.unlocked) throw new MaterialError('Complete the previous phase first.')
    return { ...data, topic: data.topic?.trim() || data.title }
}
