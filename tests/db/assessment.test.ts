import { afterAll, beforeAll, expect, test } from 'vitest'
import { createTestDatabase, USER_A, SKILL_A, USER_B, type TestDatabase } from '../support/database'

let db: TestDatabase
const quiz = 'a0000000-0000-0000-0000-000000000001'
const coding = 'a0000000-0000-0000-0000-000000000002'
beforeAll(async () => {
    db = await createTestDatabase()
    await db.exec(`insert into auth.users(id) values ('${USER_A}'),('${USER_B}');
    insert into skills(id,user_id,title) values('${SKILL_A}','${USER_A}','Python');
    insert into learning_tasks(id,skill_id,user_id,title,task_type,phase,phase_name,verification_method,unlocked,status)
    values ('${quiz}','${SKILL_A}','${USER_A}','Quiz','quiz',1,'Intro','quiz_score',true,'todo'),
           ('${coding}','${SKILL_A}','${USER_A}','Code','challenge',1,'Intro','challenge_pass',true,'todo');`)
})
afterAll(() => db.close())
function store(id: string, kind: string, items: unknown[], user = USER_A) {
    return db.asService(() =>
        db.one<{ result: { id: string; questions: { id: string }[] } }>(
            `select store_assessment('${user}','${SKILL_A}','${id}','${kind}','Loops','Easy','Loops','Count',
        '${JSON.stringify(items)}') result`,
        ),
    )
}
const items = Array.from({ length: 5 }, (_, i) => ({
    question: 'Q' + i,
    options: ['a', 'b', 'c', 'd'],
    correct_answer: 0,
    explanation: 'a',
}))
const status = (id: string) => db.one(`select status from learning_tasks where id='${id}'`)

test('rejects mismatched owner, wrong task kind and partial question inserts', async () => {
    await expect(store(quiz, 'quiz', items, USER_B)).rejects.toThrow()
    await expect(store(coding, 'quiz', items)).rejects.toThrow()
    await expect(store(quiz, 'quiz', [items[0], {}])).rejects.toThrow()
    expect(await db.rows('select * from quizzes')).toHaveLength(0)
})
test('only a passing linked quiz completes the quiz task', async () => {
    for (const score of [0, 3, 4]) {
        const { result } = await store(quiz, 'quiz', items)
        expect(result.questions[0]).not.toHaveProperty('correct_answer')
        for (const [i, q] of result.questions.entries()) {
            await db.as(USER_A, () => db.exec(`select answer_quiz_question('${q.id}',${i < score ? 0 : 1})`))
        }
        expect(await status(quiz)).toEqual({ status: score >= 4 ? 'done' : 'todo' })
        if (!score)
            expect(
                await db.as(USER_A, () => db.one(`select skill_summary('${SKILL_A}')->'combined_avg_score' n`)),
            ).toEqual({ n: 0 })
    }
    expect(await status(coding)).toEqual({ status: 'todo' })
})
test('coding task requires a passing submission', async () => {
    const { result } = await store(coding, 'challenge', [{ input: 'a', expected_output: 'b', is_hidden: false }])
    for (const verdict of ['failed', 'passed']) {
        await db.asService(() =>
            db.exec(`insert into code_submissions(user_id,question_id,code,status,passed_tests,total_tests)
          values('${USER_A}','${result.id}','x','${verdict}',${verdict === 'passed' ? 1 : 0},1)`),
        )
        expect(await status(coding)).toEqual({ status: verdict === 'passed' ? 'done' : 'todo' })
    }
})

test('aggregates performance per owner and topic without leaking missed questions', async () => {
    const sql = `select topic,attempts,mastery::float,cardinality(missed) mistakes from topic_results('${SKILL_A}')`
    expect(await db.as(USER_A, () => db.rows(sql))).toEqual([
        { topic: 'Loops', attempts: 4, mastery: 0.6, mistakes: 3 },
    ])
    expect(await db.as(USER_B, () => db.rows(sql))).toEqual([])
})
test('passing the previous phase unlocks the next assessment', async () => {
    await db.exec(`update learning_tasks set phase=2,status='todo' where id='${coding}';
        update learning_tasks set status='todo' where id='${quiz}'`)
    const unlocked = () => db.one(`select unlocked from learning_tasks where id='${coding}'`)
    expect(await unlocked()).toEqual({ unlocked: false })
    await expect(
        store(coding, 'challenge', [{ input: 'a', expected_output: 'b', is_hidden: false }]),
    ).rejects.toThrow()
    await db.exec(`update learning_tasks set status='done' where id='${quiz}'`)
    expect(await unlocked()).toEqual({ unlocked: true })
})

test('manual completion cannot replace grading', async () => {
    const changed = await db.as(USER_A, () =>
        db.rows(`update learning_tasks set status='done' where id='${coding}' returning id`),
    )
    expect(changed).toEqual([])
})
