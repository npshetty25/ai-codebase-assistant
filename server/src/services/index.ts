export { extractZip, cleanupExtraction, detectLanguage, safeJoin, commonRootFolder } from "./zipService";
export type { ExtractedFile } from "./zipService";
export { importZipAsProject, importResponse, primaryLanguage } from "./projectImport";
export {
  parseGitHubUrl,
  validateRef,
  fetchRepoInfo,
  downloadRepoZip,
  MAX_ARCHIVE_BYTES,
} from "./githubService";
export { aiService, AIServiceClient, describeAIError, parseNdjson } from "./aiService";
export type {
  AskHistoryTurn,
  AskResponse,
  AskSource,
  AskStreamEvent,
  EmbedPlan,
  EmbedResponse,
  ManifestEntry,
} from "./aiService";
export { syncProjectIndex, projectFileSource } from "./embedService";
export { syncProjectFromZip, diffFiles, summarizeDiff } from "./projectSync";
export type { FileDiff, SyncSummary } from "./projectSync";
export type { EmbedSource } from "./embedService";
export { cppAnalyzerService } from "./cppAnalyzerService";
export type { CppAnalysisResult } from "./cppAnalyzerService";
export {
  getAccessibleProject,
  getProjectAccess,
  roleOf,
  hasRole,
  accessibleProjectsFilter,
} from "./projectAccess";
export type { ProjectRole } from "./projectAccess";
export { askProjectQuestion, streamProjectQuestion } from "./askService";
export { streamProjectOverview, pickOverviewFiles, overviewPriority } from "./overviewService";
export type { OverviewEvent } from "./overviewService";
