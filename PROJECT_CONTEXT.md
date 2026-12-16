# AI Codebase Assistant — Full Project Context (Mega Prompt)

> Paste this whole file into a new Claude session before asking for changes.
> Last updated: 2026-12-11, after the RAG / security / scaling / UI / DevOps overhaul, streamed Ask AI answers, project sharing and GitHub import.

---

## 1. What the product is

A full-stack web app where a user:

1. Registers / logs in (JWT).
2. Uploads a codebase as a `.zip` (max 50 MB), or imports a public GitHub repo by link (optionally a branch or tag).
3. Browses it: folder tree, syntax-highlighted viewer, deep links to `?tab=files&file=<path>&lines=<a>-<b>`.
4. **Indexes** it ("Generate Embeddings") → enables semantic search and Ask AI.
5. **Asks Claude** questions about the code (RAG). Answers cite `path:start-end`, and the citations are clickable.
6. Runs an **analysis** (language/size summary, saved on the project).
7. Runs a **code-quality check** with a native C++ analyzer (unused variables, long functions, complexity, line metrics).
8. Chats with teammates in a per-project Socket.io room. Messages starting with `@ai` (or sent with the "Ask AI" toggle) are also answered by Claude in the room.

Claude's answers stream token by token, both in the Ask tab and in chat.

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
| `client/` | React 19, TS, Vite 8, Tailwind 3, react-router 7, axios, socket.io-client, react-markdown + remark-gfm, highlight.js | UI |
| `server/` | Node 22, Express 5, TS strict, Mongoose 9, Socket.io 4, multer, adm-zip, jsonwebtoken, bcryptjs, vitest | API gateway, auth, storage, chat, proxy to AI service and C++ tool |
| `ai-service/` | Python 3.10+, FastAPI, pydantic v2, sentence-transformers (`all-MiniLM-L6-v2`), faiss-cpu, `anthropic` SDK ≥ 2.20, pytest | analysis, chunking, embeddings, search, Claude Q&A |
| `cpp-analyzer/` | C++20, CMake | heuristic static analyzer CLI, JSON to stdout |

Deployment: `docker-compose.yml` (mongo, ai-service, server with the C++ binary built in, client on nginx). The root `.env.example` lists the compose variables. CI is in `.github/workflows/ci.yml`.

---

## 3. Server (`server/src`)

**Pattern:** `routes/ → controllers/ → services/ + models/`. Wrap handlers in `utils/asyncHandler` and throw `utils/ApiError` (`badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict`, `internal`, or `new ApiError(status, msg)`). `middlewares/errorHandler.ts` turns these into `{ success:false, statusCode, message }`. Success responses look like `{ success, message?, data }`.

**Access control:** every route and socket event that takes a projectId calls `services/projectAccess.ts → getAccessibleProject(projectId, userId, { withStoragePath?, minRole? })`. `getProjectAccess` takes the same arguments and returns `{ project, role }`. Roles are `owner > editor > viewer`, with `minRole` defaulting to `viewer`. Invalid IDs and projects the user isn't in give 404 (no probing); members below `minRole` get 403. Helpers: `roleOf(project, userId)`, `hasRole(role, min)`, `accessibleProjectsFilter(userId)` (`$or` owner / `members.user`).
- viewer: read, search, Ask AI, cpp-analyze, chat.
- editor: also `PUT /projects/:id`, `POST /projects/:id/files`, analyze, embed.
- owner: also delete, invites, member roles and removal.

**Env (`config/env.ts`):** `PORT`, `NODE_ENV`, `MONGO_URI`\*, `JWT_SECRET`\*, `JWT_EXPIRES_IN`, `AI_SERVICE_URL`, `AI_SERVICE_TOKEN`, `CLIENT_URL` (comma-separated origins), `CPP_ANALYZER_PATH`, `UPLOAD_DIR`, `GITHUB_TOKEN` (optional, raises GitHub's rate limit), `GITHUB_API_URL` (default `https://api.github.com`, overridable for tests). See `server/.env.example`.

**Models**
- `User`: name, email (unique), password (bcrypt, `select:false`), role.
- `Project`: name, description, owner, `members [{user, role: editor|viewer, addedAt}]` (indexed on `members.user`), language, `repoUrl` + `repoRef` (set by GitHub import), `storagePath` (`select:false`, stripped from JSON), status, `metadata {totalFiles, totalLines, lastAnalyzed, embeddedAt, embeddedChunks}`, `analysis` (last /analyze result). Text index uses `language_override: "textSearchLanguage"`, because the default override broke saves with `language: "javascript"`.
- `ProjectFile` (one document per file): project, filename, path, content, language, sizeBytes. Unique on `{project, path}`.
- `ProjectInvite`: project, email (lowercase), role, invitedBy, status `pending|accepted|declined|revoked`, respondedAt. Partial unique index on `{project, email}` while pending, so re-inviting updates the role. No email is sent: invites show up for whoever signs in with that address. Deleted with the project.
- `ChatMessage`: project, sender, senderName, content (≤ 20000), type `user|ai|system`, `metadata {codeSnippet, language, filePath, sources[{path,startLine,endLine,score}]}`.

**REST API (`/api`)**: see README "API" table. Notable routes: `GET /projects/:id` returns the file list without contents; `GET /projects/:id/file?path=` returns one file; `POST /upload/github {repoUrl, branch?, name?, description?}` imports a public repo (rate-limited to 10 per 15 min); `POST /ask/:id/question` asks Claude, and `POST /ask/:id/question/stream` does the same as Server-Sent Events (`data: {type: sources|delta|done|error}`; both are rate-limited to 30 per 5 minutes per IP; errors before streaming starts are normal JSON errors; closing the request aborts the call to Claude); `DELETE /projects/:id` removes files, chat, disk folder and FAISS index.

**Services:** `zipService` (safe extraction: Zip Slip check via `safeJoin`, 200 MB / 5000-file caps, skips `.env*`; `extractZip(zip, dir, { stripRootFolder })` drops a single wrapping folder via `commonRootFolder`), `projectImport.importZipAsProject` (zip → Project + ProjectFiles with rollback, always deletes the zip; shared by upload and GitHub import), `githubService` (`parseGitHubUrl` accepts github.com links, `/tree/<ref>` and `owner/repo`; `validateRef`; `fetchRepoInfo` refuses private repos and maps 404 / rate limit; `downloadRepoZip` streams the zipball with a 50 MB cap and follows the redirect only to `codeload.github.com` or the configured API origin, so there's no SSRF), `aiService` (axios client for the AI service, types mirror the Python snake_case responses, plus `describeAIError`; `askStream` reads `/ask/stream` NDJSON via `parseNdjson`), `askService` (`askProjectQuestion` waits for the whole answer; `streamProjectQuestion` returns an async generator of `AskStreamEvent`s. Both validate first and throw `ApiError` before anything streams; once streaming, every failure becomes a final `error` event), `cppAnalyzerService` (finds the binary in `CPP_ANALYZER_PATH` or `cpp-analyzer/build[/Release|/Debug]`, 120 s timeout).

**Middleware:** `authenticate`, `authorize`, `uploadZip` (saves as `.zip` under `UPLOAD_DIR`), `rateLimit` (in-memory, single process).

**Sharing (`controllers/memberController.ts`, `routes/inviteRoutes.ts`):** `GET /projects/:id/members` (any member; invites only for the owner), `POST /projects/:id/invites` (owner, rate-limited 30 per 15 min, max 50 pending), `DELETE /projects/:id/invites/:inviteId`, `PATCH|DELETE /projects/:id/members/:userId` (owner; members may DELETE themselves to leave; the owner can't leave), `GET /invites`, `POST /invites/:id/accept|decline` (only for the invite's email; accept uses an atomic `$push` guarded by `members.user: {$ne}`).

**Socket.io (`sockets/chatHandler.ts`):** JWT handshake. `chat:join` checks project access, and a socket can only message or type in rooms it joined. Access is re-checked on every `chat:message`. `evictFromProject(projectId, message, userId?)` removes sockets from a room and sends `chat:removed`; it's called when a member is removed or leaves, and for everyone when the project is deleted. Message `type` is always `user` from clients. `@ai …` triggers Claude: emits `chat:ai-thinking`, `chat:ai-start {streamId, sources}`, then `chat:ai-delta {streamId, text}` (batched every 50 ms by `sockets/batchDeltas.ts`), then the saved `ai` message as `chat:message` with the same `streamId` (the client swaps the stream for it), or `chat:ai-error {streamId}`. Presence is sent as `[{id, name}]`.

**Scripts:** `npm run dev | build | lint | test | migrate:files`. The migration moves files from old inline `projects.files` into `projectfiles` and fixes indexes. Run it once on old databases.

---

## 4. AI service (`ai-service/app`)

- `main.py`: lifespan startup log. All routers depend on `require_internal_token` (checks `X-Internal-Token` when `AI_SERVICE_TOKEN` is set). `/health` is public. CORS comes from `CORS_ORIGINS`.
- `core/config.py`: `CHUNK_SIZE=40`, `CHUNK_OVERLAP=8` (lines), `CLAUDE_MODEL=claude-opus-5-5`, `CLAUDE_EFFORT=medium`, `CLAUDE_MAX_TOKENS=16000`, `EMBEDDING_MODEL`, `FAISS_STORAGE_DIR`.
- Endpoints: `POST /analyze`, `POST /embed`, `DELETE /embed/{projectId}`, `POST /query` (results include `start_line/end_line/language`), `POST /ask`, `POST /ask/stream` (NDJSON events `sources`, `delta`…, `done {answer, model, stop_reason}` or `error {status, message}`; a missing index is a 404 before streaming). CPU-bound endpoints are sync `def` so they run in the thread pool.
- `services/chunker.py`: line windows, skips blank chunks, no redundant trailing chunk.
- `services/embedder.py`: normalized embeddings, `IndexFlatIP`, project IDs validated (`^[A-Za-z0-9_-]{1,64}$`), LRU in-memory cache of 16 indexes.
- `services/rag.py`: `prepare_question` does the top-k search (in a thread) and builds `<source path lines language>` blocks plus history. `stream_answer` calls `AsyncAnthropic().beta.messages.stream(model, max_tokens, system, messages, output_config={"effort"}, betas=["server-side-fallback-2026-07-01"], fallbacks="default")`, yields `text_stream` pieces, then `done` built from `get_final_message()`. A mid-answer fallback continues on the same stream, so streamed text stays valid. `final_answer` handles `refusal` (discards partial text) and `max_tokens`. `ask_question` collects the stream. SDK errors map to `AskError(status, message)`. The system prompt tells Claude to cite sources and to treat code as untrusted data.
- Tests in `ai-service/tests/` mock the model and Claude.

---

## 5. C++ analyzer (`cpp-analyzer/`)

`cpp-analyzer <file_or_dir>` → `{ issues[], metrics[], summary }`. File paths are relative to the analyzed dir, with forward slashes. JSON strings are escaped. Skips `node_modules`, `.git`, `dist`, `build`, `vendor`, `venv`. Covers JS/TS, C/C++, Java, C#, Go, Python, Kotlin, Swift, Rust, PHP. Analyzers are regex/brace-count heuristics behind the `IAnalyzer` interface. MinGW builds link statically.

---

## 6. Client (`client/src`)

- `config.ts`: `SERVER_URL` from `VITE_SERVER_URL`. `types.ts`: shared types plus `errorMessage(err, fallback)`.
- `services/api.ts`: `authAPI`, `projectsAPI` (incl. `file`), `uploadAPI`, `aiAPI` (`analyze`, `embed`, `query`, `question`, `questionStream`, `cppAnalyze`), `teamAPI` (`members`, `invite`, `revokeInvite`, `updateMember`, `removeMember`), `invitesAPI` (`mine`, `accept`, `decline`), `chatAPI`. `types.ts` has `ProjectRole`, `MemberRole`, `TeamInfo`, `MyInvite` and `canEdit(role)`. A 401 redirects to `/login` except on `/auth/*` calls. `questionStream` uses `fetch` + `lib/sse.ts` (`readSseJson`), because axios can't stream in browsers and EventSource can't POST or send headers.
- `lib/highlight.ts`: highlight.js common languages, github-dark theme. Plain text above 200 KB.
- Components: `FileTree`, `CodeViewer` (gutter, highlighted range, scroll-to-line, fixed 20 px lines), `Markdown` (GFM, highlighted fences, clickable `path:a-b` citations), `project/{FilesTab, AskTab (+SourceList, StreamingCursor), SearchTab, AnalysisTab, QualityTab, TeamTab}`. SearchTab and AnalysisTab take `canEdit` and hide index or analyze for viewers. TeamTab: the owner invites, changes roles, removes members and revokes invites; others see the team and can leave. AskTab streams answers, has a Stop button (AbortController), and keeps partial text marked "interrupted" if the stream fails midway.
- Pages: `DashboardPage` ("Add a Codebase" form with a Zip file / GitHub repo switch, pending invites with Accept/Decline, a "shared · role" badge, delete only for owners), `ProjectViewPage` (tab and file state in URL search params; a link to the GitHub source for imported projects; a "you're a viewer/editor" badge), `ChatPage` (Ask AI toggle, `@ai`, streamed Markdown answers kept in a separate `streams` state until the saved message arrives, sources open the project at that line, and on `chat:removed` it shows the reason and hides the input), `LoginPage`, `RegisterPage`. `ProjectViewPage` and `ChatPage` are lazy-loaded.
- Styling: dark Tailwind, `brand-*` (indigo) and `surface-*` (slate), classes `card`, `btn-primary`, `btn-secondary`, `btn-danger`, `input-field`, `label`, `.markdown`.

---

## 7. Known limitations / ideas for next steps

- ~~Ask AI answers arrive all at once~~ Done: answers stream (SSE in the Ask tab, Socket.io in chat). Still open:
  - A chat answer is saved only when it finishes, so someone who joins mid-answer sees only the rest of it.
  - A chat answer that fails midway is not saved.
  - Chat answers keep running if the asker leaves.
- ~~Projects are single-owner~~ Done: sharing with owner / editor / viewer roles and email invites. Still open:
  - Invites aren't emailed; the invitee has to sign in to see them.
  - Ownership can't be transferred.
  - Invites don't expire.
  - Room eviction only reaches sockets on this server process.
- Rate limiting and chat presence are in-memory, so they work for one server process only (use Redis to scale out).
- JWT is kept in `localStorage`.
- The C++ analyzers are heuristics, not real parsers (consider tree-sitter or clang-tidy).
- Re-embedding is all-or-nothing; there's no incremental indexing.
- ~~No GitHub URL import~~ Done: `POST /upload/github`. Still open:
  - Public repos only.
  - Re-importing creates a new project instead of updating the old one; there's no "sync from GitHub".
  - Git LFS files arrive as pointer files.
- Remaining pre-existing lint item: `AuthContext.tsx` exports a hook beside a component (react-refresh rule).

---

## 8. Conventions

- Server: `asyncHandler` + `ApiError`; always go through `getAccessibleProject` / `getProjectAccess`, with the right `minRole` for anything that changes the project; never return `storagePath`; clients can't set message `type`.
- Python: schemas in `models/schemas.py` with camelCase aliases on requests; routers in `api/`, logic in `services/`; keep `SYSTEM_PROMPT` constant (cache-friendly).
- Client: API calls only via `services/api.ts`; reuse `errorMessage`; Tailwind tokens above.
- Tests: `server/tests` (vitest), `ai-service/tests` (pytest). Keep them passing; CI runs them.
