import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import PasswordForm from './password-form'

export default async function UpdatePassword() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) redirect('/login?error=recovery')
    return <PasswordForm />
}
