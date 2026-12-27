import 'server-only'
import { SkillChunkRetriever } from '@/server/rag/retriever'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/server/db/database.types'

export class MaterialError extends Error {}

/** Round-robin sampling. Reserve space for each selected document before
 * spending the remaining character budget on additional excerpts. */
export async function sampleStudyMaterial(
    supabase: SupabaseClient<Database>,
    skillId: string,
    options: { maxExcerpts: number; maxCharacters: number; documentIds?: string[]; focus?: string },
) {
    const selected = [...new Set(options.documentIds)]
    let query = supabase.from('documents').select('id,status').eq('skill_id', skillId)
    if (selected.length) query = query.in('id', selected)
    const { data, error } = await query
    if (error) throw new MaterialError('Could not read study materials. Please retry.')
    if (selected.length && data.length !== selected.length)
        throw new MaterialError('A selected file is unavailable.')
    if (data.some((d) => d.status === 'processing'))
        throw new MaterialError('Wait for document processing to finish.')
    const ids = data.filter((d) => d.status === 'ready').map((d) => d.id)
    if ((selected.length && selected.length !== ids.length) || (data.length && !ids.length)) {
        throw new MaterialError('Retry or remove unfinished documents before generating.')
    }
    if (!ids.length) return { text: null, documentCount: 0 }
    const budget = Math.max(ids.length, options.maxExcerpts)
    if (budget > 50) throw new MaterialError('Select up to 50 documents at a time.')
    const result = await supabase.rpc('study_excerpts', {
        p_skill: skillId,
        p_docs: ids,
        p_budget: Math.ceil(budget / ids.length),
    })
    if (result.error || new Set(result.data.map((c) => c.document_id)).size !== ids.length) {
        throw new MaterialError('Some excerpts are unavailable. Please retry processing.')
    }
    const chunks = result.data.slice(0, budget)
    let remaining = options.maxCharacters
    const parts = chunks.map((c, i) => {
        const text = c.content.slice(0, Math.floor(remaining / (chunks.length - i)))
        remaining -= text.length
        return '(' + c.filename + (c.page_number ? ', page ' + c.page_number : '') + ')\n' + text
    })
    if (options.focus && !selected.length) {
        try {
            const relevant = await new SkillChunkRetriever({ supabase, skillId, k: 3 }).retrieve(options.focus)
            const targeted = relevant
                .filter((doc) => ids.includes(doc.metadata.documentId))
                .map((doc) => doc.pageContent)
                .join('\n')
                .slice(0, 2200)
            if (targeted) parts.unshift(targeted)
        } catch {
            // The balanced excerpts remain usable during an embedding outage.
            console.warn('Topic retrieval unavailable. Using sampled study material.')
        }
    }
    return { text: parts.join('\n\n'), documentCount: ids.length }
}
