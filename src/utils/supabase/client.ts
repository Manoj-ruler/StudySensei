import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '@/server/db/database.types'
import { publicSupabaseConfig } from './config'

export function createClient() {
    const config = publicSupabaseConfig()
    if (!config) throw new Error('Supabase public configuration is unavailable.')
    return createBrowserClient<Database>(config.url, config.key)
}
