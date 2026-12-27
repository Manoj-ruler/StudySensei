# StudySensei rollout and evaluation

## Release checklist

1. Back up the project and test on a staging copy. Pause old writers before the final migration. Install migrations 0008 through 0012 in order on a 0007 database. New projects start at 0000.
2. Set the server secrets listed in env.template. Generate a separate random CRON_SECRET for each environment. Never put it in a public URL.
3. Deploy the matching app. Configure a trusted scheduler to send GET /api/jobs once a minute using the Authorization header shown below. Enable a 300-second function runtime. Check for a 204 response. A 401 indicates missing or mismatched credentials. A green health check confirms configuration presence only.
4. Test with a dedicated staging account. Verify a long upload moves to ready after checkpoint recovery, delete its skill, run the worker and verify the file has disappeared from Storage. Check both queues. No historical orphan is automatically deleted.
5. If rolling back, stop the scheduler and app writers. Restore the pre-release snapshot and matching server version together. Preserve new learner activity for reconciliation before restoring.

```sh
curl --fail --silent --show-error -H "Authorization: Bearer $CRON_SECRET" "$APP_ORIGIN/api/jobs"
```

A single upload gets an immediate background attempt. Each committed embedding batch advances a checkpoint. A crashed worker releases its lease after 310 seconds. A new worker re-extracts the file, verifies its fingerprint and resumes at the next chunk. Transient failures are retried. An invalid file or exhausted daily quota requires a manual retry. The dashboard stops waiting after two minutes. The student can generate the plan from the roadmap page when the documents are ready.

Deleting a skill queues its registered file paths in the same database transaction. The worker removes up to 50 files per invocation and retains failed removals for retry. Check the queues from an administrative SQL console.

```sql
select count(*) pending, min(available_at) earliest, max(attempts) attempts from public.document_jobs;
select count(*) pending, min(queued_at) oldest from public.file_cleanup;
```

## Learning rules

Each completed quiz contributes its score fraction. Each distinct graded coding problem contributes one observation, successful if ever solved. The latest five observations per topic determine the mean. Topics come from roadmap tasks or the skill title for general practice. This heuristic does not certify subject mastery.

| Mean | Next level | Review after |
| --- | --- | --- |
| Below 60% | Easy | 1 day |
| 60% to below 80% | Medium | 3 days |
| At least 80% | Hard | 7 days |

Linked assessments always follow their task. General practice chooses the weakest due topic, then the weakest available. A first quiz defaults to medium. Auto coding starts easy. Learners can override coding difficulty. Assessment tasks unlock after earlier phase assessments pass. Regeneration archives the prior tasks and preserves completion for matching task type, title and topic. A renamed task may need to be completed again.

## Reproducible checks

- Run `npm run evaluate` offline. Eight original facts and synthetic vectors check ranking, context and scoring. Synthetic replies are scripted. The separate ingestion exercise sends duplicate starts for eight files through a local PostgreSQL runtime with simulated Storage and embeddings. Its timings do not measure hosted capacity.
- Run `EVALUATE_GEMINI=1 npm run evaluate` with GOOGLE_API_KEY exported for a billable model check. The corpus stays in embedded PostgreSQL. The test prints model answers, recall, mean reciprocal rank, expected numeric answer presence and whether the expected source alone was cited. At least six of eight cases must meet each threshold. Inspect every claim against the cited text, including extra claims and contradictions. Number matching alone cannot establish factual support.
- Set INPUT_USD_PER_MILLION and OUTPUT_USD_PER_MILLION to the actual contracted Gemini token rates for an estimate of chat spend per benchmark question. This excludes embeddings, retries, storage and execution charges. Record full pilot cost as the incremental provider spend across Gemini, hosting, Storage and the sandbox divided by unique active students for the same period. Report no estimate if usage or prices are unavailable.
- With a disposable staging project and confirmed test account, export E2E_EMAIL, E2E_PASSWORD and E2E_LEARNING=1. Run `npm run test:e2e`. This uploads original notes, checks both grounding flags, answers the linked quiz, checks analytics and deletes the temporary skill. The model and hosting providers may charge for this run. Use RUN_LIVE_TESTS=1 separately to opt into real Judge0 execution.

## Controlled student pilot

Use an opt-in group and non-sensitive course material after staging passes. Assign equivalent topics to generic and adaptive practice in counterbalanced order. Use a common pre-test, unseen post-test and delayed retention check. Track completed sessions, failed uploads, grading disputes, latency and cost per active student. Have two reviewers independently check a sample of answers against source pages. Report disagreements, sample size and withdrawals. Pause the pilot for any cross-account data exposure, lost progress, or repeated grading errors. Keep the pilot results separate from automated checks.
