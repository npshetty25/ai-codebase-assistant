import hljs from 'highlight.js/lib/common';
import 'highlight.js/styles/github-dark.css';

// Our language names (from the server's detectLanguage) -> highlight.js names
const ALIASES: Record<string, string> = {
  html: 'xml',
  vue: 'xml',
  svelte: 'xml',
  shell: 'bash',
  csharp: 'csharp',
  plaintext: 'plaintext',
};

// Highlighting very large files freezes the tab; show them as plain text
const MAX_HIGHLIGHT_CHARS = 200_000;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Return HTML for `code`, highlighted when the language is known. */
export function highlightCode(code: string, language?: string): string {
  const lang = ALIASES[language ?? ''] ?? language ?? '';
  if (code.length > MAX_HIGHLIGHT_CHARS || !lang || !hljs.getLanguage(lang)) {
    return escapeHtml(code);
  }
  try {
    return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(code);
  }
}
