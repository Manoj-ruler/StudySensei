import { cleanFiles, ingestDocument } from '@/server/rag/ingest'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// Invoke every minute from a trusted scheduler. No session or document IDs accepted.
export async function GET(request: Request) {
    const key = process.env.CRON_SECRET
    if (!key || request.headers.get('authorization') !== 'Bearer ' + key) {
        return new Response(null, { status: 401 })
    }
    await Promise.all([cleanFiles(), ingestDocument()])
    return new Response(null, { status: 204 })
}
