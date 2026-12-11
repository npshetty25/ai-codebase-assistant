# 🤖 AI Codebase Assistant

Upload a codebase as a `.zip`, browse it, search it in plain English, and ask Claude questions about it. Answers cite the files and lines they're based on. Teams can discuss a project in a shared chat, and Claude can answer there too.

![React](https://img.shields.io/badge/React-61DAFB?style=flat&logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat&logo=nodedotjs&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat&logo=fastapi&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=flat&logo=mongodb&logoColor=white)
![C++](https://img.shields.io/badge/C++20-00599C?style=flat&logo=cplusplus&logoColor=white)
![Claude](https://img.shields.io/badge/Claude-D97757?style=flat&logo=anthropic&logoColor=white)

## ✨ Features

- **📦 Upload**: `.zip` up to 50 MB. Skips `node_modules`, build output and `.env` files, and refuses unsafe archive paths.
- **📁 Browse**: folder tree with filter, syntax-highlighted viewer with line numbers, deep links to `?file=…&lines=…`.
- **🤖 Ask AI**: retrieval-augmented Q&A with Claude. Answers stream in as they're written, cite `path:start-end`, and each citation opens the code.
- **🔍 Semantic search**: natural-language search over code using sentence-transformers and FAISS.
- **📊 Analysis**: language breakdown and size metrics, saved with the project.
- **🧪 Code quality**: a native C++ analyzer flags unused variables, long functions and complex files.
- **💬 Team chat**: real-time Socket.io rooms per project. Tick **Ask AI**, or start a message with `@ai`, and Claude's answer streams into the room for everyone.
- **🔐 Auth**: JWT and bcrypt, every project route checks ownership, login is rate-limited.

## 🏗 Architecture

```
┌──────────────┐  HTTP + WS   ┌─────────────────────┐   HTTP (token)   ┌──────────────────────┐
│ React client │ ───────────► │ Node/Express server │ ───────────────► │ Python FastAPI       │
│ Vite  :5173  │              │ + Socket.io  :5000  │                  │ ai-service  :8000    │
└──────────────┘              └─────────┬───────────┘                  │ sentence-transformers│
                                        │ spawn                        │ FAISS · Claude API   │
                                        ├──────────► cpp-analyzer      └──────────────────────┘
                                        ▼
                                     MongoDB  (users, projects, projectfiles, chatmessages)
```

**How Ask AI works:** the question is embedded and the 8 most similar code chunks (40-line windows) are pulled from the project's FAISS index. Those chunks and the recent conversation go to Claude (`claude-opus-5-5` by default), which answers with citations.

**How streaming works:** the ai-service streams Claude's text as newline-delimited JSON (`POST /ask/stream`). The Node server relays it to the Ask tab as Server-Sent Events and to the chat room as Socket.io events. Every stream starts with the sources, then sends text pieces, and ends with `done`, whose `answer` is final. On a refusal that answer replaces the partial text. If the browser goes away, the server cancels the request to Claude.

## 🚀 Quick start with Docker

```bash
cp .env.example .env    # fill in ANTHROPIC_API_KEY, JWT_SECRET, AI_SERVICE_TOKEN
docker compose up --build
```

Open http://localhost:5173. The first "Generate Embeddings" downloads the embedding model (~90 MB).

## 🛠 Local development

Prerequisites: Node.js 20+, Python 3.10+, MongoDB, CMake and a C++20 compiler (only for the code-quality tab).

**1. AI service** (port 8000)
```bash
cd ai-service
python -m venv venv
venv\Scripts\activate            # Windows  (source venv/bin/activate elsewhere)
pip install -r requirements-dev.txt
cp .env.example .env              # set ANTHROPIC_API_KEY and AI_SERVICE_TOKEN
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
cd server && npm test              # zip safety, rate limiting
cd ai-service && pytest -q         # chunking, RAG prompt/response handling, API auth
cd client && npm run build         # type-check + build
```
CI runs all of these plus a C++ build on every push (`.github/workflows/ci.yml`).

## 📡 API

All routes are under `/api` and need `Authorization: Bearer <jwt>` except register and login.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/register`, `/auth/login` | Get a JWT (rate-limited) |
| `GET` | `/auth/me` | Current user |
| `POST` | `/upload/codebase` | Multipart: `codebase` (.zip), `name`, `description` |
| `GET` | `/projects` | Your projects |
| `GET` / `PUT` / `DELETE` | `/projects/:id` | Project with file list / update / delete everything |
| `GET` | `/projects/:id/file?path=…` | One file's content |
| `POST` | `/projects/:id/files` | Add or replace files as JSON |
| `POST` | `/ask/:id/analyze` | Language and size summary |
| `POST` | `/ask/:id/embed` | Build the search index |
| `POST` | `/ask/:id/query` | Semantic search `{ query, topK }` |
| `POST` | `/ask/:id/question` | Ask Claude `{ question, history? }`, whole answer at once |
| `POST` | `/ask/:id/question/stream` | Same body; Server-Sent Events, see below |
| `POST` | `/ask/:id/cpp-analyze` | Run the C++ analyzer |
| `GET` / `POST` | `/chat/:id/history`, `/chat/:id/message` | Chat over REST |

**Streamed answers** (`/ask/:id/question/stream`): each SSE message is `data: <JSON>`, one of
`{type:"sources", sources}`, `{type:"delta", text}` (many), `{type:"done", answer, model, stop_reason}` or `{type:"error", status, message}`.
Problems found before streaming starts (no access, not indexed, AI service down) come back as normal JSON errors.

**Socket.io events:** client sends `chat:join`, `chat:leave`, `chat:message`, `chat:typing`, `chat:stop-typing`. Server sends `chat:message`, `chat:room-info`, `chat:user-joined`, `chat:user-left`, `chat:typing`, `chat:stop-typing`, `chat:ai-thinking`, `chat:ai-error`, `chat:error`, plus, for `@ai` answers, `chat:ai-start` `{streamId, sources}` and `chat:ai-delta` `{streamId, text}`. The saved AI message then arrives as `chat:message` with the same `streamId` and replaces the streamed text.

## ⚙️ Configuration

| Variable | Where | Default | Notes |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | ai-service | none | Needed for Ask AI |
| `CLAUDE_MODEL` | ai-service | `claude-opus-5-5` | |
| `CLAUDE_EFFORT` | ai-service | `medium` | `low` … `max`: higher is more thorough but slower and costlier |
| `AI_SERVICE_TOKEN` | server + ai-service | empty | Shared secret. Set it everywhere except quick local tests |
| `CHUNK_SIZE` / `CHUNK_OVERLAP` | ai-service | `40` / `8` | Lines per search chunk. Re-index projects after changing |
| `JWT_SECRET`, `MONGO_URI` | server | none | Required |
| `CLIENT_URL` | server | `http://localhost:5173` | Comma-separate several origins |
| `VITE_SERVER_URL` | client | `http://localhost:5000` | |

## 📄 License

MIT
