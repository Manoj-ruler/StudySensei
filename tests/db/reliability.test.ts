import { afterAll, beforeAll, expect, test } from 'vitest'
import { createTestDatabase, embedding, SKILL_A, USER_A, USER_B, type TestDatabase } from '../support/database'

let db: TestDatabase
const skill = SKILL_A
const doc = 'a0000000-0000-0000-0000-0000000000d1'
const question = 'a0000000-0000-0000-0000-0000000000e1'
const owner = (sql: string) => db.as(USER_A, () => db.exec(sql))
beforeAll(async () => {
    db = await createTestDatabase()
    await db.exec(`
        insert into auth.users(id) values ('${USER_A}'),('${USER_B}');
        insert into public.skills(id,user_id,title) values ('${skill}','${USER_A}','Python');
        insert into public.documents(id,user_id,skill_id,filename,storage_path,status)
          values ('${doc}','${USER_A}','${skill}','notes.txt','${USER_A}/${skill}/notes.txt','processing');
    `)
})
afterAll(() => db.close())

test('leases reject stale work and resume at the committed batch', async () => {
    const claim = () =>
        db.asService(() => db.one<{ token: string; start_index: number }>('select * from claim_document()'))
    const first = await claim()
    expect(await claim()).toBeUndefined()
    await db.exec('update document_jobs set available_at=now()')
    const second = await claim()
    const write = (token: string, done: boolean) =>
        db.asService(() =>
            db.one(`
      select checkpoint_document('${doc}','${token}','[{"content":"text","page":1,"vector":${embedding(0)}}]',
      'digest',1,${done}) ok`),
        )
    expect(await write(first.token, false)).toEqual({ ok: false })
    expect(await write(second.token, false)).toEqual({ ok: true })
    const last = await claim()
    expect(last.start_index).toBe(1)
    expect(await write(last.token, true)).toEqual({ ok: true })
    expect(await claim()).toBeUndefined()
    expect(await db.one('select status from documents')).toEqual({ status: 'ready' })
})

test('material sampling reaches the end of large documents and includes short ones', async () => {
    await db.exec(`
      insert into documents(user_id,skill_id,filename,status) values ('${USER_A}','${skill}','other.txt','ready');
      insert into document_chunks(document_id,content,chunk_index)
      select d.id,i::text,i from documents d cross join generate_series(2,501) i where d.id='${doc}' or i=2;`)
    const rows = await db.as(USER_A, () =>
        db.rows(`select filename,content from study_excerpts('${skill}',array(select id from documents),2)`),
    )
    expect(rows).toContainEqual({ filename: 'other.txt', content: '2' })
    expect(rows).toContainEqual({ filename: 'notes.txt', content: '501' })
})

test('invalid replacement rolls back tasks and summary, successful regeneration preserves completion', async () => {
    const plan = (kind: string) =>
        `select save_plan('${skill}','Plan','[{"task_type":"${kind}","title":"Loops","topic":"Loops","phase":1,"phase_name":"Intro","position":1}]')`
    await owner(plan('study'))
    await owner("update learning_tasks set status='done'")
    await expect(owner(plan('invalid'))).rejects.toThrow()
    expect(await db.one('select status from learning_tasks')).toEqual({ status: 'done' })
    await owner(plan('study'))
    expect(await db.one('select status from learning_tasks')).toEqual({ status: 'done' })
    expect(await db.rows('select * from roadmap_history')).toHaveLength(1)
    await expect(db.as(USER_B, () => db.exec(plan('study')))).rejects.toThrow()
})

test('two passing submissions earn one award, and a failed award rolls back the submission', async () => {
    await db.exec(
        `insert into coding_questions(id,skill_id,title,description) values('${question}','${skill}','Sum','Add')`,
    )
    const pass = (id: string) =>
        db.asService(() =>
            db.exec(`insert into code_submissions(user_id,question_id,code,status,passed_tests,total_tests)
        values('${id}','${question}','code','passed',2,2)`),
        )
    await pass(USER_A)
    await pass(USER_A)
    await expect(pass(USER_B)).rejects.toThrow()
    expect(await db.rows('select * from code_submissions')).toHaveLength(2)
    expect(await db.rows('select * from progress_metrics')).toHaveLength(1)
    expect(
        await db.as(USER_A, () => db.one(`select skill_summary('${skill}')->'code_challenges_solved' n`)),
    ).toEqual({ n: 1 })
})

test('cascade queues file removal even after skill and document rows disappear', async () => {
    await owner(`delete from skills where id='${skill}'`)
    expect(await db.asService(() => db.rows('select path from file_cleanup'))).toEqual([
        { path: USER_A + '/' + skill + '/notes.txt' },
    ])
})
