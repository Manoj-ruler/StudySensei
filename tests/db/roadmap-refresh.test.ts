import { expect, it } from 'vitest'
import { createTestDatabase, SKILL_A, USER_A, USER_B } from '../support/database'

it('refreshes only owned roadmaps atomically and keeps progress, IDs and custom tasks', async () => {
    const db = await createTestDatabase()
    try {
        await db.exec(`
          insert into auth.users (id) values ('${USER_A}'), ('${USER_B}');
          insert into public.skills(id,user_id,title) values ('${SKILL_A}','${USER_A}','Lists');
        `)
        const refresh = (user: string, names: string[]) => {
            const rows = names.map((title, i) => ({ title, position: i+1, task_type: title ? 'study' : 'bad', phase: 1, phase_name: 'Basics' }))
            return db.as(user, () => db.exec(`select public.refresh_study_roadmap('${SKILL_A}','Plan','${JSON.stringify(rows)}')`))
        }
        await refresh(USER_A, ['Index','Slice','Old','Manual'])
        await db.exec(`update learning_tasks set status='done',progress_percentage=100 where title='Index';
            update learning_tasks set status='in-progress',progress_percentage=30 where title='Slice';
            update learning_tasks set auto_generated=false where title='Manual';`)
        const read = () => db.rows<{id:string,title:string,status:string}>(`select id,title,status from learning_tasks order by title`)
        const before = await read()
        await expect(refresh(USER_B,['Unauthorized'])).rejects.toThrow()
        await expect(refresh(USER_A,['New',''])).rejects.toThrow()
        expect(await read()).toEqual(before)
        await refresh(USER_A,['index','Loop'])
        await refresh(USER_A,['index','Loop'])
        const after = await read()
        expect(after.map(t=>t.title)).toEqual(['Index','Loop','Manual','Slice'])
        expect(after).toEqual(expect.arrayContaining(before.filter(t=>t.title !== 'Old')))
    } finally { await db.close() }
})
