import { expect, test } from "@playwright/test"

test('the sign-in action fits a narrow phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 })
    await page.goto('/')
    const start = page.getByRole('navigation').getByRole('button', { name: 'Get Started', exact: true })
    await expect(start).toBeInViewport({ ratio: 1 })
    await start.click()
    await expect(page).toHaveURL(/\/login$/)
})
