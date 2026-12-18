import axios from 'axios';
import { API_BASE } from '../config';
import { readSseJson } from '../lib/sse';
import type { AskStreamEvent, MemberRole, OverviewStreamEvent } from '../types';

// The session is an httpOnly cookie, sent because of withCredentials.
// X-Requested-With is required by the server on cookie-authenticated writes
// (other sites can't add it without passing CORS), as CSRF protection.
const CSRF_HEADERS = { 'X-Requested-With': 'XMLHttpRequest' };

const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
});

// ─── Interceptor: Handle 401 ────────────────────────────────
function signOutToLogin() {
  if (window.location.pathname !== '/login') window.location.href = '/login';
}

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const isAuthCall = error.config?.url?.startsWith('/auth/');
    if (error.response?.status === 401 && !isAuthCall) {
      signOutToLogin();
    }
    return Promise.reject(error);
  }
);

/**
 * POST JSON and read the Server-Sent Events reply, calling onEvent for each.
 * axios can't stream response bodies in the browser, so this uses fetch.
 * Non-2xx replies throw an error shaped like an axios one, so errorMessage()
 * shows the server's message.
 */
async function postStream<T>(
  path: string,
  body: unknown,
  onEvent: (event: T) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...CSRF_HEADERS,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    if (res.status === 401) signOutToLogin();
    let message: string | undefined;
    try {
      message = (await res.json()).message;
    } catch {
      // not JSON
    }
    throw Object.assign(new Error(message || `Request failed (${res.status})`), {
      response: { status: res.status, data: { message } },
    });
  }

  for await (const event of readSseJson<T>(res.body)) onEvent(event);
}

// ─── Auth ───────────────────────────────────────────────────
export const authAPI = {
  register: (data: { name: string; email: string; password: string }) =>
    api.post('/auth/register', data),
  login: (data: { email: string; password: string }) =>
    api.post('/auth/login', data),
  getMe: () => api.get('/auth/me'),
  logout: () => api.post('/auth/logout'),
};

// ─── Projects ───────────────────────────────────────────────
export const projectsAPI = {
  list: (page = 1, limit = 50) =>
    api.get(`/projects?page=${page}&limit=${limit}`),
  get: (id: string) => api.get(`/projects/${id}`),
  file: (id: string, path: string) =>
    api.get(`/projects/${id}/file`, { params: { path } }),
  update: (id: string, data: Record<string, unknown>) => api.put(`/projects/${id}`, data),
  delete: (id: string) => api.delete(`/projects/${id}`),
};

// ─── Upload ─────────────────────────────────────────────────
export const uploadAPI = {
  codebase: (formData: FormData) =>
    api.post('/upload/codebase', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 300000,
    }),
  /** Import a public GitHub repository. name defaults to the repo name. */
  github: (data: { repoUrl: string; branch?: string; name?: string; description?: string }) =>
    api.post('/upload/github', data, { timeout: 300000 }),
  /** Replace a project's files with a new zip; only changed files are written. */
  newVersion: (projectId: string, formData: FormData) =>
    api.post(`/upload/codebase/${projectId}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 300000,
    }),
  /** Download an imported project's repo again; branch defaults to the imported one. */
  syncGitHub: (projectId: string, branch?: string) =>
    api.post(`/upload/github/${projectId}/sync`, branch ? { branch } : {}, { timeout: 300000 }),
};

// ─── AI / Ask ───────────────────────────────────────────────
export const aiAPI = {
  analyze: (projectId: string) =>
    api.post(`/ask/${projectId}/analyze`, {}, { timeout: 120000 }),
  /** Re-embeds only changed files; full rebuilds the whole index. */
  embed: (projectId: string, opts: { full?: boolean } = {}) =>
    api.post(`/ask/${projectId}/embed`, opts.full ? { full: true } : {}, { timeout: 600000 }),
  query: (projectId: string, query: string, topK = 8) =>
    api.post(`/ask/${projectId}/query`, { query, topK }),
  question: (
    projectId: string,
    question: string,
    history: { role: 'user' | 'assistant'; content: string }[] = []
  ) =>
    api.post(`/ask/${projectId}/question`, { question, history }, { timeout: 300000 }),
  /** Ask the AI and receive the answer as it's written. */
  questionStream: (
    projectId: string,
    question: string,
    history: { role: 'user' | 'assistant'; content: string }[],
    onEvent: (event: AskStreamEvent) => void,
    signal?: AbortSignal,
    /** agent: let the AI research with tools over several steps */
    options: { agent?: boolean } = {}
  ) =>
    postStream<AskStreamEvent>(
      `/ask/${projectId}/question/stream`,
      { question, history, ...(options.agent ? { agent: true } : {}) },
      onEvent,
      signal
    ),
  /** The AI writes (or rewrites) the project's architecture overview. Editors only. */
  overviewStream: (projectId: string, onEvent: (event: OverviewStreamEvent) => void, signal?: AbortSignal) =>
    postStream<OverviewStreamEvent>(`/ask/${projectId}/overview/stream`, {}, onEvent, signal),
  cppAnalyze: (projectId: string) =>
    api.post(`/ask/${projectId}/cpp-analyze`, {}, { timeout: 180000 }),
};

// ─── Sharing ────────────────────────────────────────────────
export const teamAPI = {
  members: (projectId: string) => api.get(`/projects/${projectId}/members`),
  invite: (projectId: string, email: string, role: MemberRole) =>
    api.post(`/projects/${projectId}/invites`, { email, role }),
  revokeInvite: (projectId: string, inviteId: string) =>
    api.delete(`/projects/${projectId}/invites/${inviteId}`),
  updateMember: (projectId: string, userId: string, role: MemberRole) =>
    api.patch(`/projects/${projectId}/members/${userId}`, { role }),
  /** Remove a member (owner), or leave when userId is your own id. */
  removeMember: (projectId: string, userId: string) =>
    api.delete(`/projects/${projectId}/members/${userId}`),
  /** Make a member the owner; you become an editor. */
  transfer: (projectId: string, userId: string) =>
    api.post(`/projects/${projectId}/transfer`, { userId }),
};

export const invitesAPI = {
  mine: () => api.get('/invites'),
  accept: (inviteId: string) => api.post(`/invites/${inviteId}/accept`),
  decline: (inviteId: string) => api.post(`/invites/${inviteId}/decline`),
};

// ─── Chat ───────────────────────────────────────────────────
export const chatAPI = {
  history: (projectId: string, page = 1) =>
    api.get(`/chat/${projectId}/history?page=${page}`),
  send: (projectId: string, content: string) =>
    api.post(`/chat/${projectId}/message`, { content }),
};

export default api;
