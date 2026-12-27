import { expect, test } from '@playwright/test'

/**
 * The signed-in journey: sign in, create a skill, see its pages, delete it.
 *
 * Needs a dedicated test account (email + password, already confirmed):
 *   E2E_EMAIL=... E2E_PASSWORD=... npm run test:e2e
 *
 * It creates one skill and deletes it again. It does not call the model: the
 * upload prompt is dismissed, so no roadmap is generated.
 */
const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

test.describe('signed in', () => {
    test.skip(!email || !password, 'Set E2E_EMAIL and E2E_PASSWORD to run the signed-in tests.')

    const skillTitle = `E2E skill ${Date.now()}`

    test.beforeEach(async ({ page }) => {
        await page.goto('/login?next=/dashboard')
        await page.getByPlaceholder('e-mail').fill(email!)
        await page.getByPlaceholder('password', { exact: true }).fill(password!)
        await page.locator('form').getByRole('button', { name: 'Sign in' }).click()
        await expect(page).toHaveURL(/\/dashboard/)
        await expect(page.getByRole('heading', { name: 'Your Learning Dashboard' })).toBeVisible()
    })

    test('create a skill, open its pages, then delete it', async ({ page }) => {
        // Create
        await page.getByRole('button', { name: 'Create Skill' }).click()
        await page.getByPlaceholder('e.g. Quantum Physics').fill(skillTitle)
        await page.getByRole('button', { name: 'Create Path' }).click()

        // Dismiss the upload prompt without generating a roadmap.
        await expect(page.getByRole('heading', { name: 'Upload Learning Materials?' })).toBeVisible()
        await page.getByRole('button', { name: 'Close' }).click()
        await expect(page).toHaveURL(/\/dashboard/)

        const card = page.locator('.group', { has: page.getByRole('heading', { name: skillTitle }) })
        await expect(card).toBeVisible()

        // Roadmap page: empty state for a new skill.
        await card.getByRole('link', { name: /Roadmap/ }).click()
        await expect(page.getByRole('heading', { name: skillTitle })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'No Roadmap Yet' })).toBeVisible()

        // Quiz page: nothing is generated until asked.
        await page.goto(page.url().replace('/roadmap', '/quiz'))
        await expect(page.getByRole('button', { name: 'Start Quiz' })).toBeVisible()

        // Coding page: editor loads with starter code and nothing to run yet.
        await page.goto(page.url().replace('/quiz', '/coding'))
        await expect(page.getByRole('heading', { name: 'No Active Challenge' })).toBeVisible()
        await expect(page.locator('.monaco-editor').first()).toBeVisible()
        await expect(page.getByRole('button', { name: 'Run Code' })).toBeDisabled()

        // Chat page: loads with the document library.
        await page.goto(page.url().replace('/coding', ''))
        await expect(page.getByPlaceholder('Type your message...')).toBeVisible()
        await expect(page.getByText('No documents uploaded')).toBeVisible()

        // Delete
        await page.goto('/dashboard')
        await page.getByRole('button', { name: `Delete skill ${skillTitle}` }).click()
        await expect(page.getByText(`Are you sure you want to delete ${skillTitle}?`)).toBeVisible()
        await page.getByRole('button', { name: 'Delete', exact: true }).click()
        await expect(page.getByText('Skill Deleted Successfully')).toBeVisible()
        await expect(page.getByRole('heading', { name: skillTitle })).toHaveCount(0)
    })

    test("another user's skill id shows nothing and exposes nothing", async ({ page, request }) => {
        const unknown = '00000000-0000-0000-0000-000000000000'
        const analytics = await page.request.get(`/api/analytics/skill/${unknown}`)
        expect(analytics.status()).toBe(404)
        // A fresh, signed-out context is still refused outright.
        expect((await request.get(`/api/analytics/skill/${unknown}`)).status()).toBe(401)
    })

    test('use uploaded notes for a roadmap, take a linked quiz and review progress', async ({ page }) => {
        test.skip(process.env.E2E_LEARNING !== '1', 'Opt in only on staging with real model access.')
        test.setTimeout(300_000)
        const title = 'Python loop practice ' + Date.now()
        await page.getByRole('button', { name: 'Create Skill' }).click()
        await page.getByPlaceholder('e.g. Quantum Physics').fill(title)
        await page.getByRole('button', { name: 'Create Path' }).click()
        await expect(page.getByRole('heading', { name: 'Upload Learning Materials?' })).toBeVisible()
        try {
            const plan = page.waitForResponse(r => r.url().endsWith('/api/roadmap/generate'), { timeout: 185_000 })
            await page.locator('input[type=file]').setInputFiles({
                name: 'loops.txt', mimeType: 'text/plain',
                buffer: Buffer.from('Python for loops visit each item in a sequence. Range excludes its upper bound. Break exits the loop. Continue skips to the next iteration. A while loop repeats while its condition is true.'),
            })
            expect(await (await plan).json()).toMatchObject({ grounded: true })
            await page.waitForURL('**/roadmap')
            const analytics = page.url().replace('/roadmap', '/analytics')
            await page.getByRole('link', { name: 'Take a quiz' }).first().click()
            await expect(page).toHaveURL(/quiz\?task=/)
            const generation = page.waitForResponse(r => r.url().endsWith('/api/quiz/generate'), { timeout: 75_000 })
            await page.getByRole('button', { name: 'Start Quiz' }).click()
            const quiz = await (await generation).json()
            expect(quiz.grounded).toBe(true)
            expect(quiz.questions.length).toBeGreaterThan(0)
            for (const question of quiz.questions) {
                await page.getByRole('button', { name: question.options[0], exact: true }).first().click()
                await page.getByRole('button', { name: /Next Question|Finish Quiz/ }).click()
            }
            await expect(page.getByRole('heading', { name: 'Quiz Completed!' })).toBeVisible()
            await page.goto(analytics)
            await expect(page.getByText('What to practise next')).toBeVisible()
        } finally {
            await page.goto('/dashboard')
            await page.getByRole('button', { name: 'Delete skill ' + title, exact: true }).click()
            await page.getByRole('button', { name: 'Delete', exact: true }).click()
            await expect(page.getByText('Skill Deleted Successfully')).toBeVisible()
        }
    })
})
