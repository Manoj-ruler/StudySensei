import { expect, test, vi } from 'vitest'
import { sampleStudyMaterial } from '@/server/learning/material'
function documents(status: string) {
    const rows = { data: [{ id: 'a', status }], error: null }
    const db = { from: () => ({ select: () => ({ eq: () => ({ in: () => rows }) }) }), rpc: vi.fn() }
    return db as unknown as Parameters<typeof sampleStudyMaterial>[0]
}
const options = { maxCharacters: 1000, maxExcerpts: 4, documentIds: ['a'] }
test.each(['failed', 'processing', 'pending'])(
    'never generate a generic plan when a selected file is %s',
    async (status) => {
        const db = documents(status)
        await expect(sampleStudyMaterial(db, 's', options)).rejects.toThrow()
        expect(db.rpc).not.toHaveBeenCalled()
    },
)
test('a missing selected file is reported', async () => {
    await expect(
        sampleStudyMaterial(documents('ready'), 's', { ...options, documentIds: ['a', 'b'] }),
    ).rejects.toThrow(/unavailable/)
})
test('a query failure does not silently produce a generic quiz', async () => {
    const db = documents('ready')
    vi.mocked(db.rpc).mockResolvedValueOnce({ error: { message: 'offline' } } as never)
    await expect(sampleStudyMaterial(db, 's', options)).rejects.toThrow(/unavailable/)
})
