/** The tabs of the project page, in order (Alt+1… switches between them). */
export const PROJECT_TABS = [
  { id: 'overview', label: '🗺️ Overview', title: 'Overview' },
  { id: 'files', label: '📁 Files', title: 'Files' },
  { id: 'ask', label: '🤖 Ask AI', title: 'Ask AI' },
  { id: 'search', label: '🔍 Search', title: 'Search' },
  { id: 'analysis', label: '📊 Analysis', title: 'Analysis' },
  { id: 'quality', label: '🧪 Code Quality', title: 'Code Quality' },
  { id: 'team', label: '👥 Team', title: 'Team' },
] as const;

export type ProjectTabId = (typeof PROJECT_TABS)[number]['id'];
