'use client'

import { useState, type FormEvent } from 'react'
import { createClient } from '@/utils/supabase/client'

export default function PasswordForm() {
    const [pending, setPending] = useState(false)
    const [error, setError] = useState('')
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const password = String(fields.get('password') ?? '')
        if (password !== fields.get('confirmation')) return setError('Passwords do not match.')
        setPending(true)
        setError('')
        try {
            const supabase = createClient()
            const { error } = await supabase.auth.updateUser({ password })
            if (error) return setError(error.message)
            window.location.replace('/dashboard')
        } catch {
            setError('Could not update your password. Please try again.')
        } finally {
            setPending(false)
        }
    }
    return (
        <main className="min-h-screen grid place-items-center bg-purple-50 p-4 text-gray-900">
            <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-3xl bg-white p-8 shadow-xl">
                <h1 className="text-2xl font-bold">Set your new password</h1>
                {['password', 'confirmation'].map(name => (
                    <label key={name} className="block">
                        {name === 'password' ? 'New password (at least 8 characters)' : 'Confirm password'}
                        <input name={name} required minLength={8} autoComplete="new-password" type="password"
                            className="mt-2 w-full rounded-xl border border-purple-200 p-3" />
                    </label>
                ))}
                {error && <p role="alert" className="text-red-700">{error}</p>}
                <button disabled={pending} className="w-full rounded-xl bg-purple-600 py-3 text-white">
                    {pending ? 'Updating…' : 'Update password and continue'}
                </button>
            </form>
        </main>
    )
}
