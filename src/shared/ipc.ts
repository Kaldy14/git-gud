import type { CommitGraphWorktrees } from './graph';
import type { BugFinderRequest, BugFinderResult } from './bugFinder';
import type { PullRequestTourContext, PullRequestTourState } from './pullRequestTour';
import type { ArtifactCleanupInput, ArtifactCleanupPlan, ArtifactCleanupResult, BranchCleanupInput, BranchCleanupOptions, BranchCleanupPlan, BranchCleanupResult } from './maintenance';
import type {
  ApplicationUpdateState,
  AppSettings,
  AppSettingsInput,
  CodexAgentNotesSkillState,
  CommitGraphAvatarCandidate,
  CommitGraphPage,
  DashboardActionAlertState,
  DashboardInput,
  DashboardState,
  GitAgentNote,
  GitCommitDetail,
  GitCommitSelectionDetail,
  GitCommitInput,
  GitCheckoutTarget,
  GitConflictActionInput,
  GitConflictFile,
  GitConflictFileResolutionInput,
  GitCreateBranchInput,
  GitDeleteBranchInput,
  GitFileDiff,
  GitFileDiffRequest,
  GitFileBlame,
  GitFileHistory,
  GitComparison,
  GitInteractiveRebaseInput,
  GitInteractiveRebasePlan,
  GitIgnoreInput,
  GitMergeInput,
  GitOperationResult,
  GitOperationCancellationResult,
  GitOperationProgressEvent,
  GitPatchApplyInput,
  GitPullInput,
  GitReleaseCreateInput,
  GitRemoteCreateInput,
  GitRemoteUpdateInput,
  GitHubCliAccount,
  GitHubActionsRuns,
  GitHubActionsRunsInput,
  GitHubTagRun,
  GitHubTagRunsInput,
  GitHubWorkflowRunDetail,
  GitHubWorkflowRunFailureInput,
  GitHubOpenPullRequestsInput,
  GitHubPullRequestActionResult,
  GitHubPullRequestConflictDetails,
  GitHubPullRequestConflictInput,
  GitHubPullRequestDetail,
  GitHubPullRequestInbox,
  GitHubPullRequestSuggestions,
  GitHubPullRequestLocator,
  GitHubPullRequestMergeInput,
  GitHubPullRequestReviewerCandidate,
  GitHubPullRequestReviewerUpdateInput,
  GitHubPullRequestReviewInput,
  GitHubPullRequestCommentInput,
  GitHubPullRequestReviewCommentUpdateInput,
  GitHubPullRequestSummary,
  GitHubRepositorySummary,
  GitProfile,
  GitPublishBranchWithTagInput,
  GitPushInput,
  GitRebaseInput,
  GitRepositoryOverview,
  GitReviewPlan,
  GitReviewGuideState,
  GitReviewProgressUpdate,
  GitReviewTarget,
  GitReviewTypeDefinitionInput,
  GitReviewTypeDefinitionResult,
  ReviewGroupingBenchmarkPreview,
  ReviewGroupingBenchmarkSummary,
  GitRenameBranchInput,
  GitSetBranchUpstreamInput,
  GitResetInput,
  GitStashPushInput,
  GitStashRefInput,
  GitTagCreateInput,
  GitTagDeleteInput,
  GitTagPushInput,
  GitWipDetail,
  PortainerConnection,
  PortainerConnectionInput,
  RemoteMachine,
  RemoteMachineFileDiffRequest,
  RemoteMachineInput,
  RemoteMachineTestResult,
  TailscaleStatus,
  CommitGraphMachines,
  PortainerConnectionTestResult,
  PortainerStackCatalog,
  PortainerStackImages,
  PortainerStackImagesInput,
  PortainerStackRuntime,
  PortainerStackStatusInput,
  RepoChangedEvent,
  WorkspaceState
} from './types';
import type {
  ExternalApplication,
  ExternalApplicationId,
  OpenPullRequestInApplicationInput,
  OpenPullRequestInApplicationResult
} from './externalApplications';
import type { MenuCommand } from './menuCommands';
import type { PullRequestDeepLinkTarget } from './pullRequestDeepLink';

export type RepositoryInitializeInput = {
  parentDirectory: string;
  name: string;
  defaultBranch: string;
};

export type RepositoryCloneInput = {
  parentDirectory: string;
  sourceUrl: string;
  directoryName?: string;
};

export type GitHubPullRequestJobStatesResult = {
  tours: PullRequestTourState[];
  bugFinders: BugFinderResult[];
};

export const MAX_PULL_REQUEST_IMAGES = 12;
export const MAX_GITHUB_TAG_RUN_BATCH = 25;

export type IpcChannelMap = {
  'app:pull-request-deep-links-ready': {
    args: [];
    result: PullRequestDeepLinkTarget[];
  };
  'updates:get-state': {
    args: [];
    result: ApplicationUpdateState;
  };
  'updates:apply': {
    args: [];
    result: ApplicationUpdateState;
  };
  'workspace:get': {
    args: [];
    result: WorkspaceState;
  };
  'repo:open-dialog': {
    args: [];
    result: WorkspaceState | null;
  };
  'repo:choose-parent-directory': {
    args: [];
    result: string | null;
  };
  'repo:initialize': {
    args: [input: RepositoryInitializeInput];
    result: WorkspaceState;
  };
  'repo:clone': {
    args: [input: RepositoryCloneInput];
    result: WorkspaceState;
  };
  'repo:open-path': {
    args: [repoPath: string];
    result: WorkspaceState;
  };
  'repo:replace-path': {
    args: [tabId: string, repoPath: string];
    result: WorkspaceState;
  };
  'repo:recover-missing-worktree': {
    args: [tabId: string];
    result: WorkspaceState | null;
  };
  'tabs:activate': {
    args: [tabId: string];
    result: WorkspaceState;
  };
  'tabs:reorder': {
    args: [tabId: string, targetIndex: number];
    result: WorkspaceState;
  };
  'tabs:close': {
    args: [tabId: string];
    result: WorkspaceState;
  };
  'tabs:select-commit': {
    args: [tabId: string, selectedCommit: string | undefined];
    result: WorkspaceState;
  };
  'tabs:select-file': {
    args: [tabId: string, selectedFile: string | undefined];
    result: WorkspaceState;
  };
  'workspace:set-sidebar-collapsed': {
    args: [collapsed: boolean];
    result: WorkspaceState;
  };
  'workspace:set-sidebar-width': {
    args: [width: number];
    result: WorkspaceState;
  };
  'workspace:set-detail-panel-collapsed': {
    args: [collapsed: boolean];
    result: WorkspaceState;
  };
  'workspace:set-detail-panel-width': {
    args: [width: number];
    result: WorkspaceState;
  };
  'repo:overview': {
    args: [repoPath: string];
    result: GitRepositoryOverview;
  };
  'repo:icon': {
    args: [repoPath: string];
    result: string | undefined;
  };
  'repo:graph': {
    args: [repoPath: string, limit?: number];
    result: CommitGraphPage;
  };
  'repo:graph-worktrees': {
    args: [repoPath: string];
    result: CommitGraphWorktrees;
  };
  'repo:graph-machines': {
    args: [repoPath: string];
    result: CommitGraphMachines;
  };
  'repo:machine-file-diff': {
    args: [repoPath: string, request: RemoteMachineFileDiffRequest];
    result: string;
  };
  'repo:graph-avatars': {
    args: [repoPath: string, candidates: CommitGraphAvatarCandidate[]];
    result: Record<string, string>;
  };
  'repo:commit-detail': {
    args: [repoPath: string, sha: string];
    result: GitCommitDetail;
  };
  'repo:commit-selection-detail': {
    args: [repoPath: string, shas: string[]];
    result: GitCommitSelectionDetail;
  };
  'repo:wip-detail': {
    args: [repoPath: string];
    result: GitWipDetail;
  };
  'repo:generate-commit-message': {
    args: [repoPath: string];
    result: string;
  };
  'repo:file-diff': {
    args: [repoPath: string, request: GitFileDiffRequest];
    result: GitFileDiff;
  };
  'repo:review-plan': {
    args: [repoPath: string, target: GitReviewTarget];
    result: GitReviewPlan;
  };
  'repo:agent-notes': {
    args: [repoPath: string];
    result: GitAgentNote[];
  };
  'repo:review-type-definition': {
    args: [repoPath: string, input: GitReviewTypeDefinitionInput];
    result: GitReviewTypeDefinitionResult | undefined;
  };
  'dev:review-grouping-benchmarks': {
    args: [];
    result: ReviewGroupingBenchmarkSummary[];
  };
  'dev:review-grouping-preview': {
    args: [datasetId: string];
    result: ReviewGroupingBenchmarkPreview;
  };
  'repo:review-guide-state': {
    args: [repoPath: string, sourceFingerprint: string];
    result: GitReviewGuideState;
  };
  'repo:start-review-guide': {
    args: [repoPath: string, target: GitReviewTarget, sourceFingerprint: string];
    result: GitReviewGuideState;
  };
  'repo:set-review-progress': {
    args: [repoPath: string, update: GitReviewProgressUpdate];
    result: string[];
  };
  'repo:file-history': {
    args: [repoPath: string, path: string, limit?: number];
    result: GitFileHistory;
  };
  'repo:file-blame': {
    args: [repoPath: string, path: string, revision?: string];
    result: GitFileBlame;
  };
  'repo:compare': {
    args: [repoPath: string, base: string, head: string];
    result: GitComparison;
  };
  'repo:apply-patch': {
    args: [repoPath: string, input: GitPatchApplyInput];
    result: GitOperationResult;
  };
  'repo:stage-file': {
    args: [repoPath: string, path: string];
    result: GitOperationResult;
  };
  'repo:unstage-file': {
    args: [repoPath: string, path: string];
    result: GitOperationResult;
  };
  'repo:discard-file': {
    args: [repoPath: string, path: string];
    result: GitOperationResult;
  };
  'repo:ignore-path': {
    args: [repoPath: string, input: GitIgnoreInput];
    result: GitOperationResult;
  };
  'repo:discard-all': {
    args: [repoPath: string];
    result: GitOperationResult;
  };
  'repo:open-file': {
    args: [repoPath: string, path: string];
    result: GitOperationResult;
  };
  'repo:reveal-file': {
    args: [repoPath: string, path: string];
    result: GitOperationResult;
  };
  'repo:open-in-application': {
    args: [repoPath: string, applicationId: ExternalApplicationId];
    result: GitOperationResult;
  };
  'system:open-codex-task': {
    args: [repoPath: string, prompt: string];
    result: void;
  };
  'system:external-applications': {
    args: [];
    result: ExternalApplication[];
  };
  'repo:stage-all': {
    args: [repoPath: string];
    result: GitOperationResult;
  };
  'repo:unstage-all': {
    args: [repoPath: string];
    result: GitOperationResult;
  };
  'repo:commit': {
    args: [repoPath: string, input: GitCommitInput];
    result: GitOperationResult;
  };
  'repo:fetch': {
    args: [repoPath: string];
    result: GitOperationResult;
  };
  'repo:fetch-remote': {
    args: [repoPath: string, remote: string];
    result: GitOperationResult;
  };
  'repo:add-remote': {
    args: [repoPath: string, input: GitRemoteCreateInput];
    result: GitOperationResult;
  };
  'repo:update-remote': {
    args: [repoPath: string, input: GitRemoteUpdateInput];
    result: GitOperationResult;
  };
  'repo:remove-remote': {
    args: [repoPath: string, remote: string];
    result: GitOperationResult;
  };
  'repo:pull': {
    args: [repoPath: string, input: GitPullInput];
    result: GitOperationResult;
  };
  'repo:push': {
    args: [repoPath: string, input: GitPushInput];
    result: GitOperationResult;
  };
  'repo:publish-branch-with-tag': {
    args: [repoPath: string, input: GitPublishBranchWithTagInput];
    result: GitOperationResult;
  };
  'repo:create-branch': {
    args: [repoPath: string, input: GitCreateBranchInput];
    result: GitOperationResult;
  };
  'repo:rename-branch': {
    args: [repoPath: string, input: GitRenameBranchInput];
    result: GitOperationResult;
  };
  'repo:set-branch-upstream': {
    args: [repoPath: string, input: GitSetBranchUpstreamInput];
    result: GitOperationResult;
  };
  'repo:delete-branch': {
    args: [repoPath: string, input: GitDeleteBranchInput];
    result: GitOperationResult;
  };
  'repo:analyze-branch-cleanup': {
    args: [repoPath: string, input: BranchCleanupOptions];
    result: BranchCleanupPlan;
  };
  'repo:cleanup-branches': {
    args: [repoPath: string, input: BranchCleanupInput];
    result: BranchCleanupResult;
  };
  'repo:analyze-artifact-cleanup': {
    args: [repoPath: string, input: { olderThanDays: number }];
    result: ArtifactCleanupPlan;
  };
  'repo:cleanup-artifacts': {
    args: [repoPath: string, input: ArtifactCleanupInput];
    result: ArtifactCleanupResult;
  };
  'repo:refresh-maintenance-refs': {
    args: [repoPath: string];
    result: GitOperationResult;
  };
  'repo:checkout': {
    args: [repoPath: string, target: GitCheckoutTarget];
    result: GitOperationResult;
  };
  'repo:merge': {
    args: [repoPath: string, input: GitMergeInput];
    result: GitOperationResult;
  };
  'repo:create-tag': {
    args: [repoPath: string, input: GitTagCreateInput];
    result: GitOperationResult;
  };
  'repo:create-release': {
    args: [repoPath: string, input: GitReleaseCreateInput];
    result: GitOperationResult;
  };
  'repo:push-tag': {
    args: [repoPath: string, input: GitTagPushInput];
    result: GitOperationResult;
  };
  'repo:delete-tag': {
    args: [repoPath: string, input: GitTagDeleteInput];
    result: GitOperationResult;
  };
  'repo:stash-push': {
    args: [repoPath: string, input: GitStashPushInput];
    result: GitOperationResult;
  };
  'repo:stash-apply': {
    args: [repoPath: string, input: GitStashRefInput];
    result: GitOperationResult;
  };
  'repo:stash-pop': {
    args: [repoPath: string, input: GitStashRefInput];
    result: GitOperationResult;
  };
  'repo:stash-drop': {
    args: [repoPath: string, input: GitStashRefInput];
    result: GitOperationResult;
  };
  'repo:cherry-pick': {
    args: [repoPath: string, shas: string[]];
    result: GitOperationResult;
  };
  'repo:revert': {
    args: [repoPath: string, sha: string];
    result: GitOperationResult;
  };
  'repo:reset': {
    args: [repoPath: string, input: GitResetInput];
    result: GitOperationResult;
  };
  'repo:rebase': {
    args: [repoPath: string, input: GitRebaseInput];
    result: GitOperationResult;
  };
  'repo:interactive-rebase-plan': {
    args: [repoPath: string, base: string];
    result: GitInteractiveRebasePlan;
  };
  'repo:interactive-rebase': {
    args: [repoPath: string, input: GitInteractiveRebaseInput];
    result: GitOperationResult;
  };
  'repo:resolve-conflict': {
    args: [repoPath: string, input: GitConflictActionInput];
    result: GitOperationResult;
  };
  'repo:conflict-file': {
    args: [repoPath: string, path: string];
    result: GitConflictFile;
  };
  'repo:resolve-conflict-file': {
    args: [repoPath: string, input: GitConflictFileResolutionInput];
    result: GitOperationResult;
  };
  'repo:undo': {
    args: [repoPath: string, undoId: string];
    result: GitOperationResult;
  };
  'repo:cancel-operation': {
    args: [repoPath: string, operationId: string];
    result: GitOperationCancellationResult;
  };
  'settings:get': {
    args: [];
    result: AppSettings;
  };
  'settings:update': {
    args: [settings: AppSettingsInput];
    result: AppSettings;
  };
  'codex:agent-notes-skill-state': {
    args: [];
    result: CodexAgentNotesSkillState;
  };
  'codex:install-agent-notes-skill': {
    args: [];
    result: CodexAgentNotesSkillState;
  };
  'codex:remove-agent-notes-skill': {
    args: [];
    result: CodexAgentNotesSkillState;
  };
  'profiles:list': {
    args: [];
    result: GitProfile[];
  };
  'profiles:list-github-accounts': {
    args: [];
    result: GitHubCliAccount[];
  };
  'dashboards:get': {
    args: [profileId: string];
    result: DashboardState;
  };
  'dashboards:save': {
    args: [dashboard: DashboardInput];
    result: DashboardState;
  };
  'dashboards:delete': {
    args: [profileId: string, dashboardId: string];
    result: DashboardState;
  };
  'dashboards:select': {
    args: [profileId: string, dashboardId: string];
    result: DashboardState;
  };
  'dashboards:alerts': {
    args: [profileId: string];
    result: DashboardActionAlertState;
  };
  'dashboards:alerts-mark-read': {
    args: [profileId: string, alertIds: string[]];
    result: DashboardActionAlertState;
  };
  'machines:list': {
    args: [];
    result: RemoteMachine[];
  };
  'machines:save': {
    args: [machine: RemoteMachineInput];
    result: RemoteMachine[];
  };
  'machines:delete': {
    args: [machineId: string];
    result: RemoteMachine[];
  };
  'machines:test': {
    args: [machine: RemoteMachineInput];
    result: RemoteMachineTestResult;
  };
  'machines:tailscale-status': {
    args: [];
    result: TailscaleStatus;
  };
  'portainer:connections': {
    args: [];
    result: PortainerConnection[];
  };
  'portainer:connection-save': {
    args: [connection: PortainerConnectionInput];
    result: PortainerConnection[];
  };
  'portainer:connection-delete': {
    args: [connectionId: string];
    result: PortainerConnection[];
  };
  'portainer:connection-test': {
    args: [connection: PortainerConnectionInput];
    result: PortainerConnectionTestResult;
  };
  'portainer:stack-catalog': {
    args: [connectionId: string];
    result: PortainerStackCatalog;
  };
  'portainer:stack-runtime': {
    args: [input: PortainerStackStatusInput];
    result: PortainerStackRuntime;
  };
  'portainer:stack-images': {
    args: [input: PortainerStackImagesInput];
    result: PortainerStackImages;
  };
  'github:repositories': {
    args: [profileId: string];
    result: GitHubRepositorySummary[];
  };
  'github:actions-runs': {
    args: [input: GitHubActionsRunsInput];
    result: GitHubActionsRuns;
  };
  'github:tag-runs': {
    args: [input: GitHubTagRunsInput];
    result: GitHubTagRun[][];
  };
  'github:workflow-run-detail': {
    args: [input: GitHubWorkflowRunFailureInput];
    result: GitHubWorkflowRunDetail;
  };
  'github:workflow-run-failed-log': {
    args: [input: GitHubWorkflowRunFailureInput];
    result: string;
  };
  'github:pull-request-inbox': {
    args: [profileId: string];
    result: GitHubPullRequestInbox;
  };
  'github:open-pull-requests': {
    args: [input: GitHubOpenPullRequestsInput];
    result: GitHubPullRequestSummary[];
  };
  'github:pull-request-suggestions': {
    args: [profileId: string];
    result: GitHubPullRequestSuggestions;
  };
  'github:retry-pull-request-suggestions': {
    args: [profileId: string];
    result: void;
  };
  'github:pull-request-detail': {
    args: [locator: GitHubPullRequestLocator];
    result: GitHubPullRequestDetail;
  };
  'github:pull-request-reviewer-candidates': {
    args: [locator: GitHubPullRequestLocator];
    result: GitHubPullRequestReviewerCandidate[];
  };
  'github:update-pull-request-reviewer': {
    args: [input: GitHubPullRequestReviewerUpdateInput];
    result: GitHubPullRequestActionResult;
  };
  'github:pull-request-images': {
    args: [locator: GitHubPullRequestLocator, sources: string[]];
    result: Record<string, string>;
  };
  'github:pull-request-review-plan': {
    args: [locator: GitHubPullRequestLocator, headSha: string, baseSha: string];
    result: GitReviewPlan;
  };
  'github:pull-request-conflicts': {
    args: [repoPath: string, input: GitHubPullRequestConflictInput];
    result: GitHubPullRequestConflictDetails;
  };
  'github:open-pull-request-in-application': {
    args: [repoPath: string, input: OpenPullRequestInApplicationInput];
    result: OpenPullRequestInApplicationResult;
  };
  'bug-finder:request': { args: [request: BugFinderRequest]; result: BugFinderResult };
  'github:pull-request-job-states': {
    args: [locators: GitHubPullRequestLocator[]];
    result: GitHubPullRequestJobStatesResult;
  };
  'github:pull-request-tour-state': {
    args: [locator: GitHubPullRequestLocator];
    result: PullRequestTourState;
  };
  'github:start-pull-request-tour': {
    args: [locator: GitHubPullRequestLocator, sourceFingerprint: string, headSha: string, context: PullRequestTourContext];
    result: PullRequestTourState;
  };
  'github:submit-pull-request-review': {
    args: [input: GitHubPullRequestReviewInput];
    result: GitHubPullRequestActionResult;
  };
  'github:add-pull-request-comment': {
    args: [input: GitHubPullRequestCommentInput];
    result: GitHubPullRequestActionResult;
  };
  'github:update-pull-request-review-comment': {
    args: [input: GitHubPullRequestReviewCommentUpdateInput];
    result: GitHubPullRequestActionResult;
  };
  'github:merge-pull-request': {
    args: [input: GitHubPullRequestMergeInput];
    result: GitHubPullRequestActionResult;
  };
  'github:mark-pull-request-ready': {
    args: [locator: GitHubPullRequestLocator];
    result: GitHubPullRequestActionResult;
  };
  'profiles:save': {
    args: [profile: GitProfile];
    result: GitProfile[];
  };
  'profiles:activate': {
    args: [profileId: string | undefined];
    result: WorkspaceState;
  };
  'repo:assign-profile': {
    args: [repoPath: string, profileId: string | undefined];
    result: WorkspaceState;
  };
};

export type IpcChannelName = keyof IpcChannelMap;

export type RendererDevApi = {
  listReviewGroupingBenchmarks: () => Promise<ReviewGroupingBenchmarkSummary[]>;
  getReviewGroupingBenchmarkPreview: (
    datasetId: string
  ) => Promise<ReviewGroupingBenchmarkPreview>;
};

export type RendererApi = {
  readyForPullRequestDeepLinks: () => Promise<PullRequestDeepLinkTarget[]>;
  getApplicationUpdateState: () => Promise<ApplicationUpdateState>;
  applyApplicationUpdate: () => Promise<ApplicationUpdateState>;
  getWorkspace: () => Promise<WorkspaceState>;
  openRepository: () => Promise<WorkspaceState | null>;
  chooseRepositoryParentDirectory: () => Promise<string | null>;
  initializeRepository: (input: RepositoryInitializeInput) => Promise<WorkspaceState>;
  cloneRepository: (input: RepositoryCloneInput) => Promise<WorkspaceState>;
  openRepositoryAtPath: (repoPath: string) => Promise<WorkspaceState>;
  replaceRepositoryAtPath: (tabId: string, repoPath: string) => Promise<WorkspaceState>;
  recoverMissingWorktree: (tabId: string) => Promise<WorkspaceState | null>;
  activateTab: (tabId: string) => Promise<WorkspaceState>;
  reorderTab: (tabId: string, targetIndex: number) => Promise<WorkspaceState>;
  closeTab: (tabId: string) => Promise<WorkspaceState>;
  selectCommit: (tabId: string, selectedCommit: string | undefined) => Promise<WorkspaceState>;
  selectFile: (tabId: string, selectedFile: string | undefined) => Promise<WorkspaceState>;
  setSidebarCollapsed: (collapsed: boolean) => Promise<WorkspaceState>;
  setSidebarWidth: (width: number) => Promise<WorkspaceState>;
  setDetailPanelCollapsed: (collapsed: boolean) => Promise<WorkspaceState>;
  setDetailPanelWidth: (width: number) => Promise<WorkspaceState>;
  getRepositoryOverview: (repoPath: string) => Promise<GitRepositoryOverview>;
  getRepositoryIcon: (repoPath: string) => Promise<string | undefined>;
  getCommitGraph: (repoPath: string, limit?: number) => Promise<CommitGraphPage>;
  getCommitGraphWorktrees: (repoPath: string) => Promise<CommitGraphWorktrees>;
  getCommitGraphMachines: (repoPath: string) => Promise<CommitGraphMachines>;
  getMachineFileDiff: (repoPath: string, request: RemoteMachineFileDiffRequest) => Promise<string>;
  getCommitGraphAvatarUrls: (repoPath: string, candidates: CommitGraphAvatarCandidate[]) => Promise<Record<string, string>>;
  getCommitDetail: (repoPath: string, sha: string) => Promise<GitCommitDetail>;
  getCommitSelectionDetail: (repoPath: string, shas: string[]) => Promise<GitCommitSelectionDetail>;
  getWipDetail: (repoPath: string) => Promise<GitWipDetail>;
  generateCommitMessage: (repoPath: string) => Promise<string>;
  getFileDiff: (repoPath: string, request: GitFileDiffRequest) => Promise<GitFileDiff>;
  getReviewPlan: (repoPath: string, target: GitReviewTarget) => Promise<GitReviewPlan>;
  getAgentNotes: (repoPath: string) => Promise<GitAgentNote[]>;
  getReviewTypeDefinition: (
    repoPath: string,
    input: GitReviewTypeDefinitionInput
  ) => Promise<GitReviewTypeDefinitionResult | undefined>;
  getReviewGuideState: (repoPath: string, sourceFingerprint: string) => Promise<GitReviewGuideState>;
  startReviewGuide: (
    repoPath: string,
    target: GitReviewTarget,
    sourceFingerprint: string
  ) => Promise<GitReviewGuideState>;
  setReviewProgress: (repoPath: string, update: GitReviewProgressUpdate) => Promise<string[]>;
  getFileHistory: (repoPath: string, path: string, limit?: number) => Promise<GitFileHistory>;
  getFileBlame: (repoPath: string, path: string, revision?: string) => Promise<GitFileBlame>;
  compareRefs: (repoPath: string, base: string, head: string) => Promise<GitComparison>;
  applyWipPatch: (repoPath: string, input: GitPatchApplyInput) => Promise<GitOperationResult>;
  stageFile: (repoPath: string, path: string) => Promise<GitOperationResult>;
  unstageFile: (repoPath: string, path: string) => Promise<GitOperationResult>;
  discardFile: (repoPath: string, path: string) => Promise<GitOperationResult>;
  ignorePath: (repoPath: string, input: GitIgnoreInput) => Promise<GitOperationResult>;
  discardAllChanges: (repoPath: string) => Promise<GitOperationResult>;
  openFile: (repoPath: string, path: string) => Promise<GitOperationResult>;
  revealFile: (repoPath: string, path: string) => Promise<GitOperationResult>;
  openRepositoryInApplication: (repoPath: string, applicationId: ExternalApplicationId) => Promise<GitOperationResult>;
  /** Resolves a dropped file or folder to its filesystem path; empty for non-file drops. */
  getPathForFile: (file: File) => string;
  openCodexTask: (repoPath: string, prompt: string) => Promise<void>;
  listExternalApplications: () => Promise<ExternalApplication[]>;
  stageAll: (repoPath: string) => Promise<GitOperationResult>;
  unstageAll: (repoPath: string) => Promise<GitOperationResult>;
  commitChanges: (repoPath: string, input: GitCommitInput) => Promise<GitOperationResult>;
  fetchRepository: (repoPath: string) => Promise<GitOperationResult>;
  fetchRemote: (repoPath: string, remote: string) => Promise<GitOperationResult>;
  addRemote: (repoPath: string, input: GitRemoteCreateInput) => Promise<GitOperationResult>;
  updateRemote: (repoPath: string, input: GitRemoteUpdateInput) => Promise<GitOperationResult>;
  removeRemote: (repoPath: string, remote: string) => Promise<GitOperationResult>;
  pullRepository: (repoPath: string, input: GitPullInput) => Promise<GitOperationResult>;
  pushRepository: (repoPath: string, input: GitPushInput) => Promise<GitOperationResult>;
  publishBranchWithTag: (
    repoPath: string,
    input: GitPublishBranchWithTagInput
  ) => Promise<GitOperationResult>;
  createBranch: (repoPath: string, input: GitCreateBranchInput) => Promise<GitOperationResult>;
  renameBranch: (repoPath: string, input: GitRenameBranchInput) => Promise<GitOperationResult>;
  setBranchUpstream: (
    repoPath: string,
    input: GitSetBranchUpstreamInput
  ) => Promise<GitOperationResult>;
  deleteBranch: (repoPath: string, input: GitDeleteBranchInput) => Promise<GitOperationResult>;
  analyzeBranchCleanup: (repoPath: string, input: BranchCleanupOptions) => Promise<BranchCleanupPlan>;
  cleanupBranches: (repoPath: string, input: BranchCleanupInput) => Promise<BranchCleanupResult>;
  analyzeArtifactCleanup: (repoPath: string, input: { olderThanDays: number }) => Promise<ArtifactCleanupPlan>;
  cleanupArtifacts: (repoPath: string, input: ArtifactCleanupInput) => Promise<ArtifactCleanupResult>;
  refreshMaintenanceRefs: (repoPath: string) => Promise<GitOperationResult>;
  checkoutRef: (repoPath: string, target: GitCheckoutTarget) => Promise<GitOperationResult>;
  mergeRef: (repoPath: string, input: GitMergeInput) => Promise<GitOperationResult>;
  createTag: (repoPath: string, input: GitTagCreateInput) => Promise<GitOperationResult>;
  createRelease: (repoPath: string, input: GitReleaseCreateInput) => Promise<GitOperationResult>;
  pushTag: (repoPath: string, input: GitTagPushInput) => Promise<GitOperationResult>;
  deleteTag: (repoPath: string, input: GitTagDeleteInput) => Promise<GitOperationResult>;
  stashPush: (repoPath: string, input: GitStashPushInput) => Promise<GitOperationResult>;
  stashApply: (repoPath: string, input: GitStashRefInput) => Promise<GitOperationResult>;
  stashPop: (repoPath: string, input: GitStashRefInput) => Promise<GitOperationResult>;
  stashDrop: (repoPath: string, input: GitStashRefInput) => Promise<GitOperationResult>;
  cherryPick: (repoPath: string, shas: string[]) => Promise<GitOperationResult>;
  revertCommit: (repoPath: string, sha: string) => Promise<GitOperationResult>;
  resetToCommit: (repoPath: string, input: GitResetInput) => Promise<GitOperationResult>;
  rebaseOnto: (repoPath: string, input: GitRebaseInput) => Promise<GitOperationResult>;
  getInteractiveRebasePlan: (repoPath: string, base: string) => Promise<GitInteractiveRebasePlan>;
  runInteractiveRebase: (repoPath: string, input: GitInteractiveRebaseInput) => Promise<GitOperationResult>;
  resolveConflict: (repoPath: string, input: GitConflictActionInput) => Promise<GitOperationResult>;
  getConflictFile: (repoPath: string, path: string) => Promise<GitConflictFile>;
  resolveConflictFile: (repoPath: string, input: GitConflictFileResolutionInput) => Promise<GitOperationResult>;
  undoOperation: (repoPath: string, undoId: string) => Promise<GitOperationResult>;
  cancelRepositoryOperation: (repoPath: string, operationId: string) => Promise<GitOperationCancellationResult>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (settings: AppSettingsInput) => Promise<AppSettings>;
  getCodexAgentNotesSkillState: () => Promise<CodexAgentNotesSkillState>;
  installCodexAgentNotesSkill: () => Promise<CodexAgentNotesSkillState>;
  removeCodexAgentNotesSkill: () => Promise<CodexAgentNotesSkillState>;
  listProfiles: () => Promise<GitProfile[]>;
  listGitHubAccounts: () => Promise<GitHubCliAccount[]>;
  getDashboards: (profileId: string) => Promise<DashboardState>;
  saveDashboard: (dashboard: DashboardInput) => Promise<DashboardState>;
  deleteDashboard: (profileId: string, dashboardId: string) => Promise<DashboardState>;
  selectDashboard: (profileId: string, dashboardId: string) => Promise<DashboardState>;
  getDashboardActionAlerts: (profileId: string) => Promise<DashboardActionAlertState>;
  markDashboardActionAlertsRead: (
    profileId: string,
    alertIds: string[]
  ) => Promise<DashboardActionAlertState>;
  listMachines: () => Promise<RemoteMachine[]>;
  saveMachine: (machine: RemoteMachineInput) => Promise<RemoteMachine[]>;
  deleteMachine: (machineId: string) => Promise<RemoteMachine[]>;
  testMachine: (machine: RemoteMachineInput) => Promise<RemoteMachineTestResult>;
  getTailscaleStatus: () => Promise<TailscaleStatus>;
  listPortainerConnections: () => Promise<PortainerConnection[]>;
  savePortainerConnection: (
    connection: PortainerConnectionInput
  ) => Promise<PortainerConnection[]>;
  deletePortainerConnection: (connectionId: string) => Promise<PortainerConnection[]>;
  testPortainerConnection: (
    connection: PortainerConnectionInput
  ) => Promise<PortainerConnectionTestResult>;
  getPortainerStackCatalog: (connectionId: string) => Promise<PortainerStackCatalog>;
  getPortainerStackRuntime: (
    input: PortainerStackStatusInput
  ) => Promise<PortainerStackRuntime>;
  getPortainerStackImages: (
    input: PortainerStackImagesInput
  ) => Promise<PortainerStackImages>;
  getGitHubRepositories: (profileId: string) => Promise<GitHubRepositorySummary[]>;
  getGitHubActionsRuns: (input: GitHubActionsRunsInput) => Promise<GitHubActionsRuns>;
  getGitHubTagRuns: (input: GitHubTagRunsInput) => Promise<GitHubTagRun[][]>;
  getGitHubWorkflowRunDetail: (
    input: GitHubWorkflowRunFailureInput
  ) => Promise<GitHubWorkflowRunDetail>;
  getGitHubWorkflowRunFailedLog: (input: GitHubWorkflowRunFailureInput) => Promise<string>;
  getGitHubPullRequestInbox: (profileId: string) => Promise<GitHubPullRequestInbox>;
  getGitHubOpenPullRequests: (input: GitHubOpenPullRequestsInput) => Promise<GitHubPullRequestSummary[]>;
  getGitHubPullRequestSuggestions: (profileId: string) => Promise<GitHubPullRequestSuggestions>;
  retryGitHubPullRequestSuggestions: (profileId: string) => Promise<void>;
  getGitHubPullRequestDetail: (locator: GitHubPullRequestLocator) => Promise<GitHubPullRequestDetail>;
  getGitHubPullRequestReviewerCandidates: (
    locator: GitHubPullRequestLocator
  ) => Promise<GitHubPullRequestReviewerCandidate[]>;
  updateGitHubPullRequestReviewer: (
    input: GitHubPullRequestReviewerUpdateInput
  ) => Promise<GitHubPullRequestActionResult>;
  getGitHubPullRequestImages: (
    locator: GitHubPullRequestLocator,
    sources: string[]
  ) => Promise<Record<string, string>>;
  getGitHubPullRequestReviewPlan: (
    locator: GitHubPullRequestLocator,
    headSha: string,
    baseSha: string
  ) => Promise<GitReviewPlan>;
  getGitHubPullRequestConflicts: (
    repoPath: string,
    input: GitHubPullRequestConflictInput
  ) => Promise<GitHubPullRequestConflictDetails>;
  openGitHubPullRequestInApplication: (
    repoPath: string,
    input: OpenPullRequestInApplicationInput
  ) => Promise<OpenPullRequestInApplicationResult>;
  bugFinder: (request: BugFinderRequest) => Promise<BugFinderResult>;
  getGitHubPullRequestJobStates: (
    locators: GitHubPullRequestLocator[]
  ) => Promise<GitHubPullRequestJobStatesResult>;
  getGitHubPullRequestTourState: (locator: GitHubPullRequestLocator) => Promise<PullRequestTourState>;
  startGitHubPullRequestTour: (
    locator: GitHubPullRequestLocator,
    sourceFingerprint: string,
    headSha: string,
    context: PullRequestTourContext
  ) => Promise<PullRequestTourState>;
  submitGitHubPullRequestReview: (input: GitHubPullRequestReviewInput) => Promise<GitHubPullRequestActionResult>;
  addGitHubPullRequestComment: (input: GitHubPullRequestCommentInput) => Promise<GitHubPullRequestActionResult>;
  updateGitHubPullRequestReviewComment: (input: GitHubPullRequestReviewCommentUpdateInput) => Promise<GitHubPullRequestActionResult>;
  mergeGitHubPullRequest: (input: GitHubPullRequestMergeInput) => Promise<GitHubPullRequestActionResult>;
  markGitHubPullRequestReady: (locator: GitHubPullRequestLocator) => Promise<GitHubPullRequestActionResult>;
  saveProfile: (profile: GitProfile) => Promise<GitProfile[]>;
  activateProfile: (profileId: string | undefined) => Promise<WorkspaceState>;
  assignProfile: (repoPath: string, profileId: string | undefined) => Promise<WorkspaceState>;
  onRepositoryChanged: (listener: (event: RepoChangedEvent) => void) => () => void;
  onOperationProgress: (listener: (event: GitOperationProgressEvent) => void) => () => void;
  onMenuCommand: (listener: (command: MenuCommand) => void) => () => void;
  onDashboardActionAlertsChanged: (
    listener: (state: DashboardActionAlertState) => void
  ) => () => void;
  onApplicationUpdateStateChanged: (
    listener: (state: ApplicationUpdateState) => void
  ) => () => void;
  onOpenPullRequestDeepLink: (
    listener: (target: PullRequestDeepLinkTarget) => void
  ) => () => void;
} & Partial<RendererDevApi>;
