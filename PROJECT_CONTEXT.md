# AI Codebase Assistant — Full Project Context (Mega Prompt)

> Paste this whole file into a new Claude session before asking for changes.
> Last updated: 2026-12-18, after the RAG / security / scaling / UI / DevOps overhaul, streamed Ask AI answers, project sharing, GitHub import, incremental re-indexing, the Overview tab, the code side panel, the command palette, the dependency security upgrades and Deep research answers.

---

## 1. What the product is

A full-stack web app where a user:

1. Registers / logs in (JWT in an httpOnly cookie).
2. Uploads a codebase as a `.zip` (max 50 MB), or imports a public GitHub repo by link (optionally a branch or tag).
3. Browses it: folder tree, syntax-highlighted viewer, deep links to `?tab=files&file=<path>&lines=<a>-<b>`.
4. **Indexes** it ("Generate Embeddings") → enables semantic search and Ask AI. Later updates re-embed only files that changed.
5. **Asks Claude** questions about the code (RAG). Answers cite `path:start-end`; clicking a citation or a file path opens the code in a side panel next to the answer. By default Claude does **Deep research**: it searches, greps, lists and reads files with tools over several steps (shown live), then answers; **Quick** mode answers from one search. Reads Claude's **architecture overview** (Overview tab): Markdown with a rendered Mermaid diagram, written from the README, manifests, entry points and file tree, saved on the project.
6. Runs an **analysis** (language/size summary, saved on the project).
7. Runs a **code-quality check** with a native C++ analyzer (unused variables, long functions, complexity, line metrics).
8. Chats with teammates in a per-project Socket.io room. Messages starting with `@ai` (or sent with the "Ask AI" toggle) are also answered by Claude in the room.

Claude's answers stream token by token, both in the Ask tab and in chat. Ctrl/⌘+K opens a command palette (projects, tabs, files, actions), `?` lists shortcuts, Alt+1…7 switches tabs.

The owner can share a project by inviting people by email as **editor** or **viewer**. Invitees accept from their dashboard, and the team then shares the project and its chat room.

---

## 2. Architecture

```
React client (Vite :5173) ──HTTP+WS──► Node/Express + Socket.io (:5000) ──HTTP + X-Internal-Token──► Python FastAPI ai-service (:8000)
                                         │  spawn()                                                   sentence-transformers + FAISS + Claude API
                                         ├──────► cpp-analyzer (CLI → JSON)
                                         ▼
                                      MongoDB: users, projects, projectfiles, chatmessages
```

| Folder | Stack | Role |
|---|---|---|
| `client/` | React 19, TS, Vite 8, Tailwind 3, react-router 7, axios, socket.io-client, react-markdown + remark-gfm, highlight.js, mermaid 13 (lazy-loaded), vitest | UI |
| `server/` | Node 22, Express 5, TS strict, Mongoose 9, Socket.io 4, multer, adm-zip 0.6 (caps inflation at the declared size; ships its own types), jsonwebtoken, bcryptjs, vitest | API gateway, auth, storage, chat, proxy to AI service and C++ tool |
| `ai-service/` | Python 3.10+, FastAPI, pydantic v2, sentence-transformers (`all-MiniLM-L6-v2`), faiss-cpu, `anthropic` SDK ≥ 2.20, pytest | analysis, chunking, embeddings, search, Claude Q&A |
| `cpp-analyzer/` | C++20, CMake | heuristic static analyzer CLI, JSON to stdout |

Deployment: `docker-compose.yml` (mongo, ai-service, server with the C++ binary built in, client on nginx). The root `.env.example` lists the compose variables. CI is in `.github/workflows/ci.yml`.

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
- `Project`: name, description, owner, `members [{user, role: editor|viewer, addedAt}]` (indexed on `members.user`), language, `repoUrl` + `repoRef` (set by GitHub import), `storagePath` (`select:false`, stripped from JSON), status, `metadata {totalFiles, totalLines, lastAnalyzed, embeddedAt, embeddedChunks, filesChangedAt}` (`embeddedAt` is when the last embed read the file list; `POST /projects/:id/files` sets `filesChangedAt`; later than `embeddedAt` means the index is outdated), `analysis` (last /analyze result), `overview {content, model, generatedAt, generatedBy}` (Claude's architecture overview; left out of `GET /projects`). Text index uses `language_override: "textSearchLanguage"`, because the default override broke saves with `language: "javascript"`.
- `ProjectFile` (one document per file): project, filename, path, content, language, sizeBytes, `contentHash` (SHA-256 hex of content; set on every write, and backfilled on the next embed for files stored before it existed). Unique on `{project, path}`.
- `ProjectInvite`: project, email (lowercase), role, invitedBy, status `pending|accepted|declined|revoked`, respondedAt, `expiresAt` (14 days, `INVITE_TTL_MS`; invites without it expire 14 days after `createdAt`). `activeInviteFilter()` matches pending, unexpired invites and is used for listing, counting and accepting; re-inviting the same address renews `expiresAt`. Partial unique index on `{project, email}` while pending, so re-inviting updates the role. No email is sent: invites show up for whoever signs in with that address. Deleted with the project.
- `ChatMessage`: project, sender, senderName, content (user messages ≤ 20000 `MAX_USER_MESSAGE_CHARS`, checked in the socket handler and `postMessage`; AI answers ≤ 100000 `MAX_AI_MESSAGE_CHARS`), type `user|ai|system`, `metadata {codeSnippet, language, filePath, sources[{path,startLine,endLine,score}]}`.

**REST API (`/api`)**: see README "API" table. Notable routes: `GET /projects/:id` returns the file list without contents; `GET /projects/:id/file?path=` returns one file; `POST /upload/github {repoUrl, branch?, name?, description?}` imports a public repo (rate-limited to 10 per 15 min); `POST /ask/:id/question` asks Claude, and `POST /ask/:id/question/stream` does the same as Server-Sent Events (`data: {type: sources|delta|done|error}`, plus `step|step_done|reset` when the body has `agent: true`; both are rate-limited to 30 per 5 minutes per IP; errors before streaming starts are normal JSON errors; closing the request aborts the call to Claude); `POST /ask/:id/overview/stream` (editor, same limiter) streams the overview as SSE (`delta`… then `done {answer, model, stop_reason, generatedAt}` or `error`) and saves it on the project when it finishes (not on refusal or abort); `DELETE /projects/:id` removes files, chat, disk folder and FAISS index. `aiController` shares `abortOnClose(res)` and `sendEvents(res, events, signal)` between the two SSE routes.

**Services:** `zipService` (safe extraction: Zip Slip check via `safeJoin`, 200 MB / 5000-file caps, skips `.env*` and Git LFS pointer files; entries that resolve to the same file (`a.ts`, `./a.ts`, duplicate names) are extracted once, first wins, and `path` is stored normalized; `extractZip(zip, dir, { stripRootFolder })` drops a single wrapping folder via `commonRootFolder`), `projectImport.importZipAsProject` (zip → Project + ProjectFiles with rollback, always deletes the zip; shared by upload and GitHub import), `githubService` (`parseGitHubUrl` accepts github.com links, `/tree/<ref>` and `owner/repo`; `validateRef`; `fetchRepoInfo` refuses private repos and maps 404 / rate limit; `downloadRepoZip` streams the zipball with a 50 MB cap and follows the redirect only to `codeload.github.com` or the configured API origin, so there's no SSRF), `aiService` (axios client for the AI service, types mirror the Python snake_case responses, plus `describeAIError`; `askStream` and `overviewStream` read NDJSON via `parseNdjson` through the private `postStream`), `askService` (`askProjectQuestion` waits for the whole answer; `streamProjectQuestion(project, question, history, signal, {agent?})` returns an async generator of `AskStreamEvent`s and sends `agent: true` to the AI service only when asked (chat never does). Both validate first and throw `ApiError` before anything streams; once streaming, every failure becomes a final `error` event; that guard is `endWithDoneOrError(upstream, signal, unfinishedMessage)`, reused by the overview), `overviewService` (`overviewPriority(path)` scores how telling a file is: root README 100, manifests 90/70, Dockerfile/compose 65, entry points 50, config 40, CI 35, routes/models 20, minus 3 per folder level; lockfiles, minified files and vendored/test folders are skipped. `pickOverviewFiles` takes the best 40, 8000 chars each, 150k total. `streamProjectOverview(project, userId, signal)` sends the full path list plus those files to `/overview/stream` and saves the result), `cppAnalyzerService` (finds the binary in `CPP_ANALYZER_PATH` or `cpp-analyzer/build[/Release|/Debug]`, 120 s timeout).

**Updating a project (`services/projectSync.ts`):** `syncProjectFromZip(project, {zipPath, uploadDir, stripRootFolder?, set?})` extracts to a new folder, compares with the stored files by hash (`diffFiles` → added / changed / removed / unchanged), sets `filesChangedAt` first if anything changed, then upserts and deletes only those ProjectFiles, swaps `storagePath` to the new folder and deletes the old one (only if it's inside `UPLOAD_DIR`). One sync per project at a time (in-process lock, 409 otherwise); the zip is always deleted. Used by `POST /upload/codebase/:projectId` (`uploadNewVersion`) and `POST /upload/github/:projectId/sync` (`syncFromGitHub`, body `{branch?}`, defaults to `repoRef`), both editor-only. Responses are `summarizeDiff` counts plus up to 50 paths per group.

**Embedding (`services/embedService.ts`):** `syncProjectIndex(projectId, source, {full?})` sends the `{path, hash}` manifest to `/embed/plan`, loads content only for added and changed files, and calls `/embed/update` with them and the deleted paths. It does a full `/embed` when the plan says `full` (no index, old format, other embedding settings), when `/embed/update` answers 404 or 409, or when the body is `{full: true}`. `projectFileSource(projectId)` reads ProjectFiles and backfills missing hashes. `utils/hash.ts` `contentHash` must match the Python `content_hash`.

**Auth:** login/register set the JWT as the httpOnly `aica_token` cookie (`utils/authCookie.ts`: `setAuthCookie`, `clearAuthCookie`, `tokenFromHeaders`) and still return it in the body; `POST /auth/logout` clears it. `authenticate` takes a Bearer header first, else the cookie; cookie-authenticated non-GET requests need `X-Requested-With` (CSRF). Socket handshakes take `auth.token`, else the cookie, and cookie logins must come from a `CLIENT_URL` origin (`allowedOrigin`).

**Middleware:** `authenticate`, `authorize`, `uploadZip` (saves as `.zip` under `UPLOAD_DIR`), `rateLimit` (in-memory, single process).

**Sharing (`controllers/memberController.ts`, `routes/inviteRoutes.ts`):** `GET /projects/:id/members` (any member; invites only for the owner), `POST /projects/:id/invites` (owner, rate-limited 30 per 15 min, max 50 pending), `DELETE /projects/:id/invites/:inviteId`, `PATCH|DELETE /projects/:id/members/:userId` (owner; members may DELETE themselves to leave; the owner can't leave), `GET /invites`, `POST /invites/:id/accept|decline` (only for the invite's email; accept uses an atomic `$push` guarded by `members.user: {$ne}`). `POST /projects/:id/transfer {userId}` (owner) makes a member the owner in one conditional update (still owner, target still a member) and re-adds the old owner as editor.

**Socket.io (`sockets/chatHandler.ts`):** JWT handshake (explicit token or cookie + allowed Origin). `chat:join` checks project access, and a socket can only message or type in rooms it joined. Access is re-checked on every `chat:message`. `evictFromProject(projectId, message, userId?)` removes sockets from a room and sends `chat:removed`; it's called when a member is removed or leaves, and for everyone when the project is deleted. Message `type` is always `user` from clients. `@ai …` triggers Claude: emits `chat:ai-thinking`, `chat:ai-start {streamId, sources}`, then `chat:ai-delta {streamId, text}` (batched every 50 ms by `sockets/batchDeltas.ts`), then the saved `ai` message as `chat:message` with the same `streamId` (the client swaps the stream for it), or `chat:ai-error {streamId}`. Presence is sent as `[{id, name}]`. Answers being streamed are kept in `liveStreams` (room → streamId → sources + text already emitted), sent in `chat:room-info.streams` to joiners and dropped when the answer is saved or fails. If an answer fails after text was streamed, `interruptedAnswer()` saves it with a note and `chat:message` (with `streamId`) is sent before `chat:ai-error`. `askService.clipHistory` shortens history turns to the AI service's 20000-character limit.

**Scripts:** `npm run dev | build | lint | test | migrate:files`. The migration moves files from old inline `projects.files` into `projectfiles` and fixes indexes. Run it once on old databases.

---

## 4. AI service (`ai-service/app`)

- `main.py`: lifespan startup log. All routers depend on `require_internal_token` (checks `X-Internal-Token` when `AI_SERVICE_TOKEN` is set). `/health` is public. CORS comes from `CORS_ORIGINS`.
- `services/overview.py`: `OVERVIEW_PROMPT` (constant; fixed sections: What it is, Tech stack, Architecture with one ```mermaid flowchart of at most 15 nodes with quoted labels, Key components with paths, How it works, Running it, Where to start reading; file contents are untrusted). `build_overview_message` (tree clipped to 1500 entries, files to 12000 chars each and 200k total) and `stream_overview`, which reuses `rag.stream_claude`.
- `services/agent.py` (Deep research): `AGENT_PROMPT` (constant) and `TOOLS` (`search_code {query, top_k ≤ 10}`, `find_text {text, path_prefix?}`, `list_files {path_prefix?}`, `read_file {path, start_line?, end_line?}`; `eager_input_streaming`, `additionalProperties: false`). `ProjectView` answers them from the FAISS index and `embedder.project_documents` (files rebuilt from chunk text, so they match the last embed); inputs are checked with pydantic models and bad ones go back as `is_error` tool results; `read_file` suggests close paths. `stream_agent_answer` is a manual loop on the same `beta.messages.stream` call as `rag` plus `tools` and top-level `cache_control`: text before a tool call becomes the step's `note`; the assistant turn is passed back unchanged (thinking included); tools run in a thread. Limits: `MAX_TOOL_ROUNDS=8` and `MAX_TOTAL_TOOL_CHARS=200000`, after which the results carry `STEP_LIMIT_NOTE` and the next turn uses `tool_choice: none` (Opus 5.5 rejects forced tool choice); `MAX_RESULT_CHARS=12000`, `MAX_READ_LINES=400`, `MAX_SOURCES=20`. Unparseable tool JSON (`ValueError`) re-runs the turn after a `reset` event (twice at most); `refusal` ends without running tools; `max_tokens` with a tool call or a missing stop reason is a 502 `AskError`. `open_project` raises `FileNotFoundError` without an index.
- `core/config.py`: `CHUNK_SIZE=40`, `CHUNK_OVERLAP=8` (lines), `CLAUDE_MODEL=claude-opus-5-5`, `CLAUDE_EFFORT=medium`, `CLAUDE_MAX_TOKENS=16000`, `EMBEDDING_MODEL`, `FAISS_STORAGE_DIR`.
- Endpoints: `POST /analyze`, `POST /embed` (full rebuild), `POST /embed/plan` (`{projectId, files:[{path, hash}]}` → `{full, reason, added, changed, deleted, unchanged}`), `POST /embed/update` (`{projectId, files, deleted}`; 404 without an index, 409 when it must be rebuilt), `DELETE /embed/{projectId}`, `POST /query` (results include `start_line/end_line/language`), `POST /ask`, `POST /ask/stream` (NDJSON events `sources`, `delta`…, `done {answer, model, stop_reason}` or `error {status, message}`; a missing index is a 404 before streaming; with `agent: true` it runs `stream_agent_answer` instead, adding `step`, `step_done` and `reset`, with `sources` just before `done`), `POST /overview/stream` (`{projectName, language, tree, files:[{path, content}]}` → the same events without `sources`). CPU-bound endpoints are sync `def` so they run in the thread pool.
- `services/chunker.py`: line windows, skips blank chunks, no redundant trailing chunk.
- `services/embedder.py`: normalized embeddings in `IndexIDMap2(IndexFlatIP)` with stable int64 chunk ids. `<id>.meta.json` is `{version: 2, settings {model, chunk_size, chunk_overlap}, next_id, files {path: {hash, ids}}, chunks {id: meta}}`. `plan_update` compares a manifest with `files`; `update_index` removes the ids of changed and deleted files and embeds only new chunks; `rebuild_index` starts over. Files with no chunks (blank) are recorded too. Version 1 indexes (a list of chunks) still answer searches but are rebuilt on the next embed, as are indexes built with other settings or whose two files disagree. Writes hold a per-project lock, work on a fresh copy from disk, are atomic (temp file + `os.replace`) and then replace the cached copy, so searches never see a half-updated index. Project IDs validated (`^[A-Za-z0-9_-]{1,64}$`), LRU in-memory cache of 16 indexes.
- `services/rag.py`: `prepare_question` does the top-k search (in a thread) and builds `<source path lines language>` blocks plus history. `stream_claude(system, messages)` is the shared streaming core and `stream_answer` adds the `sources` event in front of it. It calls `AsyncAnthropic().beta.messages.stream(model, max_tokens, system, messages, output_config={"effort"}, betas=["server-side-fallback-2026-07-01"], fallbacks="default")`, yields `text_stream` pieces, then `done` built from `get_final_message()`. A mid-answer fallback continues on the same stream, so streamed text stays valid. `final_answer` handles `refusal` (discards partial text) and `max_tokens`; a final message with no stop reason (stream closed early) raises a 502 `AskError`. `ask_question` collects the stream. SDK errors map to `AskError(status, message)`. The system prompt tells Claude to cite sources and to treat code as untrusted data.
- Tests in `ai-service/tests/` mock the model and Claude.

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
- Components: `FileTree`, `CodeViewer` (gutter, highlighted range, scroll-to-line, fixed 20 px lines), `Markdown` (GFM, highlighted fences, clickable `path:a-b` citations and, with `knownPaths`, plain file paths; ```mermaid blocks render through the lazy `Mermaid` component, or a placeholder while `streaming`), `Mermaid` (mermaid 13 loaded on first use, `securityLevel: 'stricter'`, dark theme; falls back to the source on parse errors; click for full size, Esc closes), `FilePane` (header + CodeViewer for one location), `CodePeek` (FilePane with "Open in Files" and close; Esc closes; used beside answers in AskTab, OverviewTab and ChatPage, as an overlay on narrow screens), `CommandPalette` (mounted once in `App`; Ctrl/⌘+K palette over Dashboard, the open project's tabs, Team Chat and files, other projects and actions, grouped, arrow keys + Enter, matched letters highlighted; `?` opens the shortcuts sheet, ignored while typing), `project/OverviewTab`, `project/{FilesTab, AskTab (+SourceList, StreamingCursor), SearchTab, AnalysisTab, QualityTab, TeamTab, UpdateCodebase}`. UpdateCodebase (editors, in the project header) is "⟳ Sync from GitHub" for imported projects and "⬆ Upload new version" otherwise; after a change it reloads the project and, if it was indexed, runs the incremental embed. Auth: `context/AuthContext.tsx` (provider only), `context/auth.ts` (context + types), `context/useAuth.ts`. SearchTab and AnalysisTab take `canEdit` and hide index or analyze for viewers. SearchTab's index card has "Update index" (changed files only, shows the server's message) and "Rebuild from scratch", and turns amber when `outdated`. TeamTab: the owner invites, changes roles, removes members and revokes invites; others see the team and can leave. AskTab streams answers, has a Stop button (AbortController), and keeps partial text marked "interrupted" if the stream fails midway. Its 🔬 Deep / ⚡ Quick toggle (Deep by default, remembered in `localStorage` as `aica:ask-deep`) sets `agent`; `project/ResearchSteps` shows the steps live (icon per tool, spinner until the result) and folds them into "Researched · N steps" when the answer is done.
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
- ~~Re-embedding is all-or-nothing~~ Done: content hashes per file; only added, changed and deleted files are re-embedded. Still open:
  - Sync from GitHub and new zip versions update the index right away (from the client); the JSON `POST /projects/:id/files` doesn't, so the header shows "Index outdated" until someone updates it.
  - A changed file is re-embedded whole, not just its changed chunks.
  - The FAISS index is exact (`IndexFlatIP`); very large projects would want an approximate index.
- Overview (done). Still open:
  - It isn't regenerated when files change; the tab shows "files changed since" and editors click Regenerate.
  - It is written from selected files (README, manifests, entry points), not the whole codebase, so very large or unusual layouts get a coarser picture. Possible next step: a per-folder "wiki" built from the index.
  - Claude's diagram occasionally won't parse; the source is shown instead.
- Deep research (done). Still open:
  - Chat (`@ai`) answers use the quick mode; a long research run in a shared room would need its steps relayed over Socket.io too.
  - The tools read the index, so files changed since the last embed aren't seen, and there is no tool for Git history or the C++ analyzer's findings.
  - A deep answer costs several Claude calls (one per round); there's no per-user budget beyond the ask rate limit.
  - Claude Managed Agents was considered, but its tools would still have to call back here for the private index, and it adds a beta dependency, session billing and stored session history.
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
