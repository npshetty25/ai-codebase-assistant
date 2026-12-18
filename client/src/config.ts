// Base URL of the Node server. Set VITE_SERVER_URL in client/.env to change it.
// "/" means the server this page came from (when the server also serves the app).
const configured = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
export const SERVER_URL = configured === '/' ? '' : configured?.replace(/\/$/, '') || 'http://localhost:5000';

export const API_BASE = `${SERVER_URL}/api`;
