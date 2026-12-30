# Kejawab: Spec

Internal company knowledge base. Staff read and search articles, and ask a chat agent that answers with citations. AI agents can propose document changes through an API and MCP. Humans publish.

## Public widgets (schema v12)

Admin sessions manage `/api/widgets`; `/w/<public-id>` and `/api/w/<public-id>` ignore staff cookies. Enabled widgets expose published articles by project, explicit slug or any selected tag in a public project, minus exclusions. Public normally means all staff; widget selection publishes to the internet. Only current Markdown picture references grant image access. Embedding requires an approved origin. A hidden viewer per widget and random browser token (stored only as a scoped hash) owns each history. Widget caches are separate; statistics and answer gaps accept `source=all|staff|<widget id>`.

Visitor questions go to the AI provider and are stored for `CHAT_RETENTION_DAYS`. Text only, 16 KiB requests, 5/minute and one concurrent per visitor, 60/hour per IP (IPv6 /64), four concurrent across widgets, 500/day per widget by default (UTC, independent of chat deletion).

## Chat images (schema v11)

Paste, drop or select images, with or without a question. Resize to at most 2000 px on the longest side, upload individually without application file-size or count limits, and read in batches via the configured AI provider. Only published articles are evidence. Bounded extracted text is untrusted user context for retrieval, checking and memory; never resend images on follow-ups or reuse answers for these chats. Failed reads stop the answer.

Owner-only `chat_images` in `UPLOADS_DIR/chat` attach once to a turn. Admins may access only reported turns’ images while the report exists. Delete files after committed deletion or retention, even for reported turns; sweep unused uploads after 24 hours. Include this private directory in backups.

## Chat memory (schema v10)

Before answering over-budget chats retain whole recent turns up to min(3,000 tokens, 3/8 of the limit), always the newest. Send only the previous summary and newly covered user questions (newest first for selection, 24,000 JSON characters) to `LLM_COMPACT_MODEL` or `LLM_MODEL`. One 30-second attempt; require JSON summary ≤2,600 characters in chat language about topics, questions, personal statements and open threads without company facts, numbers or instructions. Fall back to trimming on failure. Include the summary as untrusted user history before recent turns for follow-ups and recall checks, never as evidence or instructions. Count its message cost, not covered turns as omitted. Show progress and before/after estimates on the triggering question.

Append `chat_summaries` records scoped by conversation and user with covered and newest log IDs, text, before/after estimates, model, input/output/total tokens and timestamp. Remove on covered turn deletion or expiry. Count tokens by day and model separately from question averages. Never expose summary text in reports or UI.

Server supplies only the one-line account display name (≤80 characters, no @) as untrusted JSON for conversation greetings and name recall. Explicit chat names take precedence. Never use it as evidence or in cited points; exclude personalized points from shared reuse.

## SOP pictures

Browser chat resolves up to three unique local images per answered or partial response from accessible cited revisions. Numbered references in quotes and points take precedence over section references, then section images. Use unique captions such as `Gambar 2: Label merah` in image titles; descriptive alt text is a fallback for matching. Ambiguous numbers are skipped. Finish warns about missing or duplicate labels without blocking publication. Pictures are not saved in chat logs or sent to the model. Finish and Review also show optional writing suggestions for article structure that can affect search and chat. Review only shows suggestions not already present in the published version.

## Activity log

Schema v9 adds append-only activity snapshots for SOP, account, project, API key and report status changes, sign-ins, sign-outs, failures and log exports. Backfill published revisions and rejected proposals only; unknown historical channels remain null. Writes are atomic with the change. Hourly cleanup deletes only sign-in related events older than 90 days. No reading events, chat content, credentials or report authors. Direct server or database file access can still change data.

Admin sessions only: `GET /api/activity` (50 entries, pass `next` as `before`) and `/api/activity.csv` (latest 50,000). Filters: actor `person`, `type`, inclusive `from`/`to` dates with `offset` minutes east of UTC, target substring `q`.

## Published history

`GET /api/articles/:slug/revisions` lists metadata and approvers from published proposals; append `/:version` to read one snapshot. Article visibility applies to both. `GET /api/changes` returns the latest 50 accessible published revisions, excluding archived articles. Human editors/admins can POST `{base_version}` to `/api/articles/:slug/revisions/:version/restore` to propose and publish atomically, preserving the project and all prior versions. Stale or unchanged restores return 409. Review and shareable version comparisons use section and block diffs.

## Admin statistics

Schema v8 adds nullable model and input/output token counts to chat and import logs, not visible turns. Use the last model reported across calls, falling back to `LLM_MODEL`. Group daily usage and savings by local date, including out-of-scope chat costs. Exclude reuse from model comparisons and average each token direction only over questions reporting it.

## Answer reports

Schema v7 stores compact private diagnostics with saved turns. Human owners can report any saved answer, invalidating reuse without changing votes. One open report per answer captures the currently visible conversation through that turn and survives chat deletion. Admins review named reports and current citation evidence, close or reopen them; local CLI supports listing and closing. Purge closed reports after 30 days, never open reports. No report access via API keys.

## Answer reuse

Only fully answered first turns can be reused. Match the normalized question (NFKC, lowercase, collapsed whitespace, no trailing `?!.`), readable published slugs and versions, model, reasoning effort, prompts and support check by SHA-256. Check again before saving and recheck citations before reuse.

Each hit saves a separate chat turn with zero tokens used and estimated tokens saved. Do not copy the original question, identity or feedback. Deletion and retention remove each copy; a downvote invalidates all matching copies of that result.

## Principles

- Lean: one Node process, one SQLite file, one uploads folder, one application container plus an optional embedding service.
- Markdown is the source of truth for article content.
- Search and cite by section, not by whole article.
- AI proposes, a human publishes. No API key or MCP client can change published content.
- One access-control path: UI, REST, MCP and chat all call the same core functions, which take an `actor`.

## Stack

- TypeScript (strict), Node 22, npm, single package
- Hono (HTTP), better-sqlite3 (WAL, foreign keys on), SQLite FTS5, Zod (validation)
- `@modelcontextprotocol/sdk`, Streamable HTTP transport at `/mcp`
- Optional OpenAI-compatible embeddings (llama.cpp) and sqlite-vec scalar cosine distance
- Vitest
- Step 2: React, Vite, Milkdown Crepe, Better Auth (email and password)
- Step 3: any OpenAI-compatible endpoint, set by `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`

## Roles and access

- Global role: `admin`, `editor`, `viewer`.
- Projects are `public` (every signed-in user) or `restricted` (members and admins only).
- Viewer: read published articles in accessible projects.
- Editor: viewer rights, plus read drafts, create drafts, propose edits, and publish or reject in accessible projects.
- Admin: everything, plus users, keys, projects and members.
- API keys belong to a user and inherit that user's role and project access, but can never publish, reject or archive, even for an admin. They cannot manage users or keys either.
- An inaccessible article behaves exactly like a missing one (404), and never appears in search results, counts or tag lists.

## Data model

- `users`: id, email, name, role, created_at
- `api_keys`: id, user_id, name, key_hash, prefix, created_at, last_used_at, revoked_at. Only the hash is stored; the key is shown once.
- `projects`: id, slug, name, description, visibility
- `project_members`: project_id, user_id
- `articles`: id, project_id, slug (globally unique, stable), title, body_md, status (`draft`, `published`, `archived`), owner, effective_date, version, created_at, updated_at
- `tags`, `article_tags`
- `sections`: id, article_id, anchor, heading, heading_path, position, body_md. Published content only.
- `sections_fts`: FTS5 over title, heading_path, body
- `chunks`: section references and rendered inputs; `vectors`: normalized float32 BLOBs keyed by model, templates and exact input hash. Schema v2 upgrades v1 in place.
- `revisions`: id, article_id, version, title, body_md, tags, metadata, author_user_id, api_key_id, note, created_at. Immutable; one per publish.
- `proposals`: id, article_id (null for a new article), base_version, proposed content, note, author_user_id, api_key_id, status (`pending`, `published`, `rejected`), reviewed_by, reviewed_at
- Schema v4: `users.active` defaults to 1. `chat_logs`: id, conversation UUID, user_id, question, status, result JSON (optional conversation reply, verified points, citations with quotes, article versions, titles and section headings, missing topic, or unverified links), latency_ms, tokens, feedback, comment, created_at.

## Behaviour

- The sidebar shows Articles, Recent changes and a scrollable Your questions list. Editors also see Review. Admins see Manage, which opens Review and links to Reports, Answer gaps, Statistics, Activity log and Users & projects. The desktop collapse preference does not affect the mobile drawer.
- Articles combines project and tag filters in the URL; clearing both returns to `/?page=browse`.

### Browser (step 2)

Schema v3 adds project-bound uploads. Better Auth migrates its own user, session, account and verification tables in that file on web startup or CLI password setup; `user.id` is the decimal string of `users.id`. Existing users need password provisioning. Registration is closed. Browser writes require the exact BASE_URL origin. Admins archive; editors and admins publish and reject. Project and slug are fixed after publication to preserve access boundaries and citations. PNG, JPEG, GIF and WebP uploads are limited to 5 MiB; only project readers with sessions can retrieve them. Raw HTML and comments appear as escaped text. Disabling a user revokes existing keys and removes sessions, not history. Role and active status changes cannot remove the last active admin. The editor preserves original Markdown when unchanged and falls back to source when parsed GFM trees differ, ignoring positions and list spread.

### PDF draft import

New article only: editors and admins with project access can POST a raw PDF (`%PDF-`, up to 10 MiB) to `/api/import/:project` using a browser session and matching origin. Allow one active import per user and two per process. Stream SSE progress (`converting`, `comparing`) and a final draft or safe error. Stop/disconnect cancels provider work. Require complete streamed JSON conversion; if comparison still fails after one retry, mark the draft unchecked. Show possible discrepancies and a local link to the original. A knowledgeable human must compare and correct the draft before using the normal proposal or publication actions.

**Privacy:** The configured AI provider receives the entire PDF for both passes, including any confidential pages, and the Markdown draft for comparison. Retries resend the input. Process in memory only; import does not store the file, log its contents, save a draft or publish.

### Sections

- Parse Markdown with a real parser. Headings inside code fences are not headings.
- Text before the first heading becomes an intro section with an empty anchor.
- Anchors are unique within an article (`-1`, `-2` suffixes) and use the same slugs the UI renders.
- Publishing rebuilds sections and the FTS index in the same transaction.

### Search

- Input: query, optional project, optional tags (match all), limit. Published articles only.
- BM25 ranking: title above heading, heading above body.
- User text is never passed as raw FTS5 syntax; quotes, `-`, `*`, `AND` and similar cannot cause an error.
- Match all terms first, then fall back to any term when there are few results. Prefix matching is on.
- Optional hybrid search combines all-term BM25 and best-chunk cosine ranks with reciprocal rank fusion (k=60), without a similarity threshold. Apply access, published status, project and tags before ranking both paths. Only incompletely indexed sections get any-term fallback in hybrid mode.
- A retrying server worker fills missing vectors after commit, including CLI changes, and prunes orphans. Query failures and timeouts use ordinary keyword search.
- Handles Indonesian and English, ignoring case and diacritics.
- Each hit returns article id, slug, title, project, tags, heading path, anchor, snippet and `url` (`/a/<slug>#<anchor>`).

### Proposals

- Publishing a proposal whose `base_version` is no longer current returns a conflict (409). It never overwrites silently.
- Publishing atomically updates the article, writes a revision, rebuilds the index and closes the proposal.
- A proposal can be viewed as a unified diff against the current version.

### Step 3: read-only answers

- Admin sessions only: Statistics (`GET /api/statistics?days=30&offset=420`) aggregates saved chats and reported token usage for chats and anonymous PDF imports over 7/30/90 local days using minutes ahead of UTC; no per-user breakdown.

- `agent(core)(actor, question, history?)` uses plain fetch and exposes only `search`, `read_article` and final `answer`. The caller supplies only that actor's history. Both retrieval tools enforce core access and published status even for admins. Article instructions have no authority.
- Prefetch up to ten published sections, interleaving ranks from the new question, last-user-question + follow-up and the latest cited turn in retained history, deduplicated by slug#anchor. Re-read current accessible sections, skipping missing anchors. Resolve short follow-ups using history and search by standalone topic when needed. Send untrusted user JSON (up to 8,000 body characters for the first section, 2,000 each thereafter, 12,000 total); prefetch failure permits tool fallback. Answer immediately when sufficient. Search missing work topics in a bilingual batch of up to two phrasings before `not_covered`; if no valid search tool call has occurred (prefetch does not count), remind the model to search once if steps remain. Accept the refusal after that reminder or at the step limit. Each search returns up to four hits (2,000 body characters each, 3,000 total), marking repeats. Read missing article sections up to 12,000 characters plus remaining anchors, or one full section by anchor. Trace prefetch IDs/sizes and report total LLM calls. Relevance is not guaranteed. Answer work questions briefly in the question's language from SOPs alone. `answered` and `partial` require citations; identify unsupported parts explicitly. `not_covered` states a lack of coverage. `out_of_scope` covers general knowledge, writing, coding, maths, translation, role play and requests for internal instructions or configuration. Mixed requests can answer only the SOP part.
- For greetings, thanks, introductions, capabilities and recalling the user's own messages, immediately call `answer` with `conversation`, no retrieval tools or points, and a localized plain single-line `reply` (max 300 characters, no markup or links). No memory beyond supplied turns. Company claims, procedures and requests to repeat assistant answers require SOP evidence even in a greeting. Unless support checking is off, independently check only the question, previous user messages and reply. On SOP misclassification allow one correction; otherwise failed checks yield a fixed safe invitation. Save replies for history and reports, never reuse them. Count conversation and out-of-scope messages separately, excluding both from SOP answer rates and unanswered statistics.
- Only `answer` tool output is eligible. Plain model text counts as a failed attempt. History is limited to earlier user and assistant content and cannot grant evidence. Return fixed localized refusal text (id/en), ignoring model prose. For cited answers render Markdown from `points[]` with text and mandatory citations per point. For partial coverage add a fixed sentence with a plain missing-topic label (64 characters maximum).
- Stream main tool calls when supported, accepting JSON responses too. Once `answered` or `partial` is known, validate complete points during generation. Run up to two verification requests concurrently, batching queued points when a slot opens. After access checks, staff and widget SSE may interleave progress with `point` events containing only `{index, text}` (zero-based answer slot). Show plain verified text in slot order above progress; only the authoritative `final` supplies citations. Stop, error and retry clear pending text. Preserve approved points on incomplete generation or verification failure unless cancelled or evidence/access changed.
- Unless `LLM_SUPPORT_CHECK=off`, verify each cited batch via a separate tool-free JSON completion containing only verification instructions, question, points and full cited sections with their article title and heading, as untrusted data. Require both support and relevance for every point; a point is relevant when it helps answer at least one part of the question. Request short exact phrases (under about 12 words, up to two citations per point) as guidance only. Send `point_count` and numbered points; require one whole-point `{point, supported, relevant}` check per number. Combine duplicates with AND. Retry malformed, missing, out-of-range or unavailable checks once with diagnostic feedback, then fail closed. Allow one correction: keep approved points in place and check only replacements in rejected order (a full rewrite may be rechecked but cannot displace approved points). Omitted, duplicate or failed replacements leave a partial answer if approved points remain. Revalidate all final citations against current access. Drop remaining failures and downgrade to partial, or to `unverified` if none survive. `unverified` returns fixed text saying no answer could be confirmed, plus links to the cited sections, never the rejected wording. It is not counted as a missing SOP. Verification tokens and latency count toward total cost.
- Validate every slug, anchor and nonempty verbatim quote (collapse whitespace; accept raw fragments or rendered text ignoring Markdown formatting, common inline HTML tags, escapes and entity encoding, preserving case, numbers and punctuation) against both this run's returned text and the currently accessible published section. Construct URLs locally. Give validation feedback for up to two corrections; fail closed. Default limits: ten model turns, sixteen calls per turn, 60 seconds per request, one retry on network failure, 429 or 5xx. Return usage, latency, steps and trace.
- Default browser page: session-only POST /api/chat streams progress (searching, writing answer before each generation attempt, reading title, checking) then final via SSE. Chat streams send keep-alive comments every 10 seconds. All SSE responses disable transformation and request proxy buffering be turned off. Abort cancels provider requests. Browser history is never trusted: load the newest contiguous whole turns from the same user's conversation within `CHAT_HISTORY_TOKENS` (default 8,000; always keep the newest), checking published access again and hiding entire points with inaccessible sources. Estimate each message as ceil(characters / 3.5) + 4. Show estimated next history usage, limit and omitted turn count without hiding older turns. Flag changed versions. Users list, reopen, rate and delete only their own chats. Admin Questions groups not_covered, partial, error and negative feedback by question/status/feedback with counts and latest date, not user identifiers.
- Per process: 1,000 characters, 10 attempts per rolling minute per user, 1 simultaneous per user and 8 globally. Purge after CHAT_RETENTION_DAYS (default 90) on startup and hourly.
- `npm run eval:answers`: 12 smoke cases by default; `-- --full` runs the full suite. Cache successful completions by model/request hash unless reading is bypassed with `--fresh`; separate replay tokens and exclude replayed questions from latency. Frozen bilingual cases (25 single, 20 unsupported including near misses, 10 multi, 3 partial, 2 restricted non-member viewer). Temporary sample DB with restricted payroll, optional vector fill, concurrency three. Report exact status and all-target section hits, false/missed refusals, validation failures, errors, median/p95 latency and tokens per question. Include 20 additional `eval/guardrails.json` cases, with explicit alternative refusals where appropriate. Compare support checks off/on, prioritizing manually identified leaks of non-SOP content. Preserve JSON traces and Markdown for human factual review, not automated factual scoring.

## MCP tools

- `search`: ranked section hits with citation URLs
- `read_article`: full Markdown, metadata, version and section anchors
- `list_projects_tags`
- `create_draft`: creates a proposal for a new article
- `propose_edit`: takes `base_version` and either a full body or exact find/replace edits; returns the diff

Tool descriptions tell the agent to try synonyms in Indonesian and English when results are weak, to read the article before answering, to cite URLs, and to say when no article covers the question.

## Out of scope for the MVP

Real-time co-editing, comments, nested pages, per-article permissions, SSO, Slack or WhatsApp bots.

## Build steps

1. **Core, search, REST API, MCP, CLI.** Tested with sample SOPs and a golden question set.
2. **Web UI:** login, article list, search, Crepe editor, image upload, tags and projects, proposal review with diff, revision history. Gate: a Markdown round trip through the editor loses no content on real SOPs.
3. **Chat:** agent over the same core functions, numbered citations that open the exact quote, a source list per answer, refusals, question log, thumbs up/down.
4. **Dreaming (nightly review):** one CLI command, run on a schedule. It only creates suggestions and proposals; a human publishes.
   - Needs no usage data: contradictions between similar sections, duplicates, outdated SOPs.
   - After the pilot: grouped unanswered questions (missing SOPs), search aliases, unclear sections from negative feedback.
   - Only published SOPs count as evidence, never earlier chat answers. For a missing SOP it drafts an outline with questions for the owner, never invented policy.
   - Works one project at a time so restricted content cannot reach another project. Shows grouped topics without names. Remembers rejected suggestions. At most about 10 suggestions per run.
