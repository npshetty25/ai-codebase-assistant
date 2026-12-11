// Base URL of the Node server. Set VITE_SERVER_URL in client/.env to change it.
export const SERVER_URL = (import.meta.env.VITE_SERVER_URL as string | undefined)?.replace(/\/$/, '')
  || 'http://localhost:5000';

export const API_BASE = `${SERVER_URL}/api`;
