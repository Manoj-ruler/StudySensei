import { expect, test } from 'vitest'
import { chooseTopic, recommend } from '@/server/learning/adaptive'

const start = Date.UTC(2026, 0, 1)
const day = 86_400_000
const result = { topic: 'Loops', last_attempt: new Date(start).toISOString(), attempts: 3, missed: [] }

test.each([
    [0, 'Easy', 1],
    [0.59, 'Easy', 1],
    [0.6, 'Medium', 3],
    [0.8, 'Hard', 7],
] as const)('mastery %s selects %s and schedules a review after %s days', (mastery, difficulty, days) => {
    const due = start + days * day
    expect(recommend({ ...result, mastery }, due - 1)).toMatchObject({ difficulty, due: false })
    expect(recommend({ ...result, mastery }, due).due).toBe(true)
})
test('task focus takes precedence over due reviews, then weakest subject', () => {
    const weak = recommend({ ...result, mastery: 0.2 }, start)
    const due = recommend({ ...result, topic: 'Arrays', mastery: 0.9 }, start + 8 * day)
    expect(chooseTopic([weak, due])).toBe(due)
    expect(chooseTopic([weak, due], 'loops')).toBe(weak)
    expect(chooseTopic([weak, due], 'Functions')).toBeUndefined()
    expect(chooseTopic([])).toBeUndefined()
})
