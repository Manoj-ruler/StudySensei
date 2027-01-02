import { createServerClient } from '@supabase/ssr'
import { publicSupabaseConfig } from './config'
import { cookies } from 'next/headers'
import type { Database } from '@/server/db/database.types'

export async function createClient() {
    const cookieStore = await cookies()

    const config = publicSupabaseConfig()
    if (!config) throw new Error('Supabase public configuration is unavailable.')
    return createServerClient<Database>(
        config.url,
        config.key,
        {
            cookies: {
                getAll() {
                    return cookieStore.getAll()
                },
                setAll(cookiesToSet) {
                    try {
                        cookiesToSet.forEach(({ name, value, options }) =>
                            cookieStore.set(name, value, options)
                        )
                    } catch {
                        // Called from a Server Component, where cookies are read-only.
                        // Safe to ignore: the proxy refreshes the session cookies.
                    }
                },
            },
        }
    )
}
