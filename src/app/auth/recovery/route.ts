import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'

// Exchange the one-time PKCE code on the same origin as the reset request.
// Never put a session or recovery code in the destination URL.
export async function GET(request: Request) {
    const { origin, searchParams } = new URL(request.url)
    const code = searchParams.get('code')
    let destination = '/login?error=recovery'
    if (code) {
        const supabase = await createClient()
        const { data, error } = await supabase.auth.exchangeCodeForSession(code)
        if (!error && data.session) destination = '/update-password'
    }
    const response = NextResponse.redirect(new URL(destination, origin))
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('Referrer-Policy', 'no-referrer')
    return response
}
