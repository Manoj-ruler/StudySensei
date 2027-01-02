// Keep explicit NEXT_PUBLIC references so Next can inline them in browser bundles.
export function publicSupabaseConfig() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
    if (!url || !key) return null
    try {
        const parsed = new URL(url)
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null
        return { url, key }
    } catch {
        return null
    }
}
