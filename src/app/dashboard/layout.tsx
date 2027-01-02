import { connection } from 'next/server'
import type { ReactNode } from 'react'

// The authenticated dashboard creates a session client. Render it only after
// the request has passed the session and configuration checks in proxy.ts.
export default async function DashboardLayout({ children }: { children: ReactNode }) {
    await connection()
    return children
}
