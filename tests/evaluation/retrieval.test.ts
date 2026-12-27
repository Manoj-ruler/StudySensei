import { test, expect } from 'vitest'
import { Document } from '@langchain/core/documents'
import { createTestDatabase, USER_A, SKILL_A } from '../support/database'
import { corpus } from './corpus'
import { buildContext, citedIndexes } from '@/server/mentor/context'
import { mentorPrompt, modeInstructions } from '@/server/mentor/prompts'
import { chatModel } from '@/server/ai/models'
import { ragConfig } from '@/server/ai/config'
import { embedChunks, queryEmbeddings } from '@/server/rag/embeddings'

const live = process.env.EVALUATE_GEMINI === '1'
const fixtureVector = (i: number) => Array.from({ length: 768 }, (_, j) => Number(i === j))
const doc = 'a0000000-0000-0000-0000-0000000000d1'

test('retrieval, expected reference and numeric answer checks', async () => {
    const db = await createTestDatabase()
    try {
        const vectors = live ? await embedChunks(corpus.map((c) => c[0])) : corpus.map((_, i) => fixtureVector(i))
        await db.exec(`insert into auth.users(id) values ('${USER_A}');
          insert into skills(id,user_id,title) values ('${SKILL_A}','${USER_A}','Systems');
          insert into documents(id,skill_id,user_id,filename,status) values ('${doc}','${SKILL_A}','${USER_A}','lab.txt','ready');`)
        for (const [i, [text]] of corpus.entries()) {
            await db.exec(`insert into document_chunks(document_id,chunk_index,content,embedding)
              values ('${doc}',${i},'${text.replaceAll("'", "''")}','${JSON.stringify(vectors[i])}')`)
        }
        let hits = 0,
            reciprocal = 0,
            exact = 0,
            cited = 0,
            input = 0,
            output = 0
        for (const [i, [, question, key]] of corpus.entries()) {
            const query = live ? await queryEmbeddings().embedQuery(question) : fixtureVector(i)
            const search = (k: number, min: number) =>
                db.as(USER_A, () =>
                    db.rows<{ chunk_index: number; content: string; similarity: number }>(
                        `select chunk_index,content,similarity from match_chunks('${JSON.stringify(query)}','${SKILL_A}',${k},${min})`,
                    ),
                )
            let rows = await search(ragConfig.topK, ragConfig.minSimilarity)
            if (!rows.length) rows = await search(ragConfig.fallbackTopK, ragConfig.fallbackMinSimilarity)
            const rank = rows.findIndex((r) => r.chunk_index === i) + 1
            if (rank) {
                hits++
                reciprocal += 1 / rank
            }
            const { context } = buildContext(
                rows.map(
                    (r) =>
                        new Document({
                            pageContent: r.content,
                            metadata: {
                                chunkId: String(r.chunk_index),
                                documentId: doc,
                                filename: 'lab.txt',
                                pageNumber: 1,
                                chunkIndex: r.chunk_index,
                                similarity: r.similarity,
                            },
                        }),
                ),
            )
            let answer = key + ' [1]'
            if (live) {
                const response = await mentorPrompt
                    .pipe(chatModel({ temperature: 0, maxOutputTokens: 512 }))
                    .invoke({
                        skill_title: 'Systems lab',
                        skill_description: '',
                        mode_instructions: modeInstructions('explain'),
                        context,
                        history: [],
                        question,
                    })
                answer = response.text
                input += response.usage_metadata?.input_tokens ?? 0
                output += response.usage_metadata?.output_tokens ?? 0
                console.log({ question, key, answer, rank })
            }
            const refs = citedIndexes(answer)
            if (refs.size === 1 && refs.has(rank) && rank > 0) cited++
            if (
                answer
                    .replace(/\[[\d, ]+\]/g, '')
                    .match(/\d+/g)
                    ?.includes(key)
            )
                exact++
        }
        const n = corpus.length
        const inPrice = Number(process.env.INPUT_USD_PER_MILLION)
        const outPrice = Number(process.env.OUTPUT_USD_PER_MILLION)
        const cost = (input * inPrice + output * outPrice) / 1e6
        console.log({
            mode: live ? 'Gemini' : 'synthetic plumbing only',
            n,
            recall: hits / n,
            mrr: reciprocal / n,
            expectedSourceOnly: cited / n,
            expectedNumberPresent: exact / n,
            input,
            output,
            chatUsdPerQuestion: live && input && Number.isFinite(cost) ? cost / n : null,
        })
        expect(hits).toBeGreaterThanOrEqual(live ? 6 : n)
        expect(cited).toBeGreaterThanOrEqual(live ? 6 : n)
        expect(exact).toBeGreaterThanOrEqual(live ? 6 : n)
    } finally {
        await db.close()
    }
}, 600_000)
