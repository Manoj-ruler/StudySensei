import 'server-only'
import { adminClient } from '@/server/db/admin'
import { createHash } from 'node:crypto'
import { DOCUMENTS_BUCKET, MAX_DOCUMENT_BYTES } from '@/lib/documents'
import { ragConfig } from '@/server/ai/config'
import { chunkPages } from './chunk'
import { embedChunks } from './embeddings'
import { DocumentProcessingError, documentKind, extractDocument } from './extract'

export { DOCUMENTS_BUCKET }

// A lease covers one embedding batch. The scheduler resumes abandoned work.
async function processBatch(id?: string) {
    const db = adminClient()
    const { data, error } = await db.rpc('claim_document', id ? { p_id: id } : {})
    if (error) throw error
    const doc = data?.[0]
    if (!doc) return false
    const lease = { p_id: doc.id, p_token: doc.token }
    try {
        if (doc.attempt > 4) throw new DocumentProcessingError('Processing timed out. Please retry.')
        if (!doc.storage_path?.startsWith(doc.user_id + '/') || doc.storage_path.includes('..')) {
            throw new DocumentProcessingError('Invalid storage path.')
        }
        const kind = documentKind(doc.filename)
        if (!kind) throw new DocumentProcessingError('This file type is not supported.')

        const { data: file, error: downloadError } = await db.storage
            .from(DOCUMENTS_BUCKET)
            .download(doc.storage_path)
        if (downloadError || !file) {
            throw new Error('The stored file could not be downloaded.')
        }
        if (file.size > MAX_DOCUMENT_BYTES) {
            throw new DocumentProcessingError('The file is too large to process.')
        }

        const extracted = await extractDocument(new Uint8Array(await file.arrayBuffer()), kind)
        if (extracted.pages.length === 0) {
            throw new DocumentProcessingError(
                'No text could be extracted. Scanned or image-only documents are not supported.',
            )
        }

        const chunks = await chunkPages(extracted.pages, ragConfig)
        if (chunks.length > ragConfig.maxChunksPerDocument) {
            throw new DocumentProcessingError(
                `The document is too long to process (over ${ragConfig.maxChunksPerDocument} sections).`,
            )
        }

        if (!chunks.length) throw new DocumentProcessingError('No usable text found.')
        const digest = createHash('sha256').update(JSON.stringify(chunks)).digest('hex')
        if (doc.digest && doc.digest !== digest)
            throw new DocumentProcessingError('File changed. Retry processing.')
        const batch = chunks.slice(doc.start_index, doc.start_index + ragConfig.embeddingBatchSize)
        const vectors = await embedChunks(batch.map((chunk) => chunk.content))
        const done = doc.start_index + batch.length >= chunks.length
        const result = await db.rpc('checkpoint_document', {
            ...lease,
            p_digest: digest,
            p_pages: extracted.pageCount,
            p_done: done,
            p_batch: batch.map((chunk, i) => ({
                page: chunk.pageNumber,
                content: chunk.content,
                vector: vectors[i],
            })),
        })
        if (result.error) throw result.error
        return result.data && !done
    } catch (cause) {
        const permanent = cause instanceof DocumentProcessingError
        const { error } = await db.rpc('checkpoint_document', {
            ...lease,
            p_digest: '',
            p_pages: null,
            p_batch: [],
            p_done: false,
            p_failure: permanent ? cause.message : 'Processing interrupted. Please retry.',
            p_retry: !permanent,
        })
        if (error) throw error
        return false
    }
}

export async function ingestDocument(id?: string) {
    const deadline = Date.now() + 155_000
    while (Date.now() < deadline && (await processBatch(id))) {
        // Checkpoint before starting the next batch, even during a long upload.
    }
}

export async function cleanFiles() {
    const db = adminClient()
    const { data, error } = await db.from('file_cleanup').select('path').order('queued_at').limit(50)
    if (error) throw error
    for (const { path } of data) {
        const existing = await db.from('documents').select('id').eq('storage_path', path).limit(1)
        if (existing.error) throw existing.error
        if (!existing.data.length) {
            const removed = await db.storage.from(DOCUMENTS_BUCKET).remove([path])
            if (removed.error) {
                await db.from('file_cleanup').update({ queued_at: new Date().toISOString() }).eq('path', path)
                console.error('Storage cleanup deferred', removed.error.message)
                continue
            }
        }
        const result = await db.from('file_cleanup').delete().eq('path', path)
        if (result.error) throw result.error
    }
}
