# 🤖 AI Codebase Assistant

A full-stack, AI-powered codebase analysis platform that lets you upload, explore, and semantically search codebases using natural language.

![Tech Stack](https://img.shields.io/badge/React-61DAFB?style=flat&logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat&logo=nodedotjs&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat&logo=fastapi&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=flat&logo=mongodb&logoColor=white)
![Socket.io](https://img.shields.io/badge/Socket.io-010101?style=flat&logo=socketdotio&logoColor=white)

---

## ✨ Features

- **📦 Codebase Upload** — Upload `.zip` files, automatic extraction with folder structure preservation
- **📊 AI Analysis** — Get structured summaries with language breakdowns, metrics, and insights
- **🔍 Semantic Search** — Natural language queries over your codebase using FAISS vector search
- **💬 Real-time Chat** — Socket.io powered project chat with multi-user rooms and typing indicators
- **🔐 JWT Authentication** — Secure register/login with role-based access control
- **🌙 Dark Mode UI** — Modern React frontend with Tailwind CSS glassmorphism design

## 🏗 Architecture

```
┌─────────────┐     HTTP/WS     ┌─────────────────┐     HTTP      ┌──────────────────┐
│   React UI  │ ◄─────────────► │  Node.js/Express │ ◄───────────► │  Python/FastAPI   │
│  (Tailwind) │                 │   + Socket.io    │               │  + FAISS + ST     │
└─────────────┘                 └────────┬─────────┘               └──────────────────┘
     :5173                               │                                :8000
                                         ▼
                                   ┌──────────┐
                                   │  MongoDB │
                                   └──────────┘
```

## 📁 Project Structure

```
ai-codebase-assistant/
├── client/          # React + Tailwind frontend
├── server/          # Node.js + Express + Socket.io backend
└── ai-service/      # Python + FastAPI AI engine
```

## 🚀 Quick Start

### Prerequisites
- Node.js 18+, Python 3.10+, MongoDB

### 1. Clone
```bash
git clone https://github.com/<your-username>/ai-codebase-assistant.git
cd ai-codebase-assistant
```

### 2. Backend
```bash
cd server
npm install
cp .env.example .env   # Configure your MongoDB URI and JWT secret
npm run dev             # Starts on :5000
```

### 3. AI Service
```bash
cd ai-service
python -m venv venv
.\venv\Scripts\activate    # Windows
pip install -r requirements.txt
python -m app.main         # Starts on :8000
```

### 4. Frontend
```bash
cd client
npm install
npm run dev                # Starts on :5173
```

## 📡 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/register` | Register |
| `POST` | `/api/auth/login` | Login |
| `POST` | `/api/upload/codebase` | Upload zip |
| `GET` | `/api/projects` | List projects |
| `POST` | `/api/ask/:id/analyze` | AI analysis |
| `POST` | `/api/ask/:id/embed` | Generate embeddings |
| `POST` | `/api/ask/:id/query` | Semantic search |

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React, TypeScript, Tailwind CSS, Vite |
| Backend | Node.js, Express, Socket.io, Mongoose |
| AI Engine | Python, FastAPI, sentence-transformers, FAISS |
| Database | MongoDB |
| Auth | JWT + bcrypt |

## 📄 License

MIT
