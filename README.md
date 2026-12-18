# 🤖 AI Codebase Assistant

Upload a codebase as a `.zip`, browse it, search it in plain English, and ask an AI questions about it, using a free model on Groq. Answers cite the files and lines they're based on. Teams can discuss a project in a shared chat, and the AI can answer there too.

![React](https://img.shields.io/badge/React-61DAFB?style=flat&logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat&logo=nodedotjs&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat&logo=fastapi&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=flat&logo=mongodb&logoColor=white)
![C++](https://img.shields.io/badge/C++20-00599C?style=flat&logo=cplusplus&logoColor=white)
![Groq](https://img.shields.io/badge/Groq-F55036?style=flat&logoColor=white)

## ✨ Features

- **📦 Upload**: `.zip` up to 50 MB. Skips `node_modules`, build output and `.env` files, and refuses unsafe archive paths.
- **🐙 GitHub import**: paste a public repo link (optionally a branch or tag). The repo's zip is downloaded (max 50 MB) and goes through the same checks as an upload.
- **🔄 Keep it current**: editors can **Sync from GitHub** (same or another branch) or **Upload a new version** as a zip. Only added, changed and removed files are written, and the search index is updated for just those files.
- **🗺️ Overview**: the AI reads the README, manifests, entry points and file tree and writes a guide to the project: what it is, its tech stack, an architecture diagram (Mermaid, drawn in the page), the key components, how the main flows work and where to start reading. Generated once by an editor and saved for the whole team; the project opens on it.
- **📁 Browse**: folder tree with filter, syntax-highlighted viewer with line numbers, deep links to `?file=…&lines=…`.
- **🤖 Ask AI**: retrieval-augmented Q&A with a free open model (`openai/gpt-oss-120b` on Groq by default). Answers stream in as they're written and cite `path:start-end`. Clicking a citation (or a file path) opens the code in a panel **beside** the answer, with the cited lines highlighted, so you can check it without losing your place.
- **🔬 Deep research** (a toggle in Ask AI): instead of answering from one search, the AI researches the code first. It runs keyword searches, looks for exact names, lists folders and reads files, over up to 6 rounds, then answers. You watch each step and its result as it happens, and the steps fold into one line when the answer arrives. **⚡ Quick** (one search, then the answer) is the default, because a deep answer makes several requests and free plans limit them.
- **⌨️ Command palette**: press **Ctrl/⌘ K** to jump to any project, tab or file by typing a few letters (fuzzy match), **?** for every shortcut, **Alt+1…7** to switch tabs.
- **🔍 Code search**: keyword search (BM25) over code that understands identifiers: `getUserToken` and `get_user_token` both match "user token", and "auth" finds "authentication". It runs without an embedding model, so the AI service needs only about 150 MB of RAM. Re-indexing touches only files that were added, changed or deleted (tracked by content hash), and the project shows "Index outdated" when files changed since.
- **📊 Analysis**: language breakdown and size metrics, saved with the project.
- **🧪 Code quality**: a native C++ analyzer flags unused variables, long functions and complex files.
- **💬 Team chat**: real-time Socket.io rooms per project. Tick **Ask AI**, or start a message with `@ai`, and the AI's answer streams into the room for everyone.
- **👥 Sharing**: invite people by email as **editor** or **viewer**. They accept from their dashboard and get the project, its search, Ask AI and chat. The owner can change roles, remove members, revoke invites or hand the project to a member, and members can leave. Invites expire after 14 days (inviting again renews them).
- **🔐 Auth**: bcrypt passwords and a JWT kept in an httpOnly cookie (scripts can't read it), with CSRF and WebSocket-origin checks. Every project route and chat room checks the user's role, and login is rate-limited.

## 🏗 Architecture

```
┌──────────────┐  HTTP + WS   ┌─────────────────────┐   HTTP (token)   ┌──────────────────────┐
│ React client │ ───────────► │ Node/Express server │ ───────────────► │ Python FastAPI       │
│ Vite  :5173  │              │ + Socket.io  :5000  │                  │ ai-service  :8000    │
└──────────────┘              └─────────┬───────────┘                  │ keyword search (BM25)│
                                        │ spawn                        │ Groq (LLM)           │
                                        ├──────────► cpp-analyzer      └──────────┬───────────┘
                                        ▼                                         │
                                     MongoDB ◄────────────────────────────────────┘
                   (users, projects, projectfiles, chatmessages, search indexes)
```

**How Ask AI works:** the question's meaningful words (common English words dropped) pick the 8 best-matching code chunks (40-line windows) from the project's search index. A vague question with no matches still gets the README and the start of files. Those chunks and the recent conversation go to the language model, which answers with citations.

**The AI is free:** by default it is `openai/gpt-oss-120b` on [Groq](https://console.groq.com)'s free tier: sign up, create a key at https://console.groq.com/keys and set `GROQ_API_KEY`. No card is needed. The ai-service talks to it through the OpenAI-compatible chat completions API, so any provider that speaks it works by changing `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` (for example a local [Ollama](https://ollama.com): `http://localhost:11434/v1`, key `ollama`, a model like `qwen3:8b`). Free tiers have tight limits. For this model Groq's docs listed about 8,000 tokens a minute and 200,000 a day at the time of writing (check your account's limits page). So each request is capped by `LLM_CONTEXT_CHARS` (20,000 characters by default), the client waits and retries when Groq asks it to, and a used-up quota shows a clear message. Raise `LLM_CONTEXT_CHARS` on a paid plan or a local model.

**How Deep research works:** the model gets four read-only tools (function calling) over the project's index: `search_code` (keyword search), `find_text` (exact text, case-insensitive), `list_files` and `read_file` (up to 200 numbered lines). The ai-service runs the tool loop itself, so the code never leaves your servers except as tool results sent to the model. Each step is streamed to the browser. Limits: 6 tool rounds; each result is capped at a quarter of `LLM_CONTEXT_CHARS` and all results together at `LLM_CONTEXT_CHARS`; after that the model must answer with what it found. The tools read the index, so they see the files as of the last index. Chat answers (`@ai`) use the quick mode.

**How streaming works:** the ai-service streams the model's text as newline-delimited JSON (`POST /ask/stream`). The Node server relays it to the Ask tab as Server-Sent Events and to the chat room as Socket.io events. Every stream starts with the sources, then sends text pieces, and ends with `done`, whose `answer` is final. If the provider's content filter stops an answer, that answer replaces the partial text. If the browser goes away, the server cancels the request to the model.

## 🚀 Quick start with Docker

```bash
cp .env.example .env    # fill in GROQ_API_KEY (free), JWT_SECRET, AI_SERVICE_TOKEN
docker compose up --build
```

Open http://localhost:5173.

### Host it for free (no card)

[`render.yaml`](render.yaml) deploys the app to [Render](https://render.com)'s free plan with a free [MongoDB Atlas](https://www.mongodb.com/atlas) database: two web services (the website with the API, and the AI service), no card needed. Everything is stored in MongoDB, so restarts lose nothing. Free services sleep after 15 minutes idle, and the first visit after that takes about a minute. Step by step: [deploy/DEPLOY.md](deploy/DEPLOY.md).

On your own server, `docker-compose.prod.yml` adds [Caddy](https://caddyserver.com) for HTTPS on one domain (same guide).

## 🛠 Local development

Prerequisites: Node.js 20+, Python 3.10+, MongoDB, CMake and a C++20 compiler (only for the code-quality tab).

**1. AI service** (port 8000)
```bash
cd ai-service
python -m venv venv
venv\Scripts\activate            # Windows  (source venv/bin/activate elsewhere)
pip install -r requirements-dev.txt
cp .env.example .env              # set GROQ_API_KEY (free) and AI_SERVICE_TOKEN
python -m app.main
```

**2. C++ analyzer** (optional)
```bash
cd cpp-analyzer
cmake -S . -B build              # add  -G "MinGW Makefiles"  for MinGW on Windows
cmake --build build --config Release
```
The server finds the binary in `cpp-analyzer/build/`, or set `CPP_ANALYZER_PATH`.

**3. Server** (port 5000)
```bash
cd server
npm install
cp .env.example .env              # MONGO_URI, JWT_SECRET, same AI_SERVICE_TOKEN as above
npm run migrate:files             # once, only if you have data from an older version
npm run dev
```

**4. Client** (port 5173)
```bash
cd client
npm install
npm run dev                       # VITE_SERVER_URL in client/.env if the server isn't on :5000
```

## 🧪 Tests

```bash
cd server && npm test              # access control, zip safety, sync, streaming, overview, …
cd ai-service && pytest -q         # chunking, index updates, RAG and overview prompts, API auth
cd client && npm test              # palette matching
cd client && npm run lint && npm run build   # lint, type-check + build
```
CI runs all of these plus a C++ build on every push (`.github/workflows/ci.yml`).

## 📡 API

All routes are under `/api` and need a session except register, login and logout. Browsers use the `aica_token` httpOnly cookie that login sets (writes must also send `X-Requested-With`); API clients can send `Authorization: Bearer <jwt>` with the token from the login response instead.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/register`, `/auth/login` | Sign in: sets the session cookie and returns the JWT (rate-limited) |
| `POST` | `/auth/logout` | Clear the session cookie |
| `GET` | `/auth/me` | Current user |
| `POST` | `/upload/codebase` | Multipart: `codebase` (.zip), `name`, `description` |
| `POST` | `/upload/github` | `{ repoUrl, branch?, name?, description? }` imports a public GitHub repo (10 per 15 min) |
| `POST` | `/upload/codebase/:id` | Multipart `codebase` (.zip): new version of a project, only changed files are written (editor) |
| `POST` | `/upload/github/:id/sync` | `{ branch? }` downloads an imported repo again and updates changed files (editor; shares the GitHub limit) |
| `GET` | `/projects` | Your projects and those shared with you (each has `role`) |
| `GET` / `PUT` / `DELETE` | `/projects/:id` | Project with file list and your `role` / update (editor) / delete everything (owner) |
| `GET` | `/projects/:id/file?path=…` | One file's content |
| `POST` | `/projects/:id/files` | Add or replace files as JSON (editor) |
| `GET` | `/projects/:id/members` | Owner, members, and (for the owner) pending invites |
| `POST` | `/projects/:id/invites` | Invite `{ email, role: "editor" \| "viewer" }` (owner) |
| `DELETE` | `/projects/:id/invites/:inviteId` | Revoke a pending invite (owner) |
| `PATCH` | `/projects/:id/members/:userId` | Change a member's role `{ role }` (owner) |
| `DELETE` | `/projects/:id/members/:userId` | Remove a member (owner), or leave (yourself) |
| `POST` | `/projects/:id/transfer` | Make a member the owner `{ userId }`; you become an editor (owner) |
| `GET` | `/invites` | Pending invites for your email |
| `POST` | `/invites/:inviteId/accept`, `/invites/:inviteId/decline` | Answer an invite |
| `POST` | `/ask/:id/analyze` | Language and size summary (editor) |
| `POST` | `/ask/:id/embed` | Build or update the search index (editor). Re-embeds only changed files; `{ "full": true }` rebuilds it |
| `POST` | `/ask/:id/query` | Code search `{ query, topK }` |
| `POST` | `/ask/:id/question` | Ask the AI `{ question, history? }`, whole answer at once |
| `POST` | `/ask/:id/question/stream` | Same body, plus `agent: true` for Deep research; Server-Sent Events, see below |
| `POST` | `/ask/:id/overview/stream` | The AI writes the architecture overview (editor; SSE like answers; saved on the project and returned by `GET /projects/:id`) |
| `POST` | `/ask/:id/cpp-analyze` | Run the C++ analyzer |
| `GET` / `POST` | `/chat/:id/history`, `/chat/:id/message` | Chat over REST |

**Streamed answers** (`/ask/:id/question/stream`): each SSE message is `data: <JSON>`, one of
`{type:"sources", sources}`, `{type:"delta", text}` (many), `{type:"done", answer, model, stop_reason}` or `{type:"error", status, message}`.
With `agent: true` there are also `{type:"step", id, tool, label, note}` when the model calls a tool (`note` is any text it wrote before the call; the client clears the answer text so far, since it was narration), `{type:"step_done", id, summary, is_error}` with the result, and `{type:"reset"}` (drop the text since the last step; a turn is being retried). `sources` (every place the model searched or read) comes just before `done` instead of first.
Problems found before streaming starts (no access, not indexed, AI service down) come back as normal JSON errors.
The overview stream sends the same events without `sources`; its `done` also carries `generatedAt`. Only a finished overview is saved (not a stopped or refused one).

**Socket.io events:** client sends `chat:join`, `chat:leave`, `chat:message`, `chat:typing`, `chat:stop-typing`. Server sends `chat:message`, `chat:room-info`, `chat:user-joined`, `chat:user-left`, `chat:typing`, `chat:stop-typing`, `chat:ai-thinking`, `chat:ai-error`, `chat:error`, plus, for `@ai` answers, `chat:ai-start` `{streamId, sources}` and `chat:ai-delta` `{streamId, text}`. The saved AI message then arrives as `chat:message` with the same `streamId` and replaces the streamed text. `chat:removed` `{projectId, message}` tells a socket it lost access: the user was removed, or the project was deleted.

**Roles:**

| Role | Can do |
|---|---|
| viewer | open the project and its files, search, Ask AI, run the quality check, chat |
| editor | everything a viewer can, plus edit details, add files, analyze, (re)index, generate the overview |
| owner | everything, plus delete the project and manage members and invites |

Invites are addressed to an email; nothing is mailed. The invite appears on the dashboard of whoever signs in with that address, including someone who registers later. No access gives 404, so project IDs can't be probed. Too low a role gives 403.

## ⚙️ Configuration

| Variable | Where | Default | Notes |
|---|---|---|---|
| `GROQ_API_KEY` | ai-service | none | Needed for Ask AI, the overview and chat answers. Free at https://console.groq.com/keys |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | ai-service | Groq / `GROQ_API_KEY` / `openai/gpt-oss-120b` | Any OpenAI-compatible chat completions API. `LLM_API_KEY` overrides `GROQ_API_KEY` |
| `LLM_CONTEXT_CHARS` | ai-service | `20000` | Rough characters per request (code excerpts, history, tool results, overview files). Sized for Groq's free tier; raise it on bigger plans |
| `LLM_MAX_TOKENS` / `LLM_REASONING_EFFORT` | ai-service | `4096` / `low` | Reply cap (reasoning included) and effort for reasoning models; set effort empty for models without it |
| `AI_SERVICE_TOKEN` | server + ai-service | empty | Shared secret. Set it everywhere except quick local tests |
| `CHUNK_SIZE` / `CHUNK_OVERLAP` | ai-service | `40` / `8` | Lines per search chunk. Changing these makes the next index of each project a full rebuild |
| `MONGO_URI` | ai-service | empty | Where search indexes go. Set it (the server's database is fine) on hosts whose disk is wiped on restart; without it they're JSON files in `INDEX_STORAGE_DIR` |
| `JWT_SECRET`, `MONGO_URI` | server | none | Required |
| `CLIENT_URL` | server | `http://localhost:5173` | Comma-separate several origins. Cookie sessions and chat sockets only work from these |
| `COOKIE_SECURE` | server | `true` when `NODE_ENV=production` | Send the session cookie over HTTPS only. Docker Compose sets `false`; set `true` behind HTTPS |
| `COOKIE_SAMESITE` | server | `lax` | `lax` works when app and API share a site (e.g. one host, any ports); `none` (needs HTTPS) for different sites |
| `GITHUB_TOKEN` | server | empty | Optional. Raises GitHub's limit for imports from 60 to 5000 requests/hour; no scopes needed |
| `CLIENT_DIR` | server | empty | Folder with the built client. When set, the server serves the app too (one address, as on Render) |
| `VITE_SERVER_URL` | client | `http://localhost:5000` | `/` = the server the page came from |

## 📄 License

MIT
