import axios from 'axios';

const API_BASE = 'http://localhost:5000/api';

const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

// ─── Interceptor: Attach JWT token ──────────────────────────
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// ─── Interceptor: Handle 401 ────────────────────────────────
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

// ─── Auth ───────────────────────────────────────────────────
export const authAPI = {
  register: (data: { name: string; email: string; password: string }) =>
    api.post('/auth/register', data),
  login: (data: { email: string; password: string }) =>
    api.post('/auth/login', data),
  getMe: () => api.get('/auth/me'),
};

// ─── Projects ───────────────────────────────────────────────
export const projectsAPI = {
  list: (page = 1, limit = 10) =>
    api.get(`/projects?page=${page}&limit=${limit}`),
  get: (id: string) => api.get(`/projects/${id}`),
  update: (id: string, data: any) => api.put(`/projects/${id}`, data),
  delete: (id: string) => api.delete(`/projects/${id}`),
};

// ─── Upload ─────────────────────────────────────────────────
export const uploadAPI = {
  codebase: (formData: FormData) =>
    api.post('/upload/codebase', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    }),
};

// ─── AI / Ask ───────────────────────────────────────────────
export const aiAPI = {
  analyze: (projectId: string) =>
    api.post(`/ask/${projectId}/analyze`),
  embed: (projectId: string) =>
    api.post(`/ask/${projectId}/embed`, {}, { timeout: 120000 }),
  query: (projectId: string, query: string, topK = 5) =>
    api.post(`/ask/${projectId}/query`, { query, topK }),
};

// ─── Chat ───────────────────────────────────────────────────
export const chatAPI = {
  history: (projectId: string, page = 1) =>
    api.get(`/chat/${projectId}/history?page=${page}`),
  send: (projectId: string, content: string) =>
    api.post(`/chat/${projectId}/message`, { content }),
};

export default api;
