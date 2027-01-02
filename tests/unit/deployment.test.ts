import { NextRequest } from 'next/server'
import { afterEach, expect, test, vi } from 'vitest'
import { publicSupabaseConfig } from '@/utils/supabase/config'
import { proxy } from '@/proxy'
import { GET as health } from '@/app/api/health/route'

afterEach(() => vi.unstubAllEnvs())

test.each([
    [undefined, undefined],
    ['https://example.supabase.co', ''],
    ['  ', 'public-key'],
    ['invalid-url', 'public-key'],
    ['ftp://example.com', 'public-key'],
])('incomplete or invalid public configuration keeps protected routes unavailable (%s)', async (url, key) => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', key)
    expect(publicSupabaseConfig()).toBeNull()
    for (const path of ['/', '/api/health']) {
        expect((await proxy(new NextRequest('https://app.test' + path))).headers.get('x-middleware-next')).toBe('1')
    }
    for (const path of ['/login', '/dashboard', '/skills/123', '/api/quiz/generate']) {
        const response = await proxy(new NextRequest('https://app.test' + path))
        expect(response.status).toBe(503)
        expect(response.headers.get('cache-control')).toBe('no-store')
    }
    const response = health()
    expect(response.status).toBe(503)
    expect((await response.json()).status).toBe('misconfigured')
})

test('a valid deployment reports configuration presence without disclosing keys', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-public-key')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-private-key')
    vi.stubEnv('GOOGLE_API_KEY', 'test-model-key')
    vi.stubEnv('SANDBOX_PROVIDER', 'judge0')
    const response = health()
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('test-')
})
