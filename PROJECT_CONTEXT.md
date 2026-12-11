# AI Codebase Assistant — Full Project Context (Mega Prompt)

> Paste this whole file into a new Claude session before asking for changes.
> Last updated: 2026-12-11, after the RAG / security / scaling / UI / DevOps overhaul and streamed Ask AI answers.

---

## 1. What the product is

A full-stack web app where a user:

1. Registers / logs in (JWT).
2. Uploads a codebase as a `.zip` (max 50 MB).
3. Browses it: folder tree, syntax-highlighted viewer, deep links to `?tab=files&file=<path>&lines=<a>-<b>`.
4. **Indexes** it ("Generate Embeddings") → enables semantic search and Ask AI.
5. **Asks Claude** questions about the code (RAG). Answers cite `path:start-end`, and the citations are clickable.
6. Runs an **analysis** (language/size summary, saved on the project).
7. Runs a **code-quality check** with a native C++ analyzer (unused variables, long functions, complexity, line metrics).
8. Chats with teammates in a per-project Socket.io room. Messages starting with `@ai` (or sent with the "Ask AI" toggle) are also answered by Claude in the room.

Claude's answers stream token by token, both in the Ask tab and in chat.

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

**Access control:** every route and socket event that takes a projectId calls `services/projectAccess.ts → getAccessibleProject(projectId, userId, { withStoragePath? })`, which returns 404 for invalid or someone else's projects.

**Env (`config/env.ts`):** `PORT`, `NODE_ENV`, `MONGO_URI`\*, `JWT_SECRET`\*, `JWT_EXPIRES_IN`, `AI_SERVICE_URL`, `AI_SERVICE_TOKEN`, `CLIENT_URL` (comma-separated origins), `CPP_ANALYZER_PATH`, `UPLOAD_DIR`. See `server/.env.example`.

**Models**
- `User`: name, email (unique), password (bcrypt, `select:false`), role.
- `Project`: name, description, owner, language, repoUrl, `storagePath` (`select:false`, stripped from JSON), status, `metadata {totalFiles, totalLines, lastAnalyzed, embeddedAt, embeddedChunks}`, `analysis` (last /analyze result). Text index uses `language_override: "textSearchLanguage"`, because the default override broke saves with `language: "javascript"`.
- `ProjectFile` (one document per file): project, filename, path, content, language, sizeBytes. Unique on `{project, path}`.
- `ChatMessage`: project, sender, senderName, content (≤ 20000), type `user|ai|system`, `metadata {codeSnippet, language, filePath, sources[{path,startLine,endLine,score}]}`.

**REST API (`/api`)**: see README "API" table. Notable routes: `GET /projects/:id` returns the file list without contents; `GET /projects/:id/file?path=` returns one file; `POST /ask/:id/question` asks Claude, and `POST /ask/:id/question/stream` does the same as Server-Sent Events (`data: {type: sources|delta|done|error}`; both are rate-limited to 30 per 5 minutes per IP; errors before streaming starts are normal JSON errors; closing the request aborts the call to Claude); `DELETE /projects/:id` removes files, chat, disk folder and FAISS index.

**Services:** `zipService` (safe extraction: Zip Slip check via `safeJoin`, 200 MB / 5000-file caps, skips `.env*`), `aiService` (axios client for the AI service, types mirror the Python snake_case responses, plus `describeAIError`; `askStream` reads `/ask/stream` NDJSON via `parseNdjson`), `askService` (`askProjectQuestion` waits for the whole answer; `streamProjectQuestion` returns an async generator of `AskStreamEvent`s. Both validate first and throw `ApiError` before anything streams; once streaming, every failure becomes a final `error` event), `cppAnalyzerService` (finds the binary in `CPP_ANALYZER_PATH` or `cpp-analyzer/build[/Release|/Debug]`, 120 s timeout).

**Middleware:** `authenticate`, `authorize`, `uploadZip` (saves as `.zip` under `UPLOAD_DIR`), `rateLimit` (in-memory, single process).

**Socket.io (`sockets/chatHandler.ts`):** JWT handshake. `chat:join` checks project access, and a socket can only message or type in rooms it joined. Message `type` is always `user` from clients. `@ai …` triggers Claude: emits `chat:ai-thinking`, `chat:ai-start {streamId, sources}`, then `chat:ai-delta {streamId, text}` (batched every 50 ms by `sockets/batchDeltas.ts`), then the saved `ai` message as `chat:message` with the same `streamId` (the client swaps the stream for it), or `chat:ai-error {streamId}`. Presence is sent as `[{id, name}]`.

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
- `services/api.ts`: `authAPI`, `projectsAPI` (incl. `file`), `uploadAPI`, `aiAPI` (`analyze`, `embed`, `query`, `question`, `questionStream`, `cppAnalyze`), `chatAPI`. A 401 redirects to `/login` except on `/auth/*` calls. `questionStream` uses `fetch` + `lib/sse.ts` (`readSseJson`), because axios can't stream in browsers and EventSource can't POST or send headers.
- `lib/highlight.ts`: highlight.js common languages, github-dark theme. Plain text above 200 KB.
- Components: `FileTree`, `CodeViewer` (gutter, highlighted range, scroll-to-line, fixed 20 px lines), `Markdown` (GFM, highlighted fences, clickable `path:a-b` citations), `project/{FilesTab, AskTab (+SourceList, StreamingCursor), SearchTab, AnalysisTab, QualityTab}`. AskTab streams answers, has a Stop button (AbortController), and keeps partial text marked "interrupted" if the stream fails midway.
- Pages: `DashboardPage`, `ProjectViewPage` (tab and file state in URL search params), `ChatPage` (Ask AI toggle, `@ai`, streamed Markdown answers kept in a separate `streams` state until the saved message arrives, sources open the project at that line), `LoginPage`, `RegisterPage`. `ProjectViewPage` and `ChatPage` are lazy-loaded.
- Styling: dark Tailwind, `brand-*` (indigo) and `surface-*` (slate), classes `card`, `btn-primary`, `btn-secondary`, `btn-danger`, `input-field`, `label`, `.markdown`.

---

## 7. Known limitations / ideas for next steps

- ~~Ask AI answers arrive all at once~~ Done: answers stream (SSE in the Ask tab, Socket.io in chat). Still open:
  - A chat answer is saved only when it finishes, so someone who joins mid-answer sees only the rest of it.
  - A chat answer that fails midway is not saved.
  - Chat answers keep running if the asker leaves.
- Projects are single-owner; there's no sharing or invite model yet, so "team chat" is effectively one user plus other tabs or sessions.
- Rate limiting and chat presence are in-memory, so they work for one server process only (use Redis to scale out).
- JWT is kept in `localStorage`.
- The C++ analyzers are heuristics, not real parsers (consider tree-sitter or clang-tidy).
- Re-embedding is all-or-nothing; there's no incremental indexing.
- No GitHub URL import yet (`repoUrl` field exists but is unused).
- Remaining pre-existing lint item: `AuthContext.tsx` exports a hook beside a component (react-refresh rule).

---

## 8. Conventions

- Server: `asyncHandler` + `ApiError`; always go through `getAccessibleProject`; never return `storagePath`; clients can't set message `type`.
- Python: schemas in `models/schemas.py` with camelCase aliases on requests; routers in `api/`, logic in `services/`; keep `SYSTEM_PROMPT` constant (cache-friendly).
- Client: API calls only via `services/api.ts`; reuse `errorMessage`; Tailwind tokens above.
- Tests: `server/tests` (vitest), `ai-service/tests` (pytest). Keep them passing; CI runs them.
