# AI Codebase Assistant — Full Project Context (Mega Prompt)

> Paste this whole file into a new Claude session before asking for changes.
> Last updated: 2026-12-18, after the RAG / security / scaling / UI / DevOps overhaul, streamed Ask AI answers, project sharing, GitHub import, incremental re-indexing, the Overview tab, the code side panel, the command palette, the dependency security upgrades, Deep research answers and the switch from Claude to a free model on Groq.

---

## 1. What the product is

A full-stack web app where a user:

1. Registers / logs in (JWT in an httpOnly cookie).
2. Uploads a codebase as a `.zip` (max 50 MB), or imports a public GitHub repo by link (optionally a branch or tag).
3. Browses it: folder tree, syntax-highlighted viewer, deep links to `?tab=files&file=<path>&lines=<a>-<b>`.
4. **Indexes** it ("Index project") → enables code search and Ask AI. Later updates re-index only files that changed.
5. **Asks the AI** (a free open model on Groq) questions about the code (RAG). Answers cite `path:start-end`; clicking a citation or a file path opens the code in a side panel next to the answer. With the 🔬 Deep toggle the AI does **Deep research**: it searches, greps, lists and reads files with tools over several steps (shown live), then answers; **Quick** mode (the default, since free plans limit requests) answers from one search. Reads the AI's **architecture overview** (Overview tab): Markdown with a rendered Mermaid diagram, written from the README, manifests, entry points and file tree, saved on the project.
6. Runs an **analysis** (language/size summary, saved on the project).
7. Runs a **code-quality check** with a native C++ analyzer (unused variables, long functions, complexity, line metrics).
8. Chats with teammates in a per-project Socket.io room. Messages starting with `@ai` (or sent with the "Ask AI" toggle) are also answered by the AI in the room.

AI answers stream token by token, both in the Ask tab and in chat. Ctrl/⌘+K opens a command palette (projects, tabs, files, actions), `?` lists shortcuts, Alt+1…7 switches tabs.

The owner can share a project by inviting people by email as **editor** or **viewer**. Invitees accept from their dashboard, and the team then shares the project and its chat room.

---

## 2. Architecture

```
React client (Vite :5173) ──HTTP+WS──► Node/Express + Socket.io (:5000) ──HTTP + X-Internal-Token──► Python FastAPI ai-service (:8000)
                                         │  spawn()                                                   keyword search (BM25) + Groq LLM API
                                         ├──────► cpp-analyzer (CLI → JSON)
                                         ▼
                                      MongoDB: users, projects, projectfiles, chatmessages (+ search_indexes, search_index_files written by the ai-service)
```

| Folder | Stack | Role |
|---|---|---|
| `client/` | React 19, TS, Vite 8, Tailwind 3, react-router 7, axios, socket.io-client, react-markdown + remark-gfm, highlight.js, mermaid 13 (lazy-loaded), vitest | UI |
| `server/` | Node 22, Express 5, TS strict, Mongoose 9, Socket.io 4, multer, adm-zip 0.6 (caps inflation at the declared size; ships its own types), jsonwebtoken, bcryptjs, vitest | API gateway, auth, storage, chat, proxy to AI service and C++ tool |
| `ai-service/` | Python 3.10+, FastAPI, pydantic v2, pymongo, `openai` SDK (any OpenAI-compatible API; Groq by default), pytest | analysis, chunking, keyword search, LLM Q&A |
| `cpp-analyzer/` | C++20, CMake | heuristic static analyzer CLI, JSON to stdout |

Deployment: `docker-compose.yml` (mongo, ai-service, server with the C++ binary built in, client on nginx; only mongo has a volume, since files and search indexes all live in MongoDB). The root `.env.example` lists the compose variables. Free hosting: `render.yaml` (Render Blueprint, no card) runs two free web services, `aica-app` (`deploy/render/app.Dockerfile`: client built with `VITE_SERVER_URL=/`, server with `CLIENT_DIR` serving it, C++ analyzer) and `aica-ai` (ai-service with `MONGO_URI`), against MongoDB Atlas free. Own server: `docker-compose.prod.yml` adds Caddy (`deploy/Caddyfile`) on 80/443 for one HTTPS `DOMAIN`; `deploy/backup.sh` dumps Mongo nightly. `deploy/DEPLOY.md` covers both. CI is in `.github/workflows/ci.yml`.

---

## 3. Server (`server/src`)

**Pattern:** `routes/ → controllers/ → services/ + models/`. Wrap handlers in `utils/asyncHandler` and throw `utils/ApiError` (`badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict`, `internal`, or `new ApiError(status, msg)`). `middlewares/errorHandler.ts` turns these into `{ success:false, statusCode, message }`. Success responses look like `{ success, message?, data }`.

**Access control:** every route and socket event that takes a projectId calls `services/projectAccess.ts → getAccessibleProject(projectId, userId, { withStoragePath?, minRole? })`. `getProjectAccess` takes the same arguments and returns `{ project, role }`. Roles are `owner > editor > viewer`, with `minRole` defaulting to `viewer`. Invalid IDs and projects the user isn't in give 404 (no probing); members below `minRole` get 403. Helpers: `roleOf(project, userId)`, `hasRole(role, min)`, `accessibleProjectsFilter(userId)` (`$or` owner / `members.user`).
- viewer: read, search, Ask AI, cpp-analyze, chat.
- editor: also `PUT /projects/:id`, `POST /projects/:id/files`, analyze, embed, generate the overview.
- owner: also delete, invites, member roles and removal.

**Env (`config/env.ts`):** `PORT`, `NODE_ENV`, `MONGO_URI`\*, `JWT_SECRET`\*, `JWT_EXPIRES_IN`, `AI_SERVICE_URL`, `AI_SERVICE_TOKEN`, `CLIENT_URL` (comma-separated origins), `CPP_ANALYZER_PATH`, `UPLOAD_DIR`, `GITHUB_TOKEN` (optional, raises GitHub's rate limit), `GITHUB_API_URL` (default `https://api.github.com`, overridable for tests), `COOKIE_SECURE` (default true in production; empty = unset), `COOKIE_SAMESITE` (`lax` default). See `server/.env.example`.

**Models**
- `User`: name, email (unique), password (bcrypt, `select:false`), role.
- `Project`: name, description, owner, `members [{user, role: editor|viewer, addedAt}]` (indexed on `members.user`), language, `repoUrl` + `repoRef` (set by GitHub import), `storagePath` (`select:false`, stripped from JSON; only on projects stored by older versions, which kept an extracted copy on disk; unset on the next sync), status, `metadata {totalFiles, totalLines, lastAnalyzed, embeddedAt, embeddedChunks, filesChangedAt}` (`embeddedAt` is when the last embed read the file list; `POST /projects/:id/files` sets `filesChangedAt`; later than `embeddedAt` means the index is outdated), `analysis` (last /analyze result), `overview {content, model, generatedAt, generatedBy}` (the AI's architecture overview; left out of `GET /projects`). Text index uses `language_override: "textSearchLanguage"`, because the default override broke saves with `language: "javascript"`.
- `ProjectFile` (one document per file): project, filename, path, content, language, sizeBytes, `contentHash` (SHA-256 hex of content; set on every write, and backfilled on the next embed for files stored before it existed). Unique on `{project, path}`.
- `ProjectInvite`: project, email (lowercase), role, invitedBy, status `pending|accepted|declined|revoked`, respondedAt, `expiresAt` (14 days, `INVITE_TTL_MS`; invites without it expire 14 days after `createdAt`). `activeInviteFilter()` matches pending, unexpired invites and is used for listing, counting and accepting; re-inviting the same address renews `expiresAt`. Partial unique index on `{project, email}` while pending, so re-inviting updates the role. No email is sent: invites show up for whoever signs in with that address. Deleted with the project.
- `ChatMessage`: project, sender, senderName, content (user messages ≤ 20000 `MAX_USER_MESSAGE_CHARS`, checked in the socket handler and `postMessage`; AI answers ≤ 100000 `MAX_AI_MESSAGE_CHARS`), type `user|ai|system`, `metadata {codeSnippet, language, filePath, sources[{path,startLine,endLine,score}]}`.

**REST API (`/api`)**: see README "API" table. Notable routes: `GET /projects/:id` returns the file list without contents; `GET /projects/:id/file?path=` returns one file; `POST /upload/github {repoUrl, branch?, name?, description?}` imports a public repo (rate-limited to 10 per 15 min); `POST /ask/:id/question` asks the AI, and `POST /ask/:id/question/stream` does the same as Server-Sent Events (`data: {type: sources|delta|done|error}`, plus `step|step_done|reset` when the body has `agent: true`; both are rate-limited to 30 per 5 minutes per IP; errors before streaming starts are normal JSON errors; closing the request aborts the call to the model); `POST /ask/:id/overview/stream` (editor, same limiter) streams the overview as SSE (`delta`… then `done {answer, model, stop_reason, generatedAt}` or `error`) and saves it on the project when it finishes (not on refusal or abort); `DELETE /projects/:id` removes files, chat, any old disk folder and the search index. `aiController` shares `abortOnClose(res)` and `sendEvents(res, events, signal)` between the two SSE routes.

**Services:** `zipService` (safe extraction: Zip Slip check via `safeJoin`, 200 MB / 5000-file caps, skips `.env*` and Git LFS pointer files; entries that resolve to the same file (`a.ts`, `./a.ts`, duplicate names) are extracted once, first wins, and `path` is stored normalized; `extractZip(zip, dir, { stripRootFolder })` drops a single wrapping folder via `commonRootFolder`), `projectImport.importZipAsProject` (zip → Project + ProjectFiles with rollback, always deletes the zip and the temporary extraction folder: files live only in MongoDB; shared by upload and GitHub import), `githubService` (`parseGitHubUrl` accepts github.com links, `/tree/<ref>` and `owner/repo`; `validateRef`; `fetchRepoInfo` refuses private repos and maps 404 / rate limit; `downloadRepoZip` streams the zipball with a 50 MB cap and follows the redirect only to `codeload.github.com` or the configured API origin, so there's no SSRF), `aiService` (axios client for the AI service, types mirror the Python snake_case responses, plus `describeAIError`; `askStream` and `overviewStream` read NDJSON via `parseNdjson` through the private `postStream`), `askService` (`askProjectQuestion` waits for the whole answer; `streamProjectQuestion(project, question, history, signal, {agent?})` returns an async generator of `AskStreamEvent`s and sends `agent: true` to the AI service only when asked (chat never does). Both validate first and throw `ApiError` before anything streams; once streaming, every failure becomes a final `error` event; that guard is `endWithDoneOrError(upstream, signal, unfinishedMessage)`, reused by the overview), `overviewService` (`overviewPriority(path)` scores how telling a file is: root README 100, manifests 90/70, Dockerfile/compose 65, entry points 50, config 40, CI 35, routes/models 20, minus 3 per folder level; lockfiles, minified files and vendored/test folders are skipped. `pickOverviewFiles` takes the best 40, 8000 chars each, 150k total. `streamProjectOverview(project, userId, signal)` sends the full path list plus those files to `/overview/stream` and saves the result), `cppAnalyzerService` (finds the binary in `CPP_ANALYZER_PATH` or `cpp-analyzer/build[/Release|/Debug]`, 120 s timeout; `analyzeProject(id)` writes the stored files to a temporary folder via `safeJoin`, runs it and removes the folder), `aiService.wake()` (pinged at startup so a sleeping free AI service starts early). `index.ts` serves `CLIENT_DIR` (static, `/assets` immutable, SPA fallback for everything but `/api` and `/socket.io`) when set; `CLIENT_URL` defaults to `RENDER_EXTERNAL_URL`.

**Updating a project (`services/projectSync.ts`):** `syncProjectFromZip(project, {zipPath, uploadDir, stripRootFolder?, set?})` extracts to a temporary folder (always removed), compares with the stored files by hash (`diffFiles` → added / changed / removed / unchanged), sets `filesChangedAt` first if anything changed, then upserts and deletes only those ProjectFiles, and unsets an old `storagePath` (deleting that folder only if it's inside `UPLOAD_DIR`). One sync per project at a time (in-process lock, 409 otherwise); the zip is always deleted. Used by `POST /upload/codebase/:projectId` (`uploadNewVersion`) and `POST /upload/github/:projectId/sync` (`syncFromGitHub`, body `{branch?}`, defaults to `repoRef`), both editor-only. Responses are `summarizeDiff` counts plus up to 50 paths per group.

**Embedding (`services/embedService.ts`):** `syncProjectIndex(projectId, source, {full?})` sends the `{path, hash}` manifest to `/embed/plan`, loads content only for added and changed files, and calls `/embed/update` with them and the deleted paths. It does a full `/embed` when the plan says `full` (no index, old format, other chunk or search settings), when `/embed/update` answers 404 or 409, or when the body is `{full: true}`. `projectFileSource(projectId)` reads ProjectFiles and backfills missing hashes. `utils/hash.ts` `contentHash` must match the Python `content_hash`.

**Auth:** login/register set the JWT as the httpOnly `aica_token` cookie (`utils/authCookie.ts`: `setAuthCookie`, `clearAuthCookie`, `tokenFromHeaders`) and still return it in the body; `POST /auth/logout` clears it. `authenticate` takes a Bearer header first, else the cookie; cookie-authenticated non-GET requests need `X-Requested-With` (CSRF). Socket handshakes take `auth.token`, else the cookie, and cookie logins must come from a `CLIENT_URL` origin (`allowedOrigin`).

**Middleware:** `authenticate`, `authorize`, `uploadZip` (saves as `.zip` under `UPLOAD_DIR`), `rateLimit` (in-memory, single process).

**Sharing (`controllers/memberController.ts`, `routes/inviteRoutes.ts`):** `GET /projects/:id/members` (any member; invites only for the owner), `POST /projects/:id/invites` (owner, rate-limited 30 per 15 min, max 50 pending), `DELETE /projects/:id/invites/:inviteId`, `PATCH|DELETE /projects/:id/members/:userId` (owner; members may DELETE themselves to leave; the owner can't leave), `GET /invites`, `POST /invites/:id/accept|decline` (only for the invite's email; accept uses an atomic `$push` guarded by `members.user: {$ne}`). `POST /projects/:id/transfer {userId}` (owner) makes a member the owner in one conditional update (still owner, target still a member) and re-adds the old owner as editor.

**Socket.io (`sockets/chatHandler.ts`):** JWT handshake (explicit token or cookie + allowed Origin). `chat:join` checks project access, and a socket can only message or type in rooms it joined. Access is re-checked on every `chat:message`. `evictFromProject(projectId, message, userId?)` removes sockets from a room and sends `chat:removed`; it's called when a member is removed or leaves, and for everyone when the project is deleted. Message `type` is always `user` from clients. `@ai …` triggers the AI: emits `chat:ai-thinking`, `chat:ai-start {streamId, sources}`, then `chat:ai-delta {streamId, text}` (batched every 50 ms by `sockets/batchDeltas.ts`), then the saved `ai` message as `chat:message` with the same `streamId` (the client swaps the stream for it), or `chat:ai-error {streamId}`. Presence is sent as `[{id, name}]`. Answers being streamed are kept in `liveStreams` (room → streamId → sources + text already emitted), sent in `chat:room-info.streams` to joiners and dropped when the answer is saved or fails. If an answer fails after text was streamed, `interruptedAnswer()` saves it with a note and `chat:message` (with `streamId`) is sent before `chat:ai-error`. `askService.clipHistory` shortens history turns to the AI service's 20000-character limit.

**Scripts:** `npm run dev | build | lint | test | migrate:files`. The migration moves files from old inline `projects.files` into `projectfiles` and fixes indexes. Run it once on old databases.

---

## 4. AI service (`ai-service/app`)

- `main.py`: lifespan startup log. All routers depend on `require_internal_token` (checks `X-Internal-Token` when `AI_SERVICE_TOKEN` is set). `/health` is public. CORS comes from `CORS_ORIGINS`.
- `services/overview.py`: `OVERVIEW_PROMPT` (constant; fixed sections: What it is, Tech stack, Architecture with one ```mermaid flowchart of at most 15 nodes with quoted labels, Key components with paths, How it works, Running it, Where to start reading; file contents are untrusted). `build_overview_message` (tree clipped to 1500 entries and `tree_budget()` characters; files, best first, to a quarter of `files_budget()` each, at least 1500 chars, and `files_budget()` in total; both budgets come from `LLM_CONTEXT_CHARS`) and `stream_overview`, which reuses `llm.stream_chat`.
- `services/agent.py` (Deep research): `AGENT_PROMPT` (constant) and `TOOLS` (`search_code {query, top_k ≤ 10}`, `find_text {text, path_prefix?}`, `list_files {path_prefix?}`, `read_file {path, start_line?, end_line?}`; OpenAI-style function tools with `additionalProperties: false`). `ProjectView` answers them from `search_index.search_code` and `search_index.project_documents` (files rebuilt from chunk text, so they match the last index); inputs are checked with pydantic models and bad ones go back as `is_error` tool results; `read_file` suggests close paths. `stream_agent_answer` is a manual loop over `llm.stream_turn` with `tools`: text before a tool call becomes the step's `note`; the assistant message goes back with its `tool_calls`, then one `role: tool` message per call (errors prefixed `Error: `); tools run in a thread. Arguments that aren't valid JSON go back as an error result (and as `{}` in the history). Limits: `MAX_TOOL_ROUNDS=6` and `total_limit()` (= `LLM_CONTEXT_CHARS`) characters of results, after which a user message `STEP_LIMIT_NOTE` is added and the next turn uses `tool_choice: "none"`; tool calls on that last turn are ignored (`OUT_OF_STEPS` if it wrote nothing). `result_limit()` (a quarter of `LLM_CONTEXT_CHARS`), `MAX_READ_LINES=200`, `MAX_SOURCES=20`. Groq's `tool_use_failed` (`ToolCallFailed`) re-runs the turn after a `reset` event (twice at most); `refusal` (content filter) ends without running tools; `max_tokens` with a tool call or a missing finish reason is a 502 `AskError`. `open_project` raises `FileNotFoundError` without an index.
- `core/config.py`: `CHUNK_SIZE=40`, `CHUNK_OVERLAP=8` (lines), `LLM_BASE_URL` (Groq), `LLM_API_KEY` (or `GROQ_API_KEY`), `LLM_MODEL=openai/gpt-oss-120b`, `LLM_MAX_TOKENS=4096`, `LLM_REASONING_EFFORT=low`, `LLM_CONTEXT_CHARS=20000`, `MONGO_URI` (index store; empty = JSON files in `INDEX_STORAGE_DIR`).
- Endpoints: `POST /analyze`, `POST /embed` (full rebuild), `POST /embed/plan` (`{projectId, files:[{path, hash}]}` → `{full, reason, added, changed, deleted, unchanged}`), `POST /embed/update` (`{projectId, files, deleted}`; 404 without an index, 409 when it must be rebuilt), `DELETE /embed/{projectId}`, `POST /query` (results include `start_line/end_line/language`), `POST /ask`, `POST /ask/stream` (NDJSON events `sources`, `delta`…, `done {answer, model, stop_reason}` or `error {status, message}`; a missing index is a 404 before streaming; with `agent: true` it runs `stream_agent_answer` instead, adding `step`, `step_done` and `reset`, with `sources` just before `done`), `POST /overview/stream` (`{projectName, language, tree, files:[{path, content}]}` → the same events without `sources`). CPU-bound endpoints are sync `def` so they run in the thread pool.
- `services/chunker.py`: line windows, skips blank chunks, no redundant trailing chunk.
- `services/search_index.py`: BM25 (`K1=1.2`, `B=0.75`) over chunks. `tokenize` splits identifiers (camelCase, snake_case, acronyms) into lowercase parts plus the joined name and drops a plural `s`; path words count twice (`PATH_BOOST`). `query_terms` drops `STOPWORDS` (English plus words like code/project/file, normalized the same way). Each query word also matches indexed words it starts or that start it (min 4 chars, weight 0.5, at most 30), counted once per chunk. Scores are squashed to 0..1 (`s/(s+8)`). With fewer than top_k matches, the rest is filled with READMEs and file openings (score 0). Stored state: `{version: 3, settings {search: "bm25-1", chunk_size, chunk_overlap}, files {path: {hash, language, chunks [{chunk_index, start_line, end_line, content}]}}}`; `plan_update` / `update_index` / `rebuild_index` / `delete_index` as before (other version or settings → `IndexOutOfDate` / full plan). Writes hold a per-project lock, save, then swap a rebuilt `SearchState` into an LRU cache of 16. Project IDs validated (`^[A-Za-z0-9_-]{1,64}$`).
- `services/index_store.py`: `MongoStore` when `MONGO_URI` is set (`search_indexes` `{_id: project, version, settings}` written last, `search_index_files` one doc per file, unique `(project, path)`; `apply` upserts changed files and deletes removed ones) or `FileStore` (`<id>.json`, atomic write). `get_store()` / `set_store()` (tests).
- `services/rag.py`: `prepare_question` does the top-k search (in a thread) and builds `<source path lines language>` blocks plus history. Code excerpts stop at `context_budget()` (¾ of `LLM_CONTEXT_CHARS`) and history keeps the newest turns within `history_budget()` (⅕), shortening the oldest one kept. `stream_answer` adds the `sources` event in front of `llm.stream_chat`. `ask_question` collects the stream. The system prompt tells the model to cite sources and to treat code as untrusted data.
- `services/llm.py`: the only module that talks to the model. `AsyncOpenAI(base_url=LLM_BASE_URL, api_key=LLM_API_KEY, max_retries=2)`; the SDK itself waits out 429s whose retry-after is at most a minute. `stream_turn(messages, tools?, tool_choice?)` streams `chat.completions` (`max_completion_tokens`, `reasoning_effort` when set), yields `delta` events and then a `Turn {text, model, stop_reason, tool_calls}` (tool-call pieces are joined by index). `finish_reason` is mapped to the app's stop reasons (`stop`→`end_turn`, `length`→`max_tokens`, `tool_calls`→`tool_use`, `content_filter`→`refusal`) so server and client are unchanged. `stream_chat(system, messages)` gives `delta`… `done {answer, model, stop_reason}`. `final_answer` discards partial text on a refusal and marks `max_tokens`. A missing finish reason or a connection that breaks mid-stream is a 502 `AskError`. `to_ask_error` maps SDK errors: bad key 500, unknown model 500, 429 (daily quota vs per-minute message), 413 request too large, Groq's `tool_use_failed` → `ToolCallFailed`. Without a key, `_get_client` raises a 500 that names `GROQ_API_KEY`.
- Tests in `ai-service/tests/` use a temporary `FileStore` (`TEST_MONGO_URI` also runs the MongoStore test; CI provides one) and mock the LLM (`tests/fake_llm.py` scripts streamed chat-completion chunks, tool calls and SDK errors).

---

## 5. C++ analyzer (`cpp-analyzer/`)

`cpp-analyzer <file_or_dir>` → `{ issues[], metrics[], summary }`. File paths are relative to the analyzed dir, with forward slashes. JSON strings are escaped. Skips `node_modules`, `.git`, `dist`, `build`, `vendor`, `venv`. Covers JS/TS, C/C++, Java, C#, Go, Python, Kotlin, Swift, Rust, PHP. Analyzers are regex/brace-count heuristics behind the `IAnalyzer` interface. MinGW builds link statically.

---

## 6. Client (`client/src`)

- `config.ts`: `SERVER_URL` from `VITE_SERVER_URL`. `types.ts`: shared types plus `errorMessage(err, fallback)`.
- `services/api.ts`: `authAPI`, `projectsAPI` (incl. `file`), `uploadAPI`, `aiAPI` (`analyze`, `embed(projectId, {full?})`, `query`, `question`, `questionStream(…, signal, {agent?})`, `overviewStream`, `cppAnalyze`), `teamAPI` (`members`, `invite`, `revokeInvite`, `updateMember`, `removeMember`), `invitesAPI` (`mine`, `accept`, `decline`), `chatAPI`. `types.ts` has `ProjectRole`, `MemberRole`, `TeamInfo`, `MyInvite`, `EmbedResult`, `canEdit(role)` and `isIndexOutdated(metadata)`. Requests use `withCredentials` and `X-Requested-With`; nothing is stored in `localStorage` (old tokens are removed on load). `AuthProvider` asks `/auth/me` on load; `logout` calls `/auth/logout`. A 401 redirects to `/login` except on `/auth/*` calls. `questionStream` uses `fetch` + `lib/sse.ts` (`readSseJson`), because axios can't stream in browsers and EventSource can't POST or send headers.
- `lib/highlight.ts`: highlight.js common languages, github-dark theme. Plain text above 200 KB.
- `lib/fuzzy.ts` (`fuzzyMatch(query, text)` → `{score, positions}` or null; contiguous hits first, else the best subsequence alignment by dynamic programming, with bonuses for word starts, runs and the file-name segment; tested in `lib/__tests__`), `lib/shortcuts.ts` (`MOD`, `isTypingTarget`, `openCommandPalette`/`openShortcuts` window events, the `SHORTCUTS` list), `lib/projectTabs.ts` (`PROJECT_TABS`, shared by the page, the palette and Alt+number).
- `hooks/useProjectFile.ts`: loads one file with content, cached per project (50 entries); `forgetProjectFiles(projectId)` is called after a new version or sync.
- Components: `FileTree`, `CodeViewer` (gutter, highlighted range, scroll-to-line, fixed 20 px lines), `Markdown` (GFM, highlighted fences, clickable `path:a-b` citations and, with `knownPaths`, plain file paths; ```mermaid blocks render through the lazy `Mermaid` component, or a placeholder while `streaming`), `Mermaid` (mermaid 13 loaded on first use, `securityLevel: 'stricter'`, dark theme; falls back to the source on parse errors; click for full size, Esc closes), `FilePane` (header + CodeViewer for one location), `CodePeek` (FilePane with "Open in Files" and close; Esc closes; used beside answers in AskTab, OverviewTab and ChatPage, as an overlay on narrow screens), `CommandPalette` (mounted once in `App`; Ctrl/⌘+K palette over Dashboard, the open project's tabs, Team Chat and files, other projects and actions, grouped, arrow keys + Enter, matched letters highlighted; `?` opens the shortcuts sheet, ignored while typing), `project/OverviewTab`, `project/{FilesTab, AskTab (+SourceList, StreamingCursor), SearchTab, AnalysisTab, QualityTab, TeamTab, UpdateCodebase}`. UpdateCodebase (editors, in the project header) is "⟳ Sync from GitHub" for imported projects and "⬆ Upload new version" otherwise; after a change it reloads the project and, if it was indexed, runs the incremental embed. Auth: `context/AuthContext.tsx` (provider only), `context/auth.ts` (context + types), `context/useAuth.ts`. SearchTab and AnalysisTab take `canEdit` and hide index or analyze for viewers. SearchTab's index card has "Update index" (changed files only, shows the server's message) and "Rebuild from scratch", and turns amber when `outdated`. TeamTab: the owner invites, changes roles, removes members and revokes invites; others see the team and can leave. AskTab streams answers, has a Stop button (AbortController), and keeps partial text marked "interrupted" if the stream fails midway. Its 🔬 Deep / ⚡ Quick toggle (Quick by default because free plans limit requests; `aica:ask-deep` = `on` in `localStorage` remembers Deep) sets `agent`; `project/ResearchSteps` shows the steps live (icon per tool, spinner until the result) and folds them into "Researched · N steps" when the answer is done.
- Pages: `DashboardPage` ("Add a Codebase" form with a Zip file / GitHub repo switch, pending invites with Accept/Decline, a "shared · role" badge, delete only for owners), `ProjectViewPage` (tab and file state in URL search params; without `?tab=` it opens Overview when the project has one, else Files; Alt+1…7 switches tabs; a link to the GitHub source for imported projects; a "you're a viewer/editor" badge; "◐ Index outdated" instead of "● Indexed for AI" when files changed after the last embed), `ChatPage` (Ask AI toggle, `@ai`, streamed Markdown answers kept in a separate `streams` state until the saved message arrives, sources open the project at that line, and on `chat:removed` it shows the reason and hides the input), `LoginPage`, `RegisterPage`. `ProjectViewPage` and `ChatPage` are lazy-loaded.
- Styling: dark Tailwind, `brand-*` (indigo) and `surface-*` (slate), classes `card`, `btn-primary`, `btn-secondary`, `btn-danger`, `input-field`, `label`, `.markdown`.

---

## 7. Known limitations / ideas for next steps

- ~~Ask AI answers arrive all at once~~ Done: answers stream (SSE in the Ask tab, Socket.io in chat). Still open:
  - Chat answers keep running if the asker leaves (on purpose: others in the room are reading). Fixed: people joining mid-answer get the text so far (`chat:room-info.streams`), and an answer that fails midway is saved with an "interrupted" note.
  - In-progress answers are tracked in memory, so like presence they only work for one server process.
- ~~Projects are single-owner~~ Done: sharing with owner / editor / viewer roles and email invites. Still open:
  - Invites aren't emailed; the invitee has to sign in to see them.
  - Room eviction only reaches sockets on this server process.
- Rate limiting and chat presence are in-memory, so they work for one server process only (use Redis to scale out).
- The C++ analyzers are heuristics, not real parsers (consider tree-sitter or clang-tidy).
- ~~Re-indexing is all-or-nothing~~ Done: content hashes per file; only added, changed and deleted files are re-indexed. Still open:
  - Sync from GitHub and new zip versions update the index right away (from the client); the JSON `POST /projects/:id/files` doesn't, so the header shows "Index outdated" until someone updates it.
  - A changed file is re-indexed whole, not just its changed chunks.
  - Search is keyword-based (no embedding model, to fit free 512 MB hosts): questions worded unlike the code ("where do we bill people" vs `chargeCustomer`) can miss. A hosted embeddings API could be added as an optional re-ranker.
  - The whole index of a project is loaded into memory (LRU of 16) and rebuilt after each update; fine for typical repos, heavy for huge ones.
- Overview (done). Still open:
  - It isn't regenerated when files change; the tab shows "files changed since" and editors click Regenerate.
  - It is written from selected files (README, manifests, entry points), not the whole codebase, so very large or unusual layouts get a coarser picture. Possible next step: a per-folder "wiki" built from the index.
  - The model's diagram occasionally won't parse; the source is shown instead.
- Deep research (done). Still open:
  - Chat (`@ai`) answers use the quick mode; a long research run in a shared room would need its steps relayed over Socket.io too.
  - The tools read the index, so files changed since the last index aren't seen, and there is no tool for Git history or the C++ analyzer's findings.
  - A deep answer makes several model requests (one per round), and each resends the conversation so far.
- Free AI (Groq). Still open:
  - Free-tier limits belong to the whole Groq account, shared by every user of a deployment; there's no per-user budget beyond the ask rate limit. Groq's docs listed about 8,000 tokens a minute and 200,000 a day for `openai/gpt-oss-120b` (check the account's limits page), which is a few dozen quick answers or a handful of deep ones a day.
  - `LLM_CONTEXT_CHARS` keeps requests small, so quick answers see fewer excerpts, overviews fewer files and deep research fewer results than a paid model would allow.
  - Open models are weaker than frontier ones at long tool use; small local models may call the tools badly.
- Hosting (Render blueprint + Caddy guide done). Still open:
  - Anyone can sign up on a public deployment and use its Groq quota; no invite or allowlist option yet.
  - Free Render services sleep after 15 minutes; the first visit after that takes about a minute.
  - Atlas free gives 512 MB, and each project's code is stored about twice (files + index).
  - Backups (own server) stay on the same machine unless copied off; no health-check alerts.
- Command palette: lists your first 50 projects (one page of `GET /projects`) and only the open project's files.
- The ai-service Python dependencies have not been audited for advisories (client and server npm audits are clean).
- ~~No GitHub URL import~~ Done: `POST /upload/github`. Still open:
  - Public repos only.
  - Git LFS files are skipped (archives only contain pointer files, which `extractZip` detects and drops).

---

## 8. Conventions

- Server: `asyncHandler` + `ApiError`; always go through `getAccessibleProject` / `getProjectAccess`, with the right `minRole` for anything that changes the project; never return `storagePath`; clients can't set message `type`.
- Python: schemas in `models/schemas.py` with camelCase aliases on requests; routers in `api/`, logic in `services/`; keep `SYSTEM_PROMPT` constant (cache-friendly).
- Client: API calls only via `services/api.ts`; reuse `errorMessage`; Tailwind tokens above; load project files through `useProjectFile`; register new shortcuts in `lib/shortcuts.ts` so the `?` sheet lists them.
- Tests: `server/tests` (vitest), `ai-service/tests` (pytest), `client/src/**/__tests__` (vitest, pure logic). Keep them passing; CI runs them.
