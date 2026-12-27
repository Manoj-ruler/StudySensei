import { test, expect, vi } from 'vitest'
import { createTestDatabase, SKILL_A, USER_A, embedding } from '../support/database'
import { ingestDocument } from '@/server/rag/ingest'

const fixtures = vi.hoisted(() => ({ client: {}, running: 0, peak: 0 }))
vi.mock('@/server/db/admin', () => ({ adminClient: () => fixtures.client }))
vi.mock('@/server/rag/embeddings', () => ({
    embedChunks: async (texts: string[]) => {
        fixtures.peak = Math.max(fixtures.peak, ++fixtures.running)
        await new Promise((resolve) => setTimeout(resolve, 25))
        fixtures.running--
        return texts.map(() => JSON.parse(embedding(1)))
    },
}))

// PGlite serializes SQL. The workers overlap extraction and simulated provider
// calls. This checks correctness under contention, not production throughput.
test('concurrent workers finish eight uploads once despite duplicate starts', async () => {
    const db = await createTestDatabase()
    try {
        await db.exec(`insert into auth.users(id) values ('${USER_A}');
          insert into skills(id,user_id,title) values ('${SKILL_A}','${USER_A}','Systems');
          insert into documents(skill_id,user_id,filename,status,storage_path)
          select '${SKILL_A}','${USER_A}','notes.txt','processing','${USER_A}/${SKILL_A}/'||i||'.txt'
          from generate_series(1,8) i;`)
        const ids = await db.rows<{ id: string }>('select id from documents')
        const file = new Blob(['A simulation uses a fixed time slice to test scheduling. '.repeat(75)])
        fixtures.client = {
            storage: { from: () => ({ download: async () => ({ data: file }) }) },
            rpc: async (name: string, args: Record<string, string>) => {
                if (name === 'claim_document')
                    return { data: await db.rows(`select * from claim_document('${args.p_id}')`) }
                if (name !== 'checkpoint_document' || args.p_failure) throw Error(args.p_failure || name)
                const batch = JSON.stringify(args.p_batch).replaceAll("'", "''")
                const saved = await db.one<{
                    ok: boolean
                }>(`select checkpoint_document('${args.p_id}','${args.p_token}',
                  '${batch}','${args.p_digest}',null,${args.p_done}) ok`)
                return { data: saved.ok }
            },
        }
        const started = performance.now()
        await Promise.all([...ids, ...ids].map(({ id }) => ingestDocument(id)))
        const counts = await db.rows<{ n: number }>(`select count(*)::int n from document_chunks c
            join documents d on d.id=c.document_id where d.status='ready' group by d.id`)
        console.log({
            uploads: counts.length,
            peak: fixtures.peak,
            elapsedMs: Math.round(performance.now() - started),
        })
        expect(counts).toHaveLength(8)
        expect(fixtures.peak).toBeGreaterThan(1)
        expect(counts.every((row) => row.n === counts[0].n && row.n > 1)).toBe(true)
        expect(await db.rows('select * from document_jobs')).toEqual([])
    } finally {
        await db.close()
    }
})
