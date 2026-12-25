import { contextBridge, ipcRenderer, webUtils } from 'electron';

import type { IpcChannelMap, RendererApi, RendererDevApi } from '@shared/ipc';
import { PULL_REQUEST_DEEP_LINK_EVENT } from '@shared/pullRequestDeepLink';
import { isMenuCommand, MENU_COMMAND_EVENT } from '@shared/menuCommands';
import { stripIpcErrorPrefix } from '@shared/ipcErrors';

function invoke<TChannel extends keyof IpcChannelMap>(
  channel: TChannel,
  ...args: IpcChannelMap[TChannel]['args']
): Promise<IpcChannelMap[TChannel]['result']> {
  // Strip Electron's "Error invoking remote method" wrapper here so every caller that shows
  // error.message gets the main-process text without repeating the cleanup.
  return (ipcRenderer.invoke(channel, ...args) as Promise<IpcChannelMap[TChannel]['result']>).catch((error: unknown) => {
    if (error instanceof Error) error.message = stripIpcErrorPrefix(error.message);
    throw error;
  });
}

const devApi: Partial<RendererDevApi> = import.meta.env.DEV
  ? {
      listReviewGroupingBenchmarks: () => invoke('dev:review-grouping-benchmarks'),
      getReviewGroupingBenchmarkPreview: (datasetId) =>
        invoke('dev:review-grouping-preview', datasetId)
    }
  : {};

const api: RendererApi = {
  readyForPullRequestDeepLinks: () => invoke('app:pull-request-deep-links-ready'),
  getApplicationUpdateState: () => invoke('updates:get-state'),
  applyApplicationUpdate: () => invoke('updates:apply'),
  getWorkspace: () => invoke('workspace:get'),
  openRepository: () => invoke('repo:open-dialog'),
  chooseRepositoryParentDirectory: () => invoke('repo:choose-parent-directory'),
  initializeRepository: (input) => invoke('repo:initialize', input),
  cloneRepository: (input) => invoke('repo:clone', input),
  openRepositoryAtPath: (repoPath) => invoke('repo:open-path', repoPath),
  replaceRepositoryAtPath: (tabId, repoPath) => invoke('repo:replace-path', tabId, repoPath),
  recoverMissingWorktree: (tabId) => invoke('repo:recover-missing-worktree', tabId),
  activateTab: (tabId) => invoke('tabs:activate', tabId),
  reorderTab: (tabId, targetIndex) => invoke('tabs:reorder', tabId, targetIndex),
  closeTab: (tabId) => invoke('tabs:close', tabId),
  selectCommit: (tabId, selectedCommit) => invoke('tabs:select-commit', tabId, selectedCommit),
  selectFile: (tabId, selectedFile) => invoke('tabs:select-file', tabId, selectedFile),
  setSidebarCollapsed: (collapsed) => invoke('workspace:set-sidebar-collapsed', collapsed),
  setSidebarWidth: (width) => invoke('workspace:set-sidebar-width', width),
  setDetailPanelCollapsed: (collapsed) => invoke('workspace:set-detail-panel-collapsed', collapsed),
  setDetailPanelWidth: (width) => invoke('workspace:set-detail-panel-width', width),
  getRepositoryOverview: (repoPath) => invoke('repo:overview', repoPath),
  getRepositoryIcon: (repoPath) => invoke('repo:icon', repoPath),
  getCommitGraph: (repoPath, limit) => invoke('repo:graph', repoPath, limit),
  getCommitGraphWorktrees: (repoPath) => invoke('repo:graph-worktrees', repoPath),
  getCommitGraphMachines: (repoPath) => invoke('repo:graph-machines', repoPath),
  getMachineFileDiff: (repoPath, request) => invoke('repo:machine-file-diff', repoPath, request),
  getCommitGraphAvatarUrls: (repoPath, candidates) => invoke('repo:graph-avatars', repoPath, candidates),
  getCommitDetail: (repoPath, sha) => invoke('repo:commit-detail', repoPath, sha),
  getCommitSelectionDetail: (repoPath, shas) => invoke('repo:commit-selection-detail', repoPath, shas),
  getWipDetail: (repoPath) => invoke('repo:wip-detail', repoPath),
  generateCommitMessage: (repoPath) => invoke('repo:generate-commit-message', repoPath),
  getFileDiff: (repoPath, request) => invoke('repo:file-diff', repoPath, request),
  getReviewPlan: (repoPath, target) => invoke('repo:review-plan', repoPath, target),
  getAgentNotes: (repoPath) => invoke('repo:agent-notes', repoPath),
  getReviewTypeDefinition: (repoPath, input) =>
    invoke('repo:review-type-definition', repoPath, input),
  getReviewGuideState: (repoPath, sourceFingerprint) =>
    invoke('repo:review-guide-state', repoPath, sourceFingerprint),
  startReviewGuide: (repoPath, target, sourceFingerprint) =>
    invoke('repo:start-review-guide', repoPath, target, sourceFingerprint),
  setReviewProgress: (repoPath, update) => invoke('repo:set-review-progress', repoPath, update),
  getFileHistory: (repoPath, path, limit) => invoke('repo:file-history', repoPath, path, limit),
  getFileBlame: (repoPath, path, revision) => invoke('repo:file-blame', repoPath, path, revision),
  compareRefs: (repoPath, base, head) => invoke('repo:compare', repoPath, base, head),
  applyWipPatch: (repoPath, input) => invoke('repo:apply-patch', repoPath, input),
  stageFile: (repoPath, path) => invoke('repo:stage-file', repoPath, path),
  unstageFile: (repoPath, path) => invoke('repo:unstage-file', repoPath, path),
  discardFile: (repoPath, path) => invoke('repo:discard-file', repoPath, path),
  ignorePath: (repoPath, input) => invoke('repo:ignore-path', repoPath, input),
  discardAllChanges: (repoPath) => invoke('repo:discard-all', repoPath),
  openFile: (repoPath, path) => invoke('repo:open-file', repoPath, path),
  revealFile: (repoPath, path) => invoke('repo:reveal-file', repoPath, path),
  openRepositoryInApplication: (repoPath, applicationId) => invoke('repo:open-in-application', repoPath, applicationId),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  openCodexTask: (repoPath, prompt) => invoke('system:open-codex-task', repoPath, prompt),
  listExternalApplications: () => invoke('system:external-applications'),
  stageAll: (repoPath) => invoke('repo:stage-all', repoPath),
  unstageAll: (repoPath) => invoke('repo:unstage-all', repoPath),
  commitChanges: (repoPath, input) => invoke('repo:commit', repoPath, input),
  fetchRepository: (repoPath) => invoke('repo:fetch', repoPath),
  fetchRemote: (repoPath, remote) => invoke('repo:fetch-remote', repoPath, remote),
  addRemote: (repoPath, input) => invoke('repo:add-remote', repoPath, input),
  updateRemote: (repoPath, input) => invoke('repo:update-remote', repoPath, input),
  removeRemote: (repoPath, remote) => invoke('repo:remove-remote', repoPath, remote),
  pullRepository: (repoPath, input) => invoke('repo:pull', repoPath, input),
  pushRepository: (repoPath, input) => invoke('repo:push', repoPath, input),
  publishBranchWithTag: (repoPath, input) => invoke('repo:publish-branch-with-tag', repoPath, input),
  createBranch: (repoPath, input) => invoke('repo:create-branch', repoPath, input),
  renameBranch: (repoPath, input) => invoke('repo:rename-branch', repoPath, input),
  setBranchUpstream: (repoPath, input) => invoke('repo:set-branch-upstream', repoPath, input),
  deleteBranch: (repoPath, input) => invoke('repo:delete-branch', repoPath, input),
  analyzeBranchCleanup: (repoPath, input) => invoke('repo:analyze-branch-cleanup', repoPath, input),
  cleanupBranches: (repoPath, input) => invoke('repo:cleanup-branches', repoPath, input),
  analyzeArtifactCleanup: (repoPath, input) => invoke('repo:analyze-artifact-cleanup', repoPath, input),
  cleanupArtifacts: (repoPath, input) => invoke('repo:cleanup-artifacts', repoPath, input),
  refreshMaintenanceRefs: (repoPath) => invoke('repo:refresh-maintenance-refs', repoPath),
  checkoutRef: (repoPath, target) => invoke('repo:checkout', repoPath, target),
  mergeRef: (repoPath, input) => invoke('repo:merge', repoPath, input),
  createTag: (repoPath, input) => invoke('repo:create-tag', repoPath, input),
  createRelease: (repoPath, input) => invoke('repo:create-release', repoPath, input),
  pushTag: (repoPath, input) => invoke('repo:push-tag', repoPath, input),
  deleteTag: (repoPath, input) => invoke('repo:delete-tag', repoPath, input),
  stashPush: (repoPath, input) => invoke('repo:stash-push', repoPath, input),
  stashApply: (repoPath, input) => invoke('repo:stash-apply', repoPath, input),
  stashPop: (repoPath, input) => invoke('repo:stash-pop', repoPath, input),
  stashDrop: (repoPath, input) => invoke('repo:stash-drop', repoPath, input),
  cherryPick: (repoPath, shas) => invoke('repo:cherry-pick', repoPath, shas),
  revertCommit: (repoPath, sha) => invoke('repo:revert', repoPath, sha),
  resetToCommit: (repoPath, input) => invoke('repo:reset', repoPath, input),
  rebaseOnto: (repoPath, input) => invoke('repo:rebase', repoPath, input),
  getInteractiveRebasePlan: (repoPath, base) => invoke('repo:interactive-rebase-plan', repoPath, base),
  runInteractiveRebase: (repoPath, input) => invoke('repo:interactive-rebase', repoPath, input),
  resolveConflict: (repoPath, input) => invoke('repo:resolve-conflict', repoPath, input),
  getConflictFile: (repoPath, path) => invoke('repo:conflict-file', repoPath, path),
  resolveConflictFile: (repoPath, input) => invoke('repo:resolve-conflict-file', repoPath, input),
  undoOperation: (repoPath, undoId) => invoke('repo:undo', repoPath, undoId),
  cancelRepositoryOperation: (repoPath, operationId) => invoke('repo:cancel-operation', repoPath, operationId),
  getSettings: () => invoke('settings:get'),
  updateSettings: (settings) => invoke('settings:update', settings),
  getCodexAgentNotesSkillState: () => invoke('codex:agent-notes-skill-state'),
  installCodexAgentNotesSkill: () => invoke('codex:install-agent-notes-skill'),
  removeCodexAgentNotesSkill: () => invoke('codex:remove-agent-notes-skill'),
  listProfiles: () => invoke('profiles:list'),
  listGitHubAccounts: () => invoke('profiles:list-github-accounts'),
  getDashboards: (profileId) => invoke('dashboards:get', profileId),
  saveDashboard: (dashboard) => invoke('dashboards:save', dashboard),
  deleteDashboard: (profileId, dashboardId) => invoke('dashboards:delete', profileId, dashboardId),
  selectDashboard: (profileId, dashboardId) => invoke('dashboards:select', profileId, dashboardId),
  getDashboardActionAlerts: (profileId) => invoke('dashboards:alerts', profileId),
  markDashboardActionAlertsRead: (profileId, alertIds) =>
    invoke('dashboards:alerts-mark-read', profileId, alertIds),
  listMachines: () => invoke('machines:list'),
  saveMachine: (machine) => invoke('machines:save', machine),
  deleteMachine: (machineId) => invoke('machines:delete', machineId),
  testMachine: (machine) => invoke('machines:test', machine),
  getTailscaleStatus: () => invoke('machines:tailscale-status'),
  listPortainerConnections: () => invoke('portainer:connections'),
  savePortainerConnection: (connection) => invoke('portainer:connection-save', connection),
  deletePortainerConnection: (connectionId) =>
    invoke('portainer:connection-delete', connectionId),
  testPortainerConnection: (connection) =>
    invoke('portainer:connection-test', connection),
  getPortainerStackCatalog: (connectionId) =>
    invoke('portainer:stack-catalog', connectionId),
  getPortainerStackRuntime: (input) => invoke('portainer:stack-runtime', input),
  getPortainerStackImages: (input) => invoke('portainer:stack-images', input),
  getGitHubRepositories: (profileId) => invoke('github:repositories', profileId),
  getGitHubActionsRuns: (input) => invoke('github:actions-runs', input),
  getGitHubTagRuns: (input) => invoke('github:tag-runs', input),
  getGitHubWorkflowRunDetail: (input) =>
    invoke('github:workflow-run-detail', input),
  getGitHubWorkflowRunFailedLog: (input) =>
    invoke('github:workflow-run-failed-log', input),
  getGitHubPullRequestInbox: (profileId) => invoke('github:pull-request-inbox', profileId),
  getGitHubOpenPullRequests: (input) => invoke('github:open-pull-requests', input),
  getGitHubPullRequestSuggestions: (profileId) => invoke('github:pull-request-suggestions', profileId),
  retryGitHubPullRequestSuggestions: (profileId) => invoke('github:retry-pull-request-suggestions', profileId),
  getGitHubPullRequestDetail: (locator) => invoke('github:pull-request-detail', locator),
  getGitHubPullRequestReviewerCandidates: (locator) =>
    invoke('github:pull-request-reviewer-candidates', locator),
  updateGitHubPullRequestReviewer: (input) =>
    invoke('github:update-pull-request-reviewer', input),
  getGitHubPullRequestImages: (locator, sources) => invoke('github:pull-request-images', locator, sources),
  getGitHubPullRequestReviewPlan: (locator, headSha, baseSha) =>
    invoke('github:pull-request-review-plan', locator, headSha, baseSha),
  getGitHubPullRequestConflicts: (repoPath, input) =>
    invoke('github:pull-request-conflicts', repoPath, input),
  openGitHubPullRequestInApplication: (repoPath, input) =>
    invoke('github:open-pull-request-in-application', repoPath, input),
  bugFinder: (request) => invoke('bug-finder:request', request),
  getGitHubPullRequestJobStates: (locators) => invoke('github:pull-request-job-states', locators),
  getGitHubPullRequestTourState: (locator) => invoke('github:pull-request-tour-state', locator),
  startGitHubPullRequestTour: (locator, sourceFingerprint, headSha, context) =>
    invoke('github:start-pull-request-tour', locator, sourceFingerprint, headSha, context),
  submitGitHubPullRequestReview: (input) => invoke('github:submit-pull-request-review', input),
  addGitHubPullRequestComment: (input) => invoke('github:add-pull-request-comment', input),
  updateGitHubPullRequestReviewComment: (input) =>
    invoke('github:update-pull-request-review-comment', input),
  mergeGitHubPullRequest: (input) => invoke('github:merge-pull-request', input),
  markGitHubPullRequestReady: (locator) => invoke('github:mark-pull-request-ready', locator),
  saveProfile: (profile) => invoke('profiles:save', profile),
  activateProfile: (profileId) => invoke('profiles:activate', profileId),
  assignProfile: (repoPath, profileId) => invoke('repo:assign-profile', repoPath, profileId),
  onRepositoryChanged: (listener) => {
    const channel = 'repo:changed';
    const wrappedListener = (_event: Electron.IpcRendererEvent, event: Parameters<typeof listener>[0]): void => {
      listener(event);
    };

    ipcRenderer.on(channel, wrappedListener);
    return () => ipcRenderer.removeListener(channel, wrappedListener);
  },
  onOperationProgress: (listener) => {
    const channel = 'repo:operation-progress';
    const wrappedListener = (_event: Electron.IpcRendererEvent, event: Parameters<typeof listener>[0]): void => {
      listener(event);
    };

    ipcRenderer.on(channel, wrappedListener);
    return () => ipcRenderer.removeListener(channel, wrappedListener);
  },
  onDashboardActionAlertsChanged: (listener) => {
    const channel = 'dashboards:alerts-changed';
    const wrappedListener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof listener>[0]): void => {
      listener(state);
    };

    ipcRenderer.on(channel, wrappedListener);
    return () => ipcRenderer.removeListener(channel, wrappedListener);
  },
  onApplicationUpdateStateChanged: (listener) => {
    const channel = 'updates:state-changed';
    const wrappedListener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof listener>[0]): void => {
      listener(state);
    };

    ipcRenderer.on(channel, wrappedListener);
    return () => ipcRenderer.removeListener(channel, wrappedListener);
  },
  onMenuCommand: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, command: unknown): void => {
      if (isMenuCommand(command)) {
        listener(command);
      }
    };

    ipcRenderer.on(MENU_COMMAND_EVENT, wrappedListener);
    return () => ipcRenderer.removeListener(MENU_COMMAND_EVENT, wrappedListener);
  },
  onOpenPullRequestDeepLink: (listener) => {
    const wrappedListener = (
      _event: Electron.IpcRendererEvent,
      target: Parameters<typeof listener>[0]
    ): void => {
      listener(target);
    };

    ipcRenderer.on(PULL_REQUEST_DEEP_LINK_EVENT, wrappedListener);
    return () =>
      ipcRenderer.removeListener(PULL_REQUEST_DEEP_LINK_EVENT, wrappedListener);
  },
  ...devApi
};

contextBridge.exposeInMainWorld('api', api);
