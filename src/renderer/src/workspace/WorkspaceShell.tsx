import type { ReactElement, SetStateAction } from 'react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Beaker,
  Cherry,
  Cloud,
  FileClock,
  FolderOpen,
  FolderX,
  GitBranch,
  GitBranchMinus,
  GitCommitHorizontal,
  GitCompareArrows,
  GitMerge,
  Keyboard,
  Link2,
  PanelLeftClose,
  PanelRightClose,
  PencilLine,
  RefreshCw,
  Rocket,
  RotateCcw,
  Rows3,
  SearchCode,
  Settings,
  Tag,
  Trash2,
  Workflow,
  X
} from 'lucide-react';
import { useWorkerPool } from '@pierre/diffs/react';
import { useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';

import { ApplicationIcon } from '@renderer/components/applications/ApplicationIcon';
import {
  loadPreferredApplication,
  repositoryApplicationStorageKey,
  repositoryApplications,
  savePreferredApplication,
  selectApplication
} from '@renderer/components/applications/preferredApplication';
import { CommitDetailPanel } from '@renderer/components/commit/CommitDetailPanel';
import { RepositoryDropOverlay } from '@renderer/components/start/RepositoryDropOverlay';
import { MachineFileDiffView, MachineWipPanel, type MachineFileSelection } from '@renderer/components/machines/MachineWipPanel';
import { machineFileGroups } from '@renderer/components/machines/machineFiles';
import type { DiffStyle, WipDiffScope } from '@renderer/components/commit/fileDetailUtils';
import type { ReviewViewState } from '@renderer/components/review/reviewViewState';
import { applyDiffSyntaxTheme } from '@renderer/components/diff/diffTheme';
import { GraphView } from '@renderer/components/graph/GraphView';
import { branchNameFromRemoteRef } from '@renderer/lib/gitRefs';
import { suggestNextTagName } from '@renderer/lib/tagSuggestion';
import { confirmPullRequestLeave, requestPullRequestLeave } from '@renderer/components/github/workspace/pullRequestLeaveGuard';
import type { RepositoryInspectorMode } from '@renderer/components/inspection/RepositoryInspectorDialog';
import { CommandDialog, type CommandDialogConfig, type CommandDialogValues } from '@renderer/components/operations/CommandDialog';
import { buildRepositoryRepairPrompt, isRepositoryCorruptionError } from '@renderer/lib/repositoryRepair';
import { ipcErrorMessage } from '@renderer/lib/ipcErrors';
import { ConflictBanner } from '@renderer/components/operations/ConflictBanner';
import { OperationErrorNotice } from '@renderer/components/operations/OperationErrorNotice';
import { OperationLog, type OperationLogEntry } from '@renderer/components/operations/OperationLog';
import {
  applyOperationFailure,
  applyOperationProgress,
  createOptimisticOperationEntry
} from '@renderer/components/operations/operationProgress';
import { PushRejectedBanner } from '@renderer/components/operations/PushRejectedBanner';
import { QuickJumpDialog, type PaletteAction } from '@renderer/components/operations/QuickJumpDialog';
import { StashDialog } from '@renderer/components/operations/StashDialog';
import { Sidebar } from '@renderer/components/sidebar/Sidebar';
import { StartPage } from '@renderer/components/start/StartPage';
import { StatusBar } from '@renderer/components/statusbar/StatusBar';
import { selectBackgroundOperationStatus } from '@renderer/components/statusbar/backgroundOperationStatus';
import {
  COMPACT_WORKSPACE_WIDTH,
  MAX_SIDEBAR_FLYOUT_WIDTH,
  NO_COMPACT_DETAIL_CHOICE,
  resolveWorkspacePanels,
  workspacePanelCaps,
  type CompactDetailChoice
} from '@renderer/workspace/panelLayout';
import { TabStrip } from '@renderer/components/tabs/TabStrip';
import { Toolbar } from '@renderer/components/toolbar/Toolbar';
import {
  canLoadMoreCommitGraph,
  initialCommitGraphLimit,
  nextCommitGraphLimit
} from '@renderer/queries/commitGraphPaging';
import {
  clearRepositoryQueries,
  fetchCommitGraphPage,
  fetchCommitGraphContaining,
  invalidateMachineQueries,
  invalidateRepositoryQueries,
  prepareLinkedWorktreeGraphTransition,
  prepareRepositoryForProfileTransition,
  repositoryOverviewQueryKey,
  useCommitGraph,
  useCommitGraphMachines,
  useMachines,
  useRepositoryChangeInvalidation,
  useRepositoryOverview
} from '@renderer/queries/repository';
import {
  dashboardsQueryKey,
  gitHubPullRequestDetailQueryOptions,
  gitHubPullRequestInboxQueryOptions,
  useDashboards,
  useGitHubOpenPullRequests,
  useGitHubPullRequestInbox,
  useGitHubPullRequestSuggestions
} from '@renderer/queries/github';
import {
  markDashboardActionAlertsRead,
  useDashboardActionAlerts,
  useDashboardActionsMonitor
} from '@renderer/queries/dashboardAlerts';
import { useWorkspaceStore } from '@renderer/state/workspace';
import { remoteBranchDeleteTarget, resolveRemoteBranchForLocalBranch } from '@renderer/workspace/branchDeletion';
import {
  commitSubjectsForShas,
  resolveSelectedGraphRow,
  syncWipGraphRow
} from '@renderer/workspace/selection';
import {
  EMPTY_BRANCH_VISIBILITY,
  filterGraphRowsByBranchVisibility,
  loadBranchVisibilityByRepository,
  saveBranchVisibilityByRepository,
  toggleBranchVisibility,
  type BranchVisibilityState
} from '@renderer/workspace/branchVisibility';
import {
  resolveLocalBranchActivation,
  resolveRemoteBranchActivation
} from '@renderer/workspace/branchActivation';
import type { CheckoutTransition } from '@renderer/workspace/checkoutTransition';
import { createRepositoryOperationQueue } from '@renderer/workspace/repositoryOperationQueue';
import {
  adjacentTabStop,
  listTabStops,
  rememberClosedRepository,
  tabDigitFromKeyboardEvent,
  tabStopForDigit,
  tabsToClose,
  type TabStop
} from '@renderer/workspace/tabNavigation';
import type { ExternalApplication } from '@shared/externalApplications';
import type { MenuCommand } from '@shared/menuCommands';
import {
  combineOpenPullRequests,
  gitHubTagRepository,
  indexPullRequestsByBranch,
  indexPullRequestsBySha,
  repositoryMatchesGitHubRepository,
  repositoryMatchesPullRequest
} from '@renderer/workspace/pullRequestBranches';
import {
  createPushPlan,
  createPushRejectionPrompt,
  isNonFastForwardPushError,
  type PushRejectionPrompt
} from '@renderer/workspace/pushRejection';
import {
  createLocalResetPlan,
  isSavedInStashesMessage,
  resolvePullFailure,
  resolveStashedOperationFailure,
  stashAndPullDialogItems,
  withSavedInStashesNote,
  type OperationFailureState
} from '@renderer/workspace/pullRecovery';
import { dashboardProfileId } from '@shared/dashboard';
import type { RepositoryCloneInput, RepositoryInitializeInput } from '@shared/ipc';
import type { PullRequestDeepLinkTarget } from '@shared/pullRequestDeepLink';
import type {
  AppSettings,
  CodexAgentNotesSkillState,
  CommitGraphRow,
  Dashboard,
  DashboardState,
  GitConflictActionInput,
  GitDeleteBranchInput,
  GitFileChangeDetail,
  GitIgnoreInput,
  GitInteractiveRebaseInput,
  GitInteractiveRebasePlan,
  GitOperationResult,
  GitPullInput,
  GitHubPullRequestSummary,
  GitHubWorkflowRun,
  GitProfile,
  GitRepositoryOverview,
  GitRemote,
  GitRemoteBranchRef,
  GitReviewTarget,
  RepoProfileState,
  GitResetInput,
  GitStashRefInput,
  GitStashPushInput,
  GitTagDeleteInput,
  PrimarySyncOperation,
  RemoteMachine,
  RemoteMachineRepository
} from '@shared/types';
import { codeFontStack, createDefaultAppSettings } from '@shared/settings';
import { DEFAULT_DETAIL_PANEL_WIDTH, DEFAULT_SIDEBAR_WIDTH } from '@shared/workspace';
import { isRepositoryUnavailableError } from '@shared/repositoryAvailability';
import {
  appendPullRequestDeepLinkTarget,
  findPullRequestForDeepLink,
  profilesForPullRequestDeepLink,
  pullRequestDeepLinkTargetKey
} from '@renderer/workspace/pullRequestDeepLinkNavigation';

const emptyGraphRows: CommitGraphRow[] = [];
const emptySelectedShas: string[] = [];
const EMPTY_MACHINES: RemoteMachine[] = [];
const EMPTY_MACHINE_SNAPSHOTS: RemoteMachineRepository[] = [];
const PULL_REQUEST_DIFF_STYLE_KEY = 'github:pull-requests';
const FileFocusView = lazy(async () => {
  const module = await import('@renderer/components/diff/FileFocusView');
  return { default: module.FileFocusView };
});
const ConflictResolver = lazy(async () => {
  const module = await import('@renderer/components/conflicts/ConflictResolver');
  return { default: module.ConflictResolver };
});
const ReviewView = lazy(async () => {
  const module = await import('@renderer/components/review/ReviewView');
  return { default: module.ReviewView };
});
const DashboardView = lazy(async () => {
  const module = await import('@renderer/components/dashboard/DashboardView');
  return { default: module.DashboardView };
});
const WorkflowRunView = lazy(async () => {
  const module = await import('@renderer/components/github/WorkflowRunView');
  return { default: module.WorkflowRunView };
});
const PullRequestInboxView = lazy(async () => {
  const module = await import('@renderer/components/github/PullRequestInboxView');
  return { default: module.PullRequestInboxView };
});
const PullRequestWorkspace = lazy(async () => {
  const module = await import('@renderer/components/github/workspace/PullRequestWorkspace');
  return { default: module.PullRequestWorkspace };
});
const InteractiveRebaseDialog = lazy(async () => {
  const module = await import('@renderer/components/rebase/InteractiveRebaseDialog');
  return { default: module.InteractiveRebaseDialog };
});
const RepositoryInspectorDialog = lazy(async () => {
  const module = await import('@renderer/components/inspection/RepositoryInspectorDialog');
  return { default: module.RepositoryInspectorDialog };
});
const RepositoryMaintenanceDialog = lazy(async () => {
  const module = await import('@renderer/components/maintenance/RepositoryMaintenanceDialog');
  return { default: module.RepositoryMaintenanceDialog };
});
const SettingsPanel = lazy(async () => {
  const module = await import('@renderer/components/settings/SettingsPanel');
  return { default: module.SettingsPanel };
});
const ReviewBenchmarkExplorer = import.meta.env.DEV
  ? lazy(async () => {
      const module = await import('@renderer/components/review/ReviewBenchmarkExplorer');
      return { default: module.ReviewBenchmarkExplorer };
    })
  : undefined;

type GraphPaginationState =
  | { repoPath: string; status: 'loading'; machineRevealSequence?: number }
  | { repoPath: string; status: 'error'; message: string };

type InteractiveRebaseDialogState = {
  base: string;
  initialSquashShas?: string[];
  plan?: GitInteractiveRebasePlan;
  isLoading: boolean;
  isRunning: boolean;
  errorMessage?: string;
};

const emptyExternalApplications: ExternalApplication[] = [];

type TabCommandState = {
  isModalOpen: boolean;
  stops: TabStop[];
  activate: (stop: TabStop) => void;
  run: (command: MenuCommand) => void;
};

type ShortcutState = {
  isBlocked: boolean;
  // A GitHub view covers the graph, so Mod+F belongs to that view (the pull request diff search).
  isGitHubViewOpen: boolean;
  onFetch: () => void;
  onPush: () => void;
  onToggleDiffStyle: () => void;
  onOpenQuickJump: () => void;
  onOpenCommitSearch: () => void;
  onFocusSidebarFilter: () => void;
};

type RepositoryInspectorState = {
  repoPath: string;
  mode: RepositoryInspectorMode;
  path?: string;
};

type RepositoryMaintenanceState = {
  repoPath: string;
  repoName: string;
};

type StashDialogState = {
  repoPath: string;
  activeTabEpoch: number;
  files: GitFileChangeDetail[];
  defaultMessage: string;
  initialPaths?: string[];
};

type RepositoryOperationOptions = {
  repoPath?: string;
  retryable?: boolean;
  background?: boolean;
  checkout?: Omit<CheckoutTransition, 'phase'>;
  onFailure?: (failure: { repoPath: string; message: string }) => void;
  /** Decides how a failure stays on screen; called before the error reaches the log. */
  failureState?: (message: string) => OperationFailureState | undefined;
  /** Replaced only once the operation really starts, so a refused start keeps this card. */
  replacesEntryId?: string;
  /** A failed pull may still have fetched or checked out, so the repository is re-read. */
  refreshOnFailure?: boolean;
  savesChangesInStashes?: boolean;
};

type PullOperation = {
  label: string;
  mode: GitPullInput['mode'];
  expectedBranch?: string;
  upstream?: string;
  repoPath?: string;
  /** Runs first inside the same operation, such as the checkout of checkout-and-pull. */
  prepare?: (repoPath: string) => Promise<void>;
  checkout?: Omit<CheckoutTransition, 'phase'>;
};

type ActiveRepositoryOperation = {
  id: string;
  repoPath: string;
  label: string;
  phase: 'running' | 'refreshing';
  background?: boolean;
  checkout?: Omit<CheckoutTransition, 'phase'>;
};

type ProfileTransitionIdentity = {
  label: string;
  color: string;
};

type ProfileTransitionState = {
  from: ProfileTransitionIdentity;
  to: ProfileTransitionIdentity;
  phase: 'loading' | 'revealing';
};

type GitHubWorkspaceView =
  | { kind: 'dashboard'; dashboardId?: string }
  | {
      kind: 'workflow-run';
      dashboardId?: string;
      profileId: string;
      owner: string;
      repository: string;
      run: GitHubWorkflowRun;
    }
  | { kind: 'inbox' }
  | { kind: 'review'; pullRequest: GitHubPullRequestSummary; openGuide?: boolean; openBugFinder?: boolean };

const PROFILE_TRANSITION_MIN_MS = 240;
const PROFILE_TRANSITION_EXIT_MS = 180;

function DashboardActionsMonitor({
  dashboards,
  isDashboardVisible,
  profileId,
  onRunningCountChange
}: {
  dashboards: Dashboard[];
  isDashboardVisible: boolean;
  profileId: string | undefined;
  onRunningCountChange: (count: number) => void;
}): null {
  const runningCount = useDashboardActionsMonitor(
    profileId,
    dashboards,
    isDashboardVisible
  );

  useEffect(() => {
    onRunningCountChange(runningCount);
  }, [onRunningCountChange, runningCount]);

  return null;
}

export function WorkspaceShell(): ReactElement {
  const {
    workspace,
    isLoading,
    errorMessage,
    initialize,
    openRepository,
    openRepositoryAtPath,
    chooseRepositoryParentDirectory,
    initializeRepository,
    cloneRepository,
    replaceRepositoryAtPath,
    recoverMissingWorktree,
    activateTab,
    reorderTab,
    closeTab,
    selectCommit,
    selectFile,
    setSidebarCollapsed,
    setSidebarWidth,
    setDetailPanelCollapsed,
    setDetailPanelWidth,
    activateProfile,
    clearError
  } = useWorkspaceStore();
  const diffWorkerPool = useWorkerPool();
  const [graphLimitByTab, setGraphLimitByTab] = useState<Record<string, number>>({});
  const [graphPaginationByTab, setGraphPaginationByTab] = useState<Record<string, GraphPaginationState>>({});
  const graphPageLoadsRef = useRef(new Set<string>());
  const [graphScrollResetByTab, setGraphScrollResetByTab] = useState<Record<string, number>>({});
  const [branchVisibilityByRepository, setBranchVisibilityByRepository] = useState<
    Record<string, BranchVisibilityState>
  >(() => loadBranchVisibilityByRepository(window.localStorage));
  const [bulkSelectionByTab, setBulkSelectionByTab] = useState<Record<string, string[]>>({});
  const [diffStyleByTab, setDiffStyleByTab] = useState<Record<string, DiffStyle>>({});
  const [wipScopeByTab, setWipScopeByTab] = useState<Record<string, Record<string, WipDiffScope>>>({});
  const [commitComposerFocusByTab, setCommitComposerFocusByTab] = useState<Record<string, number>>({});
  const [fileFocusByTab, setFileFocusByTab] = useState<Record<string, number>>({});
  const [reviewTargetByTab, setReviewTargetByTab] = useState<Partial<Record<string, GitReviewTarget>>>({});
  const reviewViewStateByTabRef = useRef<Partial<Record<string, ReviewViewState>>>({});
  const [operationLogEntries, setOperationLogEntries] = useState<OperationLogEntry[]>([]);
  const [activeRepositoryOperations, setActiveRepositoryOperations] = useState<
    Record<string, ActiveRepositoryOperation>
  >({});
  const [interactiveRebaseDialog, setInteractiveRebaseDialog] = useState<InteractiveRebaseDialogState>();
  const [commandDialog, setCommandDialog] = useState<CommandDialogConfig>();
  const [stashDialog, setStashDialog] = useState<StashDialogState>();
  const [pushRejectionPrompt, setPushRejectionPrompt] = useState<PushRejectionPrompt>();
  const [settings, setSettings] = useState<AppSettings>(createDefaultAppSettings());
  const [profiles, setProfiles] = useState<GitProfile[]>([]);
  const [hasLoadedProfiles, setHasLoadedProfiles] = useState(false);
  const [pullRequestDeepLinkQueue, setPullRequestDeepLinkQueue] = useState<
    PullRequestDeepLinkTarget[]
  >([]);
  const [pullRequestDeepLinkError, setPullRequestDeepLinkError] = useState<string>();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'profiles'>();
  const [isSettingsSaving, setIsSettingsSaving] = useState(false);
  const [settingsErrorMessage, setSettingsErrorMessage] = useState<string>();
  const [codexSkillState, setCodexSkillState] = useState<CodexAgentNotesSkillState>();
  const [isCodexSkillBusy, setIsCodexSkillBusy] = useState(false);
  const [codexSkillErrorMessage, setCodexSkillErrorMessage] = useState<string>();
  const [isQuickJumpOpen, setIsQuickJumpOpen] = useState(false);
  const [isCommitSearchOpen, setIsCommitSearchOpen] = useState(false);
  const [commitSearchFocusSignal, setCommitSearchFocusSignal] = useState(0);
  const [repositoryInspector, setRepositoryInspector] = useState<RepositoryInspectorState>();
  const [repositoryMaintenance, setRepositoryMaintenance] = useState<RepositoryMaintenanceState>();
  const [sidebarWidthDraft, setSidebarWidthDraft] = useState<number>();
  const [detailPanelWidthDraft, setDetailPanelWidthDraft] = useState<number>();
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [compactSidebarOpen, setCompactSidebarOpen] = useState(false);
  const [compactDetail, setCompactDetail] = useState<CompactDetailChoice>(NO_COMPACT_DETAIL_CHOICE);
  const [sidebarFilterFocusSignal, setSidebarFilterFocusSignal] = useState(0);
  const [profileTransition, setProfileTransition] = useState<ProfileTransitionState>();
  const [gitHubWorkspaceView, setGitHubWorkspaceViewNow] = useState<GitHubWorkspaceView>();
  // Every change of view can take the reader out of an open pull request (title-bar tabs, Start,
  // dashboards, deep links, profile switch), so it asks first when one of its editors holds unsaved text.
  // A handler that changes more than the view asks once for its whole body (`leavePullRequestThen`) and
  // then uses `setGitHubWorkspaceViewNow`, so "Keep editing" cancels all of it and nothing asks twice.
  const setGitHubWorkspaceView = useCallback(
    (next: SetStateAction<GitHubWorkspaceView | undefined>) =>
      requestPullRequestLeave(() => setGitHubWorkspaceViewNow(next)),
    []
  );
  const [isStartTabOpen, setIsStartTabOpen] = useState(true);
  const [isStartTabActive, setIsStartTabActive] = useState(true);
  const [isReviewBenchmarkOpen, setIsReviewBenchmarkOpen] = useState(false);
  const [reviewBenchmarkDiffStyle, setReviewBenchmarkDiffStyle] =
    useState<DiffStyle>('unified');
  const [recoveringRepoPath, setRecoveringRepoPath] = useState<string>();
  const initialSurfaceResolvedRef = useRef(false);
  const recoveryAttemptsRef = useRef(new Set<string>());
  const repositoryOperationQueueRef = useRef(createRepositoryOperationQueue());
  const openingPullRequestDeepLinkRef = useRef<string | undefined>(undefined);
  const operationRetryActionsRef = useRef(
    new Map<
      string,
      {
        label: string;
        action: (repoPath: string) => Promise<GitOperationResult>;
        repoPath: string;
        retryable: true;
      }
    >()
  );
  const operationStartGuardRef = useRef(new Set<string>());
  const shortcutStateRef = useRef<ShortcutState>({
    isBlocked: false,
    isGitHubViewOpen: false,
    onFetch: () => {},
    onPush: () => {},
    onToggleDiffStyle: () => {},
    onOpenQuickJump: () => {},
    onOpenCommitSearch: () => {},
    onFocusSidebarFilter: () => {}
  });
  const recentlyClosedRepositoriesRef = useRef<string[]>([]);
  const externalApplicationsQuery = useQuery({
    queryKey: ['system', 'external-applications'],
    queryFn: () => window.api.listExternalApplications(),
    staleTime: Number.POSITIVE_INFINITY
  });
  const externalApplications = useMemo(
    () => repositoryApplications(externalApplicationsQuery.data ?? emptyExternalApplications),
    [externalApplicationsQuery.data]
  );
  // Until a repository app is chosen, reuse the editor picked for pull requests.
  const [repositoryApplicationId, setRepositoryApplicationId] = useState(
    () =>
      loadPreferredApplication(window.localStorage, repositoryApplicationStorageKey) ??
      loadPreferredApplication(window.localStorage)
  );
  const repositoryApplication = selectApplication(externalApplications, repositoryApplicationId);
  const tabCommandsRef = useRef<TabCommandState>({
    isModalOpen: false,
    stops: [],
    activate: () => {},
    run: () => {}
  });
  const queryClient = useQueryClient();

  useEffect(() => {
    saveBranchVisibilityByRepository(window.localStorage, branchVisibilityByRepository);
  }, [branchVisibilityByRepository]);

  const workspaceActiveTab = useMemo(
    () => workspace.tabs.find((tab) => tab.id === workspace.activeTabId),
    [workspace.activeTabId, workspace.tabs]
  );
  const activeTab = isStartTabActive ? undefined : workspaceActiveTab;
  const activeTabContextRef = useRef({ path: activeTab?.path, epoch: 0 });
  if (activeTabContextRef.current.path !== activeTab?.path) {
    activeTabContextRef.current = {
      path: activeTab?.path,
      epoch: activeTabContextRef.current.epoch + 1
    };
  }
  const activeTabEpoch = activeTabContextRef.current.epoch;
  const visibleStashDialog =
    stashDialog && stashDialog.repoPath === activeTab?.path && stashDialog.activeTabEpoch === activeTabEpoch
      ? stashDialog
      : undefined;
  const localMutationCount = useIsMutating({ mutationKey: ['repository-mutation', activeTab?.path] });
  const initialGraphLimit = initialCommitGraphLimit(settings.graphPageSize);
  const graphLimit = activeTab ? (graphLimitByTab[activeTab.id] ?? initialGraphLimit) : initialGraphLimit;
  const workspaceTabsRef = useRef(workspace.tabs);
  useEffect(() => {
    workspaceTabsRef.current = workspace.tabs;
  }, [workspace.tabs]);
  const relatedRepoPaths = useMemo(
    () =>
      activeTab
        ? workspace.tabs
            .filter((tab) => tab.commonDir === activeTab.commonDir)
            .map((tab) => tab.path)
        : [],
    [activeTab, workspace.tabs]
  );
  const repositoryQuery = useRepositoryOverview(activeTab?.path);
  const graphQuery = useCommitGraph(
    gitHubWorkspaceView ? undefined : activeTab?.path,
    graphLimit,
    relatedRepoPaths,
    { remoteAvatars: settings.remoteAvatars }
  );
  const machinesQuery = useCommitGraphMachines(gitHubWorkspaceView ? undefined : activeTab?.path);
  const machineListQuery = useMachines();
  const [machineFile, setMachineFile] = useState<MachineFileSelection & { machineId: string; repoPath: string }>();
  const machineRevealSequenceRef = useRef(0);
  const activeGraphPagination =
    activeTab && graphPaginationByTab[activeTab.id]?.repoPath === activeTab.path
      ? graphPaginationByTab[activeTab.id]
      : undefined;
  const activeWorkspaceProfile = useMemo(
    () => profiles.find((profile) => profile.id === workspace.activeProfileId),
    [profiles, workspace.activeProfileId]
  );
  const workspaceProfileState = useMemo<RepoProfileState>(() => {
    const repositoryProfileState = repositoryQuery.data?.profileState;
    const activeProfile = activeWorkspaceProfile ?? repositoryProfileState?.activeProfile;

    return {
      profiles,
      activeProfile,
      suggestedProfile: repositoryProfileState?.suggestedProfile,
      effectiveIdentity:
        repositoryProfileState?.effectiveIdentity ??
        (activeProfile
          ? {
              name: activeProfile.name,
              email: activeProfile.email,
              source: 'profile'
            }
          : { source: 'unknown' }),
      identityMatchesActiveProfile: repositoryProfileState?.identityMatchesActiveProfile
    };
  }, [activeWorkspaceProfile, profiles, repositoryQuery.data?.profileState]);
  const activeGitHubProfile = workspaceProfileState.activeProfile;
  const connectedGitHubProfileId =
    activeGitHubProfile?.ghConfigDir && activeGitHubProfile.githubLogin
      ? activeGitHubProfile.id
      : undefined;
  const activeDashboardProfileId = dashboardProfileId(activeGitHubProfile);
  const pullRequestInboxQuery = useGitHubPullRequestInbox(
    connectedGitHubProfileId,
    gitHubWorkspaceView?.kind === 'inbox' ? 'interactive' : 'background-monitor'
  );
  const pullRequestSuggestionsQuery = useGitHubPullRequestSuggestions(
    connectedGitHubProfileId,
    gitHubWorkspaceView?.kind === 'inbox'
  );
  const tagRemote =
    repositoryQuery.data?.remotes.find((remote) => remote.name === 'origin') ??
    repositoryQuery.data?.remotes[0];
  const tagPushRemote = tagRemote?.name;
  const tagRepository = useMemo(
    () => gitHubTagRepository(tagRemote, activeGitHubProfile?.githubHost),
    [activeGitHubProfile?.githubHost, tagRemote]
  );
  const openPullRequestsQuery = useGitHubOpenPullRequests(
    connectedGitHubProfileId && tagRepository && !gitHubWorkspaceView
      ? { profileId: connectedGitHubProfileId, ...tagRepository }
      : undefined
  );
  const { byBranch: pullRequestsByBranch, bySha: pullRequestsBySha } = useMemo(
    () => {
      const sources = {
        localBranches: repositoryQuery.data?.refs.localBranches ?? [],
        remoteBranches: repositoryQuery.data?.refs.remoteBranches ?? [],
        remotes: repositoryQuery.data?.remotes ?? []
      };
      const pullRequests = combineOpenPullRequests(
        tagRepository,
        openPullRequestsQuery.data,
        pullRequestInboxQuery.data?.pullRequests ?? []
      );
      return {
        byBranch: indexPullRequestsByBranch(pullRequests, sources),
        bySha: indexPullRequestsBySha(pullRequests, sources)
      };
    },
    [
      openPullRequestsQuery.data,
      pullRequestInboxQuery.data?.pullRequests,
      repositoryQuery.data?.refs.localBranches,
      repositoryQuery.data?.refs.remoteBranches,
      repositoryQuery.data?.remotes,
      tagRepository
    ]
  );
  const pullRequestCodexRepoPath = useMemo(() => {
    if (gitHubWorkspaceView?.kind !== 'review') {
      return undefined;
    }

    const activeWorkspaceTab = workspace.tabs.find((tab) => tab.id === workspace.activeTabId);
    const candidateTabs = activeWorkspaceTab
      ? [
          activeWorkspaceTab,
          ...workspace.tabs.filter((tab) => tab.id !== activeWorkspaceTab.id)
        ]
      : workspace.tabs;

    return candidateTabs.find((tab) => {
      const overview =
        tab.path === activeTab?.path
          ? repositoryQuery.data
          : queryClient.getQueryData<GitRepositoryOverview>(
              repositoryOverviewQueryKey(tab.path)
            );
      return repositoryMatchesPullRequest(
        gitHubWorkspaceView.pullRequest,
        overview?.remotes ?? []
      );
    })?.path;
  }, [
    activeTab?.path,
    gitHubWorkspaceView,
    queryClient,
    repositoryQuery.data,
    workspace.activeTabId,
    workspace.tabs
  ]);
  const resolveDashboardRepositoryPath = useCallback(
    (repository: { host: string; owner: string; name: string }) => {
      const activeWorkspaceTab = workspace.tabs.find(
        (tab) => tab.id === workspace.activeTabId
      );
      const candidateTabs = activeWorkspaceTab
        ? [
            activeWorkspaceTab,
            ...workspace.tabs.filter((tab) => tab.id !== activeWorkspaceTab.id)
          ]
        : workspace.tabs;

      return candidateTabs.find((tab) => {
        const overview =
          tab.path === activeTab?.path
            ? repositoryQuery.data
            : queryClient.getQueryData<GitRepositoryOverview>(
                repositoryOverviewQueryKey(tab.path)
              );
        return repositoryMatchesGitHubRepository(
          repository,
          overview?.remotes ?? []
        );
      })?.path;
    },
    [
      activeTab?.path,
      queryClient,
      repositoryQuery.data,
      workspace.activeTabId,
      workspace.tabs
    ]
  );
  const chooseDashboardRepositoryPathForCodex = useCallback(async (
    repository: { host: string; owner: string; name: string }
  ) => {
    const openedWorkspace = await openRepository();
    const selectedTab = openedWorkspace?.tabs.find(
      (tab) => tab.id === openedWorkspace.activeTabId
    );

    if (!selectedTab) {
      return undefined;
    }

    const overview = await window.api.getRepositoryOverview(selectedTab.path);

    if (!repositoryMatchesGitHubRepository(repository, overview.remotes)) {
      throw new Error(
        `The selected repository is not ${repository.owner}/${repository.name}.`
      );
    }

    return selectedTab.path;
  }, [openRepository]);
  const dashboardsQuery = useDashboards(activeDashboardProfileId);
  const dashboardActionAlertsQuery = useDashboardActionAlerts(
    activeDashboardProfileId
  );
  const [dashboardRunningCount, setDashboardRunningCount] = useState(0);
  const repositoryError =
    repositoryQuery.error instanceof Error ? repositoryQuery.error.message : undefined;
  const graphError = graphQuery.error instanceof Error ? graphQuery.error.message : undefined;
  const corruptionErrors = [repositoryError, graphError].filter(
    (message): message is string => isRepositoryCorruptionError(message)
  );
  const repairPrompt = activeTab && corruptionErrors.length > 0
    ? buildRepositoryRepairPrompt(activeTab.path, corruptionErrors)
    : undefined;
  const repositoryUnavailable =
    isRepositoryUnavailableError(repositoryQuery.error) ||
    isRepositoryUnavailableError(graphQuery.error);
  const shouldRecoverRepository = Boolean(
    repositoryUnavailable &&
      activeTab &&
      !recoveryAttemptsRef.current.has(activeTab.path)
  );
  const isRecoveringRepository =
    recoveringRepoPath === activeTab?.path || shouldRecoverRepository;
  const branchVisibilityRepositoryKey = activeTab?.commonDir;
  const branchVisibility = branchVisibilityRepositoryKey
    ? (branchVisibilityByRepository[branchVisibilityRepositoryKey] ?? EMPTY_BRANCH_VISIBILITY)
    : EMPTY_BRANCH_VISIBILITY;
  const repositoryRefs = repositoryQuery.data?.refs;
  const loadedGraphRows = graphQuery.data?.rows ?? emptyGraphRows;
  // Hiding a branch lays out the whole history again, so it must not depend on the status, which changes on every save.
  const visibleGraphRows = useMemo(
    () => repositoryRefs
      ? filterGraphRowsByBranchVisibility(loadedGraphRows, repositoryRefs, branchVisibility)
      : loadedGraphRows,
    [branchVisibility, loadedGraphRows, repositoryRefs]
  );
  const graphRows = useMemo(
    () => syncWipGraphRow(visibleGraphRows, repositoryQuery.data?.status),
    [visibleGraphRows, repositoryQuery.data?.status]
  );
  const linkedWorktreeBranches = useMemo(
    () =>
      new Set(
        repositoryQuery.data?.worktrees.flatMap((worktree) =>
          !worktree.current && worktree.branch ? [worktree.branch] : []
        ) ?? []
      ),
    [repositoryQuery.data?.worktrees]
  );
  const repositoryTags = repositoryQuery.data?.refs.tags;
  const suggestedTagName = useMemo(
    () => suggestNextTagName(repositoryTags ?? []),
    [repositoryTags]
  );
  const selectedSha = activeTab?.selectedCommit;
  const visibleSelectedSha = useMemo(
    () => (selectedSha && graphRows.some((row) => row.sha === selectedSha) ? selectedSha : undefined),
    [graphRows, selectedSha]
  );
  const conflictedPaths = useMemo(
    () => repositoryQuery.data?.conflictState.files.map((file) => file.path) ?? [],
    [repositoryQuery.data?.conflictState.files]
  );
  const isSelectedFileConflicted = Boolean(activeTab?.selectedFile && conflictedPaths.includes(activeTab.selectedFile));
  const selectedRow = useMemo(
    () => resolveSelectedGraphRow(graphRows, visibleSelectedSha),
    [graphRows, visibleSelectedSha]
  );
  const activeBulkSelectedShas = activeTab
    ? (bulkSelectionByTab[activeTab.id] ?? emptySelectedShas)
    : emptySelectedShas;
  const selectedCommitShas = useMemo(() => {
    if (activeBulkSelectedShas.length < 2) {
      return [];
    }

    const selection = new Set(activeBulkSelectedShas);
    return graphRows
      .filter((row) => selection.has(row.sha) && row.node.kind !== 'wip' && row.node.kind !== 'stash')
      .map((row) => row.sha);
  }, [activeBulkSelectedShas, graphRows]);
  const parentSha = selectedRow?.parentShas[0];
  const selectedMachineWip = selectedRow?.machineWip;
  const selectedMachineSnapshot = selectedMachineWip
    ? machinesQuery.data?.machines.find((snapshot) => snapshot.machine.id === selectedMachineWip.id)
    : undefined;
  const repositoryMachineFile = selectedMachineWip && machineFile?.machineId === selectedMachineWip.id && machineFile.repoPath === activeTab?.path
    ? machineFile : undefined;
  const activeMachineFile = repositoryMachineFile && machineFileGroups(selectedMachineSnapshot?.status?.files ?? []).some((group) =>
    group.staged === repositoryMachineFile.staged && group.untracked === repositoryMachineFile.untracked &&
    group.files.some((file) => file.path === repositoryMachineFile.path && file.originalPath === repositoryMachineFile.originalPath)) ? repositoryMachineFile : undefined;
  // The pull request area has no repository tab of its own, so its unified/split choice gets its own key.
  const diffStyleKey = gitHubWorkspaceView?.kind === 'review' ? PULL_REQUEST_DIFF_STYLE_KEY : activeTab?.id;
  const activeDiffStyle = (diffStyleKey ? diffStyleByTab[diffStyleKey] : undefined) ?? settings.defaultDiffStyle;
  const activeWipScopeByPath = activeTab ? (wipScopeByTab[activeTab.id] ?? {}) : {};
  const activeReviewTarget = activeTab ? reviewTargetByTab[activeTab.id] : undefined;
  const isReviewOpen = Boolean(activeReviewTarget);
  const pendingOperationsForActiveRepo = operationLogEntries.filter(
    (entry) => entry.repoPath === activeTab?.path && entry.status === 'pending'
  );
  const pendingForegroundOperationForActiveRepo = pendingOperationsForActiveRepo.find(
    (entry) => !entry.background
  );
  const pendingOperationForActiveRepo =
    pendingForegroundOperationForActiveRepo ?? pendingOperationsForActiveRepo[0];
  const visibleActiveOperation: ActiveRepositoryOperation | undefined =
    activeTab && activeRepositoryOperations[activeTab.path]
      ? activeRepositoryOperations[activeTab.path]
      : pendingOperationForActiveRepo
        ? {
            id: pendingOperationForActiveRepo.id,
            repoPath: pendingOperationForActiveRepo.repoPath,
            label: pendingOperationForActiveRepo.label,
            phase: pendingOperationForActiveRepo.phase === 'refreshing' ? 'refreshing' : 'running',
            background: pendingOperationForActiveRepo.background
          }
        : undefined;
  const activeForegroundRepositoryOperation =
    activeTab && !activeRepositoryOperations[activeTab.path]?.background
      ? activeRepositoryOperations[activeTab.path]
      : undefined;
  // Foreground work owns the status bar; automatic operations only fill it when it is idle.
  const statusBarForegroundOperation: ActiveRepositoryOperation | undefined =
    activeForegroundRepositoryOperation ??
    (pendingForegroundOperationForActiveRepo
      ? {
          id: pendingForegroundOperationForActiveRepo.id,
          repoPath: pendingForegroundOperationForActiveRepo.repoPath,
          label: pendingForegroundOperationForActiveRepo.label,
          phase: pendingForegroundOperationForActiveRepo.phase === 'refreshing' ? 'refreshing' : 'running'
        }
      : undefined);
  const statusBarBackgroundOperation = statusBarForegroundOperation
    ? undefined
    : selectBackgroundOperationStatus(operationLogEntries, activeTab?.path);
  const checkoutTransition: CheckoutTransition | undefined = visibleActiveOperation?.checkout
    ? { ...visibleActiveOperation.checkout, phase: visibleActiveOperation.phase }
    : undefined;
  const isOperationBusy =
    localMutationCount > 0 ||
    Boolean(
      activeTab &&
        activeRepositoryOperations[activeTab.path] &&
        !activeRepositoryOperations[activeTab.path]?.background
    ) ||
    Boolean(pendingForegroundOperationForActiveRepo);
  const hasNoCommits = Boolean(repositoryQuery.data && !repositoryQuery.data.status.branch.oid);
  const branchCreationUnavailableReason = !repositoryQuery.data ? 'Loading repository state'
    : hasNoCommits ? 'Make the first commit before creating a branch'
    : repositoryQuery.data.conflictState.isActive || conflictedPaths.length > 0
      ? 'Finish or abort the current Git operation before creating a branch'
      : undefined;
  // Keep in step with the Toolbar's Release action, which shows the same reasons as its hint.
  const releaseUnavailableReason = !repositoryQuery.data ? 'Loading repository state'
    : !repositoryQuery.data.remotes.some((remote) => remote.name === 'origin') ? 'Add a remote named origin to create a release'
    : !suggestedTagName ? 'No automatic release tag name can be determined from the existing tags'
    : undefined;
  const isCodeFocused = Boolean(activeTab?.selectedFile || activeReviewTarget || activeMachineFile);
  const { sidebar: sidebarWidthCap, detail: detailPanelWidthCap } = workspacePanelCaps(viewportWidth, isCodeFocused);
  const sidebarWidth = sidebarWidthDraft ?? workspace.sidebarWidth;
  const detailPanelWidth = detailPanelWidthDraft ?? workspace.detailPanelWidth;
  const panels = resolveWorkspacePanels({
    viewportWidth,
    isCodeFocused,
    sidebarCollapsed: workspace.sidebarCollapsed,
    detailPanelCollapsed: workspace.detailPanelCollapsed,
    sidebarFlyoutOpen: compactSidebarOpen,
    compactDetail
  });
  const { isCompact: isCompactWorkspace, isDetailCollapsed: isDetailPanelCollapsed } = panels;
  const isSidebarCollapsed = panels.sidebar === 'rail';
  const isSidebarFlyout = panels.sidebar === 'flyout';
  const effectiveSidebarWidth = Math.min(sidebarWidth, isSidebarFlyout ? MAX_SIDEBAR_FLYOUT_WIDTH : sidebarWidthCap);
  const effectiveDetailPanelWidth = Math.min(detailPanelWidth, detailPanelWidthCap);

  // A flyout belongs to the current repository view, never to a later visit.
  useEffect(() => {
    setCompactSidebarOpen(false);
  }, [activeTab?.id, isStartTabActive, gitHubWorkspaceView?.kind, interactiveRebaseDialog, isRecoveringRepository, repositoryUnavailable]);

  useRepositoryChangeInvalidation();

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    if (!repositoryUnavailable || !activeTab || recoveryAttemptsRef.current.has(activeTab.path)) {
      return;
    }

    const missingRepoPath = activeTab.path;
    recoveryAttemptsRef.current.add(missingRepoPath);
    setRecoveringRepoPath(missingRepoPath);

    void recoverMissingWorktree(activeTab.id)
      .then((recoveredWorkspace) => {
        if (recoveredWorkspace) {
          clearRepositoryQueries(queryClient, missingRepoPath);
        }
      })
      .finally(() => {
        setRecoveringRepoPath((currentPath) =>
          currentPath === missingRepoPath ? undefined : currentPath
        );
      });
  }, [activeTab, queryClient, recoverMissingWorktree, repositoryUnavailable]);

  useEffect(() => {
    if (
      activeTab &&
      !repositoryUnavailable &&
      (repositoryQuery.isSuccess || graphQuery.isSuccess)
    ) {
      recoveryAttemptsRef.current.delete(activeTab.path);
    }
  }, [activeTab, graphQuery.isSuccess, repositoryQuery.isSuccess, repositoryUnavailable]);

  useEffect(() => {
    if (isLoading || initialSurfaceResolvedRef.current) {
      return;
    }

    initialSurfaceResolvedRef.current = true;
    const shouldShowStartTab = workspace.tabs.length === 0;
    setIsStartTabOpen(shouldShowStartTab);
    setIsStartTabActive(shouldShowStartTab);
  }, [isLoading, workspace.tabs.length]);

  useEffect(() => {
    if (isLoading || !initialSurfaceResolvedRef.current || workspace.tabs.length > 0) {
      return;
    }

    setIsStartTabOpen(true);
    setIsStartTabActive(true);
  }, [isLoading, workspace.tabs.length]);

  useEffect(() => {
    function handleResize(): void {
      setViewportWidth(window.innerWidth);

      if (window.innerWidth >= COMPACT_WORKSPACE_WIDTH) {
        setCompactSidebarOpen(false);
        setCompactDetail(NO_COMPACT_DETAIL_CHOICE);
      }
    }

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!diffWorkerPool) {
      return;
    }

    void applyDiffSyntaxTheme(diffWorkerPool, settings.diffSyntaxTheme)
      .catch((error: unknown) => {
        console.error('Unable to apply the selected diff syntax theme.', error);
      });
  }, [diffWorkerPool, settings.diffSyntaxTheme]);

  // --font-mono drives diffs (through --diffs-font-family), hashes and code chips.
  useEffect(() => {
    const stack = codeFontStack(settings.codeFontFamily);
    if (stack) {
      document.documentElement.style.setProperty('--font-mono', stack);
    } else {
      document.documentElement.style.removeProperty('--font-mono');
    }
  }, [settings.codeFontFamily]);

  useEffect(() => {
    window.api
      .getSettings()
      .then(setSettings)
      .catch((error: unknown) => {
        setSettingsErrorMessage(error instanceof Error ? error.message : 'Unable to load settings.');
      });
  }, []);

  useEffect(() => {
    window.api
      .listProfiles()
      .then(setProfiles)
      .catch(() => setProfiles([]))
      .finally(() => setHasLoadedProfiles(true));
  }, []);

  useEffect(() => {
    let isActive = true;
    const enqueue = (target: PullRequestDeepLinkTarget): void => {
      if (!isActive) {
        return;
      }

      setPullRequestDeepLinkQueue((targets) =>
        appendPullRequestDeepLinkTarget(targets, target)
      );
    };
    const unsubscribe = window.api.onOpenPullRequestDeepLink(enqueue);

    void window.api
      .readyForPullRequestDeepLinks()
      .then((targets) => targets.forEach(enqueue))
      .catch(() => {
        if (isActive) {
          setPullRequestDeepLinkError(
            'Git Gud could not start listening for pull request links.'
          );
        }
      });

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    return window.api.onOperationProgress((event) => {
      setOperationLogEntries((entries) => applyOperationProgress(entries, event));
    });
  }, []);

  const isModalOpen = Boolean(
    commandDialog ||
      visibleStashDialog ||
      interactiveRebaseDialog ||
      isSettingsOpen ||
      isQuickJumpOpen ||
      repositoryInspector ||
      repositoryMaintenance
  );

  useEffect(() => {
    shortcutStateRef.current = {
      isBlocked: Boolean(
        commandDialog ||
          visibleStashDialog ||
          interactiveRebaseDialog ||
          isSettingsOpen ||
          isQuickJumpOpen ||
          repositoryInspector ||
          repositoryMaintenance ||
          isOperationBusy
      ),
      isGitHubViewOpen: Boolean(gitHubWorkspaceView),
      onFetch: handleFetch,
      onPush: handlePush,
      onToggleDiffStyle: () => handleSetDiffStyle(activeDiffStyle === 'unified' ? 'split' : 'unified'),
      onOpenQuickJump: () => setIsQuickJumpOpen(true),
      onOpenCommitSearch: handleOpenCommitSearch,
      onFocusSidebarFilter: handleFocusSidebarFilter
    };
    tabCommandsRef.current = {
      isModalOpen,
      stops: listTabStops(workspace.tabs.map((tab) => tab.id), isStartTabOpen),
      activate: activateTabStop,
      run: (command) => void handleMenuCommand(command)
    };
  });

  useEffect(() => {
    function handleTabDigit(event: KeyboardEvent): void {
      const digit = tabDigitFromKeyboardEvent(event);
      const tabCommands = tabCommandsRef.current;
      const stop = digit && !tabCommands.isModalOpen ? tabStopForDigit(tabCommands.stops, digit) : undefined;

      if (stop) {
        event.preventDefault();
        tabCommands.activate(stop);
      }
    }

    window.addEventListener('keydown', handleTabDigit);
    const removeMenuListener = window.api.onMenuCommand((command) => tabCommandsRef.current.run(command));
    return () => {
      window.removeEventListener('keydown', handleTabDigit);
      removeMenuListener();
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      const shortcutState = shortcutStateRef.current;

      if (shortcutState.isBlocked || !(event.metaKey || event.ctrlKey) || isEditableTarget(event.target)) {
        return;
      }

      const key = event.key.toLowerCase();

      if (!event.altKey && !event.shiftKey && key === 'f') {
        if (shortcutState.isGitHubViewOpen) return;
        event.preventDefault();
        shortcutState.onOpenCommitSearch();
        return;
      }

      if (!event.shiftKey && key === 'p') {
        event.preventDefault();
        shortcutState.onOpenQuickJump();
        return;
      }

      if (event.altKey && !event.shiftKey && key === 'f') {
        event.preventDefault();
        shortcutState.onFocusSidebarFilter();
        return;
      }

      if (event.shiftKey && key === 'f') {
        event.preventDefault();
        shortcutState.onFetch();
        return;
      }

      if (event.shiftKey && key === 'u') {
        event.preventDefault();
        shortcutState.onPush();
        return;
      }

      if (!event.shiftKey && event.key === '\\') {
        event.preventDefault();
        shortcutState.onToggleDiffStyle();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  async function handleSetMachineEnabled(machine: RemoteMachine, enabled: boolean): Promise<void> {
    try {
      await window.api.saveMachine({ id: machine.id, name: machine.name, sshHost: machine.sshHost, enabled });
    } catch (error) {
      console.error('Unable to update the machine.', error);
    }
    await invalidateMachineQueries(queryClient);
  }

  function handleSelectRow(sha: string): void {
    if (!activeTab) {
      return;
    }

    const row = graphRows.find((candidate) => candidate.sha === sha);
    const linkedWorktreePath = row?.node.kind === 'wip' && !row.worktree?.current
      ? row.worktree?.path
      : undefined;

    if (!linkedWorktreePath || linkedWorktreePath === activeTab.path) {
      void selectCommit(activeTab.id, sha);
      return;
    }

    void activateLinkedWorktreeWip(linkedWorktreePath);
  }

  async function handleRevealMachineCommit(sha: string): Promise<void> {
    if (!activeTab) return;
    const tab = activeTab;
    const sequence = ++machineRevealSequenceRef.current;
    const isCurrentRequest = (): boolean => sequence === machineRevealSequenceRef.current &&
      workspaceTabsRef.current.some((candidate) => candidate.id === tab.id && candidate.path === tab.path);
    setGraphPaginationByTab((value) => ({ ...value, [tab.id]: { repoPath: tab.path, status: 'loading', machineRevealSequence: sequence } }));
    try {
      const page = await fetchCommitGraphContaining(queryClient, tab.path, sha, graphQuery.data, settings.graphPageSize, isCurrentRequest);
      if (!isCurrentRequest()) return;
      setGraphLimitByTab((value) => ({ ...value, [tab.id]: Math.max(value[tab.id] ?? 0, page.limit) }));
      // Machine branches remain graph roots with no solo filter; keep the user's hidden branches.
      setBranchVisibilityByRepository((value) => {
        const visibility = value[tab.commonDir];
        return visibility?.solo.length ? { ...value, [tab.commonDir]: { ...visibility, solo: [] } } : value;
      });
      setBulkSelectionByTab((value) => ({ ...value, [tab.id]: [] }));
      setReviewTargetByTab((value) => withoutRecordKey(value, tab.id));
      delete reviewViewStateByTabRef.current[tab.id];
      await selectFile(tab.id, undefined);
      if (isCurrentRequest()) await selectCommit(tab.id, sha);
    } catch (error) {
      if (isCurrentRequest()) {
        setGraphPaginationByTab((value) => ({ ...value, [tab.id]: {
          repoPath: tab.path, status: 'error', message: error instanceof Error ? error.message : 'Unable to reveal the machine branch.'
        } }));
      }
    } finally {
      setGraphPaginationByTab((value) => {
        const state = value[tab.id];
        return state?.repoPath === tab.path && state.status === 'loading' && state.machineRevealSequence === sequence
          ? withoutRecordKey(value, tab.id) : value;
      });
    }
  }

  async function activateLinkedWorktreeWip(worktreePath: string): Promise<void> {
    if (!activeTab) {
      return;
    }

    const previousTab = activeTab;
    if (previousTab.path !== worktreePath) {
      await prepareLinkedWorktreeGraphTransition(
        queryClient,
        graphQuery.data,
        worktreePath,
        graphQuery.data?.limit ?? graphLimit
      );
    }
    const nextWorkspace = previousTab.path === worktreePath
      ? workspace
      : await replaceRepositoryAtPath(previousTab.id, worktreePath);

    const worktreeTab = nextWorkspace?.tabs.find((tab) => tab.path === worktreePath);

    if (!worktreeTab) {
      return;
    }

    if (previousTab.id !== worktreeTab.id) {
      setGraphLimitByTab((value) => moveRecordKey(value, previousTab.id, worktreeTab.id));
      setGraphPaginationByTab((value) => withoutRecordKey(withoutRecordKey(value, previousTab.id), worktreeTab.id));
      setBulkSelectionByTab((value) => moveRecordKey(value, previousTab.id, worktreeTab.id, []));
      setDiffStyleByTab((value) => moveRecordKey(value, previousTab.id, worktreeTab.id));
      setWipScopeByTab((value) => moveRecordKey(value, previousTab.id, worktreeTab.id));
      setCommitComposerFocusByTab((value) => moveRecordKey(value, previousTab.id, worktreeTab.id));
      setFileFocusByTab((value) => moveRecordKey(value, previousTab.id, worktreeTab.id));
      setReviewTargetByTab((value) => {
        const next = withoutRecordKey(withoutRecordKey(value, previousTab.id), worktreeTab.id);
        return value[previousTab.id]
          ? { ...next, [worktreeTab.id]: { kind: 'wip', scope: 'all' } }
          : next;
      });
      delete reviewViewStateByTabRef.current[previousTab.id];
      delete reviewViewStateByTabRef.current[worktreeTab.id];
    }

    setBulkSelectionByTab((value) => ({ ...value, [worktreeTab.id]: [] }));
    await selectCommit(worktreeTab.id, 'wip');
    await selectFile(worktreeTab.id, undefined);
  }

  const handleBulkSelectionChange = useCallback((shas: string[]): void => {
    const tabId = activeTab?.id;

    if (!tabId) {
      return;
    }

    const nextSelection = shas.length > 1 ? shas : [];
    setBulkSelectionByTab((current) => {
      const currentSelection = current[tabId] ?? [];

      if (
        currentSelection.length === nextSelection.length &&
        currentSelection.every((sha, index) => sha === nextSelection[index])
      ) {
        return current;
      }

      return { ...current, [tabId]: nextSelection };
    });
  }, [activeTab?.id]);

  function handleOpenCommitSearch(): void {
    if (!activeTab) {
      return;
    }

    if (activeTab.selectedFile) {
      void selectFile(activeTab.id, undefined);
    }

    setIsCommitSearchOpen(true);
    setCommitSearchFocusSignal((value) => value + 1);
  }

  const handleSidebarResize = useCallback(
    (width: number): void => {
      setSidebarWidthDraft(Math.min(width, sidebarWidthCap));
    },
    [sidebarWidthCap]
  );

  const handleSidebarResizeCommit = useCallback(
    (width: number): void => {
      setSidebarWidthDraft(undefined);

      if (!isCompactWorkspace) {
        void setSidebarWidth(Math.min(width, sidebarWidthCap));
      }
    },
    [isCompactWorkspace, setSidebarWidth, sidebarWidthCap]
  );

  // Resets save the default itself: the viewport cap only limits what is drawn.
  const handleSidebarResizeReset = useCallback((): void => {
    setSidebarWidthDraft(undefined);
    if (!isCompactWorkspace) void setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
  }, [isCompactWorkspace, setSidebarWidth]);

  const handleDetailPanelResize = useCallback(
    (width: number): void => {
      setDetailPanelWidthDraft(Math.min(width, detailPanelWidthCap));
    },
    [detailPanelWidthCap]
  );

  const handleDetailPanelResizeCommit = useCallback(
    (width: number): void => {
      setDetailPanelWidthDraft(undefined);

      if (!isCompactWorkspace) {
        void setDetailPanelWidth(Math.min(width, detailPanelWidthCap));
      }
    },
    [detailPanelWidthCap, isCompactWorkspace, setDetailPanelWidth]
  );

  const handleDetailPanelResizeReset = useCallback((): void => {
    setDetailPanelWidthDraft(undefined);
    if (!isCompactWorkspace) void setDetailPanelWidth(DEFAULT_DETAIL_PANEL_WIDTH);
  }, [isCompactWorkspace, setDetailPanelWidth]);

  function handleToggleSidebar(): void {
    if (isCompactWorkspace) {
      setCompactSidebarOpen((value) => !value);
      return;
    }

    void setSidebarCollapsed(!workspace.sidebarCollapsed);
  }

  function leavePullRequestThen(body: () => void): void {
    requestPullRequestLeave(body);
  }

  // Unguarded: the pull request workspace calls it after asking itself.
  function openPullRequestInboxNow(): void {
    setIsStartTabActive(false);
    setGitHubWorkspaceViewNow({ kind: 'inbox' });
    setCompactSidebarOpen(false);
  }

  function handleOpenPullRequestInbox(): void {
    leavePullRequestThen(openPullRequestInboxNow);
  }

  function handleTogglePullRequestInbox(): void {
    if (gitHubWorkspaceView?.kind === 'inbox' || gitHubWorkspaceView?.kind === 'review') {
      handleClosePullRequestWorkspace();
      return;
    }

    handleOpenPullRequestInbox();
  }

  // Unguarded: the pull request workspace calls it after asking itself.
  function viewPullRequestNow(pullRequest: GitHubPullRequestSummary): void {
    setGitHubWorkspaceViewNow({ kind: 'review', pullRequest });
    setCompactSidebarOpen(false);
  }

  function handleViewPullRequest(pullRequest: GitHubPullRequestSummary): void {
    leavePullRequestThen(() => viewPullRequestNow(pullRequest));
  }

  async function handleOpenPullRequestCommit(sha: string): Promise<void> {
    const tab = workspace.tabs.find((candidate) => candidate.path === pullRequestCodexRepoPath);

    if (!tab || !(await confirmPullRequestLeave())) {
      return;
    }

    setBulkSelectionByTab((value) => ({ ...value, [tab.id]: [] }));
    setReviewTargetByTab((value) => withoutRecordKey(value, tab.id));
    delete reviewViewStateByTabRef.current[tab.id];
    setGitHubWorkspaceViewNow(undefined);
    setIsStartTabActive(false);
    setCompactSidebarOpen(false);

    if (workspace.activeTabId !== tab.id) {
      await activateTab(tab.id);
    }

    await selectFile(tab.id, undefined);
    await selectCommit(tab.id, sha);
  }

  // Unguarded: the pull request workspace calls it after asking itself.
  function closePullRequestWorkspaceNow(): void {
    setGitHubWorkspaceViewNow(undefined);
    setCompactSidebarOpen(false);

    if (!workspace.activeTabId) {
      setIsStartTabOpen(true);
      setIsStartTabActive(true);
    }
  }

  function handleClosePullRequestWorkspace(): void {
    leavePullRequestThen(closePullRequestWorkspaceNow);
  }

  function openDashboardSurface(dashboardId?: string): void {
    leavePullRequestThen(() => {
      setIsStartTabActive(false);
      setGitHubWorkspaceViewNow({ kind: 'dashboard', dashboardId });
      setCompactSidebarOpen(false);
    });
  }

  function handleActivateDashboardsTab(): void {
    openDashboardSurface(dashboardsQuery.data?.selectedDashboardId);
  }

  function handleSelectDashboard(dashboardId: string | undefined): void {
    openDashboardSurface(dashboardId);

    if (!dashboardId) {
      return;
    }

    queryClient.setQueryData(
      dashboardsQueryKey(activeDashboardProfileId),
      (current: DashboardState | undefined) =>
        current
          ? {
              ...current,
              selectedDashboardId: dashboardId
            }
          : current
    );
    void window.api
      .selectDashboard(activeDashboardProfileId, dashboardId)
      .then((state) =>
        queryClient.setQueryData(dashboardsQueryKey(activeDashboardProfileId), state)
      )
      .catch(() => {
        void queryClient.invalidateQueries({
          queryKey: dashboardsQueryKey(activeDashboardProfileId)
        });
      });
  }

  function handleOpenWorkflowRun(input: {
    owner: string;
    repository: string;
    run: GitHubWorkflowRun;
  }): void {
    if (!connectedGitHubProfileId) {
      return;
    }

    setGitHubWorkspaceView({
      kind: 'workflow-run',
      dashboardId:
        gitHubWorkspaceView?.kind === 'dashboard'
          ? gitHubWorkspaceView.dashboardId
          : undefined,
      profileId: connectedGitHubProfileId,
      ...input
    });
    setCompactSidebarOpen(false);
  }

  function handleMarkDashboardActionAlertsRead(alertIds: string[]): void {
    void markDashboardActionAlertsRead(
      queryClient,
      activeDashboardProfileId,
      alertIds
    );
  }

  function handleFocusSidebarFilter(): void {
    if (isCompactWorkspace) {
      setCompactSidebarOpen(true);
    } else if (workspace.sidebarCollapsed) {
      void setSidebarCollapsed(false);
    }

    setSidebarFilterFocusSignal((value) => value + 1);
  }

  function handleToggleDetailPanel(): void {
    if (isCompactWorkspace) {
      setCompactDetail((value) => ({ ...value, [panels.detailChoiceKey]: isDetailPanelCollapsed }));
      setCompactSidebarOpen(false);
      return;
    }

    void setDetailPanelCollapsed(!workspace.detailPanelCollapsed);
  }

  /** WIP entries land in history, where only the detail panel shows the changes and composer. */
  function openHistoryDetailPanel(): void {
    if (isCompactWorkspace) {
      setCompactDetail((value) => ({ ...value, history: true }));
    } else if (workspace.detailPanelCollapsed) {
      void setDetailPanelCollapsed(false);
    }
  }

  function handleLoadMoreGraphRows(): void {
    const page = graphQuery.data;

    if (!activeTab || !page || page.repoPath !== activeTab.path || !canLoadMoreCommitGraph(page)) {
      return;
    }

    const { id: tabId, path: repoPath } = activeTab;
    const loadKey = `${tabId}\0${repoPath}`;

    if (graphPageLoadsRef.current.has(loadKey)) {
      return;
    }

    const nextLimit = nextCommitGraphLimit(page.limit, settings.graphPageSize);
    const isCurrentTabRepository = (): boolean =>
      workspaceTabsRef.current.some((tab) => tab.id === tabId && tab.path === repoPath);
    graphPageLoadsRef.current.add(loadKey);
    setGraphPaginationByTab((value) => ({ ...value, [tabId]: { repoPath, status: 'loading' } }));

    // Keep the visible page active until the larger page is cached, then switch to it in one render.
    void fetchCommitGraphPage(queryClient, repoPath, nextLimit).then(
      () => {
        if (isCurrentTabRepository()) {
          setGraphLimitByTab((value) => ({ ...value, [tabId]: Math.max(value[tabId] ?? 0, nextLimit) }));
        }
        setGraphPaginationByTab((value) =>
          value[tabId]?.repoPath === repoPath ? withoutRecordKey(value, tabId) : value
        );
      },
      (error: unknown) => {
        setGraphPaginationByTab((value) =>
          value[tabId]?.repoPath === repoPath
            ? {
                ...value,
                [tabId]: {
                  repoPath,
                  status: 'error',
                  message: error instanceof Error ? error.message : 'Unable to load older commits.'
                }
              }
            : value
        );
      }
    ).finally(() => {
      graphPageLoadsRef.current.delete(loadKey);
    });
  }

  const handleActivateProfile = useCallback(async (
    profileId: string | undefined,
    targetProfile?: GitProfile,
    { leaveConfirmed = false }: { leaveConfirmed?: boolean } = {}
  ): Promise<void> => {
    // Switching profiles closes the open pull request, so unsaved text is asked about before anything changes.
    if (!leaveConfirmed && profileId !== activeWorkspaceProfile?.id && !(await confirmPullRequestLeave())) {
      return;
    }
    const startedAt = window.performance.now();
    const nextProfile = targetProfile ?? profiles.find((profile) => profile.id === profileId);
    setProfileTransition({
      from: profileTransitionIdentity(activeWorkspaceProfile),
      to: profileTransitionIdentity(nextProfile),
      phase: 'loading'
    });

    try {
      const nextWorkspace = await activateProfile(profileId);

      if (!nextWorkspace) {
        return;
      }

      const connectedProfileId =
        nextProfile?.ghConfigDir && nextProfile.githubLogin ? nextProfile.id : undefined;
      setGitHubWorkspaceViewNow((view) =>
        view?.kind === 'review' && view.pullRequest.profileId !== connectedProfileId
          ? { kind: 'inbox' }
          : view
      );
      setGraphLimitByTab({});
      setGraphPaginationByTab({});
      setDiffStyleByTab({});
      setWipScopeByTab({});
      setCommitComposerFocusByTab({});
      setFileFocusByTab({});
      setReviewTargetByTab({});
      reviewViewStateByTabRef.current = {};

      const nextTab = nextWorkspace.tabs.find((tab) => tab.id === nextWorkspace.activeTabId);

      if (nextTab) {
        await prepareRepositoryForProfileTransition(
          queryClient,
          nextTab.path,
          initialCommitGraphLimit(settings.graphPageSize)
        ).catch(() => undefined);
      }
      // GitHub avatar lookups use the active profile's credentials.
      void queryClient.invalidateQueries({ queryKey: ['commit-graph-avatars'] });
    } finally {
      const remainingMs = PROFILE_TRANSITION_MIN_MS - (window.performance.now() - startedAt);

      if (remainingMs > 0) {
        await delay(remainingMs);
      }

      setProfileTransition((transition) =>
        transition ? { ...transition, phase: 'revealing' } : transition
      );
      await delay(PROFILE_TRANSITION_EXIT_MS);
      setProfileTransition(undefined);
    }
  }, [
    activeWorkspaceProfile,
    activateProfile,
    profiles,
    queryClient,
    settings.graphPageSize
  ]);

  useEffect(() => {
    const target = pullRequestDeepLinkQueue[0];

    if (!target || !hasLoadedProfiles) {
      return;
    }

    const targetKey = pullRequestDeepLinkTargetKey(target);

    if (openingPullRequestDeepLinkRef.current === targetKey) {
      return;
    }

    openingPullRequestDeepLinkRef.current = targetKey;
    setPullRequestDeepLinkError(undefined);

    void (async () => {
      const matchingProfiles = profilesForPullRequestDeepLink(
        target,
        profiles,
        workspace.activeProfileId
      );

      if (matchingProfiles.length === 0) {
        throw new Error(`Connect a GitHub profile for ${target.host} first.`);
      }

      let match:
        | { profile: GitProfile; pullRequest: GitHubPullRequestSummary }
        | undefined;
      let lastProfileError: unknown;

      for (const profile of matchingProfiles) {
        let pullRequest: GitHubPullRequestSummary | undefined;

        try {
          const inbox = await queryClient.fetchQuery(
            gitHubPullRequestInboxQueryOptions(profile.id, 'interactive')
          );
          pullRequest = findPullRequestForDeepLink(target, inbox);
        } catch (error: unknown) {
          lastProfileError = error;
        }

        if (!pullRequest) {
          try {
            pullRequest = await queryClient.fetchQuery(
              gitHubPullRequestDetailQueryOptions({
                profileId: profile.id,
                owner: target.owner,
                repository: target.repository,
                number: target.number
              })
            );
          } catch (error: unknown) {
            // A different connected profile for this host may still have access.
            lastProfileError = error;
          }
        }

        if (pullRequest) {
          match = { profile, pullRequest };
          break;
        }
      }

      if (!match) {
        if (lastProfileError) {
          throw lastProfileError;
        }

        throw new Error(
          'This pull request is not accessible from any connected GitHub account.'
        );
      }

      // Asked once for the whole link; declining to discard unsaved text drops it.
      if (!(await confirmPullRequestLeave())) return;
      if (workspace.activeProfileId !== match.profile.id) {
        await handleActivateProfile(match.profile.id, match.profile, { leaveConfirmed: true });
      }

      setIsStartTabActive(false);
      setGitHubWorkspaceViewNow({ kind: 'review', pullRequest: match.pullRequest });
      setCompactSidebarOpen(false);
    })()
      .catch((error: unknown) => {
        const message = error instanceof Error
          ? error.message
          : 'The pull request could not be opened.';

        setPullRequestDeepLinkError(
          `Could not open ${target.owner}/${target.repository}#${target.number}: ${message}`
        );
      })
      .finally(() => {
        openingPullRequestDeepLinkRef.current = undefined;
        setPullRequestDeepLinkQueue((targets) =>
          targets.filter(
            (candidate) => pullRequestDeepLinkTargetKey(candidate) !== targetKey
          )
        );
      });
  }, [
    handleActivateProfile,
    hasLoadedProfiles,
    profiles,
    pullRequestDeepLinkQueue,
    queryClient,
    workspace.activeProfileId
  ]);

  // Saving the active profile re-applies it so its identity and GitHub account take effect now;
  // other profiles are only stored until someone switches to them.
  async function handleSaveProfile(profile: GitProfile): Promise<void> {
    const nextProfiles = await window.api.saveProfile(profile);
    setProfiles(nextProfiles);
    if (profile.id === workspace.activeProfileId) {
      await handleActivateProfile(
        profile.id,
        nextProfiles.find((candidate) => candidate.id === profile.id)
      );
    }
  }

  function handleCloseTab(tabId: string): Promise<void> {
    const tab = workspace.tabs.find((candidate) => candidate.id === tabId);
    const closing = closeTab(tabId);

    if (!tab) {
      return closing;
    }

    recentlyClosedRepositoriesRef.current = rememberClosedRepository(recentlyClosedRepositoriesRef.current, tab.path);
    clearRepositoryQueries(queryClient, tab.path);
    setGraphLimitByTab((value) => withoutRecordKey(value, tabId));
    setGraphPaginationByTab((value) => withoutRecordKey(value, tabId));
    setBulkSelectionByTab((value) => withoutRecordKey(value, tabId));
    setDiffStyleByTab((value) => withoutRecordKey(value, tabId));
    setWipScopeByTab((value) => withoutRecordKey(value, tabId));
    setCommitComposerFocusByTab((value) => withoutRecordKey(value, tabId));
    setFileFocusByTab((value) => withoutRecordKey(value, tabId));
    setReviewTargetByTab((value) => withoutRecordKey(value, tabId));
    delete reviewViewStateByTabRef.current[tabId];
    return closing;
  }

  async function handleCloseTabsFrom(tabId: string, scope: 'others' | 'right'): Promise<void> {
    const closingIds = tabsToClose(workspace.tabs.map((tab) => tab.id), tabId, scope);

    if (scope === 'others' || closingIds.includes(workspace.activeTabId ?? '')) {
      await handleActivateRepositoryTab(tabId);
    }

    // Close one at a time so each workspace update from the main process lands in order.
    for (const closingId of closingIds) {
      await handleCloseTab(closingId);
    }
  }

  function handleOpenStartTab(): void {
    leavePullRequestThen(() => {
      setGitHubWorkspaceViewNow(undefined);
      setIsStartTabOpen(true);
      setIsStartTabActive(true);
    });
  }

  function handleActivateStartTab(): void {
    leavePullRequestThen(() => {
      setGitHubWorkspaceViewNow(undefined);
      setIsStartTabActive(true);
    });
  }

  function handleCloseStartTab(): void {
    if (workspace.tabs.length === 0) {
      return;
    }

    setIsStartTabOpen(false);
    setIsStartTabActive(false);
  }

  function currentTabStop(): TabStop | undefined {
    if (gitHubWorkspaceView) {
      return undefined;
    }

    if (isStartTabActive) {
      return { kind: 'start' };
    }

    return workspace.activeTabId ? { kind: 'repository', tabId: workspace.activeTabId } : undefined;
  }

  function activateTabStop(stop: TabStop): void {
    if (stop.kind === 'start') {
      handleActivateStartTab();
      return;
    }

    void handleActivateRepositoryTab(stop.tabId);
  }

  async function handleMenuCommand(command: MenuCommand): Promise<void> {
    if (tabCommandsRef.current.isModalOpen) {
      return;
    }

    switch (command) {
      case 'new-tab':
        handleOpenStartTab();
        return;
      case 'open-settings':
        handleOpenSettings();
        return;
      case 'next-tab':
      case 'previous-tab': {
        const stop = adjacentTabStop(tabCommandsRef.current.stops, currentTabStop(), command === 'next-tab' ? 1 : -1);
        if (stop) activateTabStop(stop);
        return;
      }
      case 'close-tab':
        // Dashboards and pull requests have their own close controls.
        if (gitHubWorkspaceView) return;
        if (isStartTabActive) handleCloseStartTab();
        else if (activeTab) handleCloseTab(activeTab.id);
        return;
      case 'reopen-closed-tab': {
        const [repoPath, ...remaining] = recentlyClosedRepositoriesRef.current;
        if (!repoPath) return;
        recentlyClosedRepositoriesRef.current = remaining;
        if (await openRepositoryAtPath(repoPath)) showOpenedRepository();
        return;
      }
      case 'open-repository':
        if (await openRepository()) showOpenedRepository();
        return;
    }
  }

  async function handleOpenDroppedRepositories(paths: string[]): Promise<void> {
    let openedAny = false;

    for (const repoPath of paths) {
      if (await openRepositoryAtPath(repoPath)) {
        openedAny = true;
      }
    }

    if (openedAny) {
      if (isStartTabActive) completeStartPageAction();
      showOpenedRepository();
    }
  }

  function showOpenedRepository(): void {
    leavePullRequestThen(() => {
      setGitHubWorkspaceViewNow(undefined);
      setIsStartTabActive(false);
    });
  }

  async function handleActivateRepositoryTab(tabId: string): Promise<void> {
    if (!(await confirmPullRequestLeave())) return;
    setGitHubWorkspaceViewNow(undefined);
    setIsStartTabActive(false);
    await activateTab(tabId);
  }

  function completeStartPageAction(): void {
    setIsStartTabOpen(false);
    setIsStartTabActive(false);
  }

  async function handleOpenRepositoryFromStart(): Promise<boolean> {
    const openedWorkspace = await openRepository();

    if (!openedWorkspace) {
      return false;
    }

    completeStartPageAction();
    return true;
  }

  async function handleOpenRepositoryFromUnavailable(): Promise<void> {
    if (!activeTab) {
      return;
    }

    const unavailableTabId = activeTab.id;
    const openedWorkspace = await openRepository();

    if (!openedWorkspace) {
      return;
    }

    handleCloseTab(unavailableTabId);
  }

  async function handleOpenRecentRepositoryFromStart(repoPath: string): Promise<boolean> {
    const openedWorkspace = await openRepositoryAtPath(repoPath);

    if (!openedWorkspace) {
      return false;
    }

    completeStartPageAction();
    return true;
  }

  async function handleInitializeRepositoryFromStart(
    input: RepositoryInitializeInput
  ): Promise<boolean> {
    const initializedWorkspace = await initializeRepository(input);

    if (!initializedWorkspace) {
      return false;
    }

    completeStartPageAction();
    return true;
  }

  async function handleCloneRepositoryFromStart(input: RepositoryCloneInput): Promise<boolean> {
    const clonedWorkspace = await cloneRepository(input);

    if (!clonedWorkspace) {
      return false;
    }

    completeStartPageAction();
    return true;
  }

  function handleSetDiffStyle(style: DiffStyle): void {
    if (!diffStyleKey) {
      return;
    }

    setDiffStyleByTab((value) => ({ ...value, [diffStyleKey]: style }));
  }

  async function handleSaveSettings(nextSettings: AppSettings): Promise<void> {
    setIsSettingsSaving(true);
    setSettingsErrorMessage(undefined);

    try {
      const remoteAvatarsChanged = nextSettings.remoteAvatars !== settings.remoteAvatars;
      const savedSettings = await window.api.updateSettings(nextSettings);
      setSettings(savedSettings);
      setGraphLimitByTab({});
      setGraphPaginationByTab({});

      if (remoteAvatarsChanged) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['commit-graph'] }),
          queryClient.invalidateQueries({ queryKey: ['commit-graph-avatars'] })
        ]);
      }

      setIsSettingsOpen(false);
    } catch (error) {
      setSettingsErrorMessage(error instanceof Error ? error.message : 'Unable to save settings.');
    } finally {
      setIsSettingsSaving(false);
    }
  }

  function handleOpenProfileSettings(): void {
    setSettingsSection('profiles');
    setIsSettingsOpen(true);
  }

  function handleOpenSettings(): void {
    setSettingsSection(undefined);
    setIsSettingsOpen(true);
    setCodexSkillState(undefined);
    setCodexSkillErrorMessage(undefined);
    void window.api.getCodexAgentNotesSkillState()
      .then(setCodexSkillState)
      .catch((error: unknown) => {
        setCodexSkillErrorMessage(
          error instanceof Error ? error.message : 'Unable to inspect the Codex skill.'
        );
      });
  }

  async function handleInstallCodexSkill(): Promise<void> {
    setIsCodexSkillBusy(true);
    setCodexSkillErrorMessage(undefined);

    try {
      setCodexSkillState(await window.api.installCodexAgentNotesSkill());
    } catch (error) {
      setCodexSkillErrorMessage(
        error instanceof Error ? error.message : 'Unable to install the Codex skill.'
      );
    } finally {
      setIsCodexSkillBusy(false);
    }
  }

  async function handleRemoveCodexSkill(): Promise<void> {
    setIsCodexSkillBusy(true);
    setCodexSkillErrorMessage(undefined);

    try {
      setCodexSkillState(await window.api.removeCodexAgentNotesSkill());
    } catch (error) {
      setCodexSkillErrorMessage(
        error instanceof Error ? error.message : 'Unable to remove the Codex skill.'
      );
    } finally {
      setIsCodexSkillBusy(false);
    }
  }

  function handleChangeWipScope(path: string, scope: WipDiffScope): void {
    if (!activeTab) {
      return;
    }

    setWipScopeByTab((value) => ({
      ...value,
      [activeTab.id]: {
        ...(value[activeTab.id] ?? {}),
        [path]: scope
      }
    }));
  }

  function handleSetReviewOpen(open: boolean): void {
    if (!activeTab) {
      return;
    }

    if (open) {
      if (!selectedRow || selectedRow.node.kind === 'stash' || selectedRow.machineWip) {
        return;
      }

      setIsCommitSearchOpen(false);
      void selectFile(activeTab.id, undefined);
      setReviewTargetByTab((value) => ({
        ...value,
        [activeTab.id]:
          selectedRow.node.kind === 'wip'
            ? { kind: 'wip', scope: 'all' }
            : { kind: 'commit', sha: selectedRow.sha }
      }));
      delete reviewViewStateByTabRef.current[activeTab.id];
      return;
    }

    setReviewTargetByTab((value) => withoutRecordKey(value, activeTab.id));
    delete reviewViewStateByTabRef.current[activeTab.id];
  }

  function handleOpenBranchReview(name: string, sha: string): void {
    if (!activeTab) {
      return;
    }

    setIsCommitSearchOpen(false);
    setCompactSidebarOpen(false);
    handleBulkSelectionChange([]);
    void selectCommit(activeTab.id, sha);
    void selectFile(activeTab.id, undefined);
    setReviewTargetByTab((value) => ({
      ...value,
      [activeTab.id]: { kind: 'branch', name, sha }
    }));
    delete reviewViewStateByTabRef.current[activeTab.id];
  }

  async function handleStageAllWip(): Promise<void> {
    await runRepositoryOperation('Stage all files', (repoPath) => window.api.stageAll(repoPath));
  }

  function handleOpenWipCommitComposer(): void {
    if (!activeTab) {
      return;
    }

    handleBulkSelectionChange([]);
    openHistoryDetailPanel();
    void selectCommit(activeTab.id, 'wip');
    setCommitComposerFocusByTab((value) => ({
      ...value,
      [activeTab.id]: (value[activeTab.id] ?? 0) + 1
    }));
  }

  function handleOpenWipChanges(): void {
    if (!activeTab) {
      return;
    }

    handleBulkSelectionChange([]);
    openHistoryDetailPanel();
    void selectFile(activeTab.id, undefined);
    void selectCommit(activeTab.id, 'wip');
  }

  function handleOpenConflictFile(path: string): void {
    if (!activeTab) {
      return;
    }

    const tabId = activeTab.id;
    handleBulkSelectionChange([]);
    setFileFocusByTab((value) => ({
      ...value,
      [tabId]: (value[tabId] ?? 0) + 1
    }));
    void (async () => {
      await selectCommit(tabId, 'wip');
      await selectFile(tabId, path);
    })();
  }

  function handleSelectFile(path: string | undefined): void {
    if (!activeTab) {
      return;
    }

    if (path) {
      setIsCommitSearchOpen(false);
      setReviewTargetByTab((value) => withoutRecordKey(value, activeTab.id));
      delete reviewViewStateByTabRef.current[activeTab.id];
      setFileFocusByTab((value) => ({
        ...value,
        [activeTab.id]: (value[activeTab.id] ?? 0) + 1
      }));
    }

    void selectFile(activeTab.id, path);
  }

  async function runRepositoryOperation(
    label: string,
    action: (repoPath: string) => Promise<GitOperationResult>,
    options: RepositoryOperationOptions = {}
  ): Promise<boolean> {
    const requestedRepoPath = options.repoPath ?? activeTab?.path;
    const retryable = options.retryable ?? false;
    const background = options.background ?? false;

    if (!requestedRepoPath) {
      return false;
    }

    const requestedRepoHasForegroundOperation =
      Boolean(
        activeRepositoryOperations[requestedRepoPath] &&
          !activeRepositoryOperations[requestedRepoPath]?.background
      ) ||
      operationLogEntries.some(
        (entry) =>
          entry.repoPath === requestedRepoPath &&
          entry.status === 'pending' &&
          !entry.background
      );

    if (
      requestedRepoHasForegroundOperation ||
      operationStartGuardRef.current.has(requestedRepoPath)
    ) {
      return false;
    }

    if (!background) {
      operationStartGuardRef.current.add(requestedRepoPath);
    }

    const id = createLogId();
    const happenedAt = new Date().toISOString();
    if (retryable) {
      operationRetryActionsRef.current.set(id, { label, action, repoPath: requestedRepoPath, retryable: true });
    }
    setOperationLogEntries((entries) => [
      createOptimisticOperationEntry({
        id,
        repoPath: requestedRepoPath,
        label,
        happenedAt,
        retryable,
        background
      }),
      ...entries.filter((entry) => entry.id !== options.replacesEntryId)
    ]);

    try {
      const repositoryKey =
        useWorkspaceStore
          .getState()
          .workspace.tabs.find((tab) => tab.path === requestedRepoPath)?.commonDir ??
        requestedRepoPath;

      return await repositoryOperationQueueRef.current.schedule(repositoryKey, async () => {
        setActiveRepositoryOperations((operations) => ({
          ...operations,
          [requestedRepoPath]: {
            id,
            repoPath: requestedRepoPath,
            label,
            phase: 'running',
            background,
            checkout: options.checkout
          }
        }));
        setOperationLogEntries((entries) =>
          entries.map((entry) =>
            entry.id === id ? { ...entry, phase: 'running' } : entry
          )
        );

        try {
          const result = await action(requestedRepoPath);
          if (result.lastFetchedAt) {
            queryClient.setQueryData<GitRepositoryOverview>(repositoryOverviewQueryKey(result.repoPath), (overview) =>
              overview ? { ...overview, lastFetchedAt: result.lastFetchedAt } : overview
            );
          }
          setActiveRepositoryOperations((operations) => {
            const operation = operations[requestedRepoPath];
            return operation?.id === id
              ? { ...operations, [requestedRepoPath]: { ...operation, phase: 'refreshing' } }
              : operations;
          });
          setOperationLogEntries((entries) =>
            entries.map((entry) =>
              entry.id === id
                ? {
                    ...entry,
                    status: 'pending',
                    phase: 'refreshing',
                    detail: 'Updating repository data…'
                  }
                : entry
            )
          );
          await invalidateRepositoryQueries(queryClient, result.repoPath, result.invalidates ?? []);

          const status =
            result.operation?.status === 'conflicted' || result.conflictState?.isActive
              ? 'conflict'
              : 'success';
          const resultDetail = result.conflictState?.message ?? result.operation?.message;
          const savedChanges = options.savesChangesInStashes && isSavedInStashesMessage(result.operation?.message ?? '');
          const detail = savedChanges ? withSavedInStashesNote(resultDetail) : resultDetail;
          operationRetryActionsRef.current.delete(id);
          setOperationLogEntries((entries) =>
            entries.map((entry) =>
              entry.id === id
                ? {
                    ...entry,
                    label: result.operation?.label ?? label,
                    status,
                    phase: 'completed',
                    canRetry: false,
                    waitsForRefresh: false,
                    detail,
                    // The conflict banner cannot say where the saved changes went.
                    persistent: status === 'conflict' && savedChanges,
                    happenedAt: result.happenedAt
                  }
                : entry
            )
          );
          return true;
        } catch (error) {
          const message = ipcErrorMessage(error, 'Git operation failed.');
          const failureState = options.failureState?.(message);
          setOperationLogEntries((entries) =>
            applyOperationFailure(entries, id, message, new Date().toISOString(), failureState)
          );
          options.onFailure?.({ repoPath: requestedRepoPath, message });
          if (options.refreshOnFailure) {
            await invalidateRepositoryQueries(queryClient, requestedRepoPath).catch(() => undefined);
          }
          return false;
        } finally {
          setActiveRepositoryOperations((operations) => {
            if (operations[requestedRepoPath]?.id !== id) {
              return operations;
            }

            const nextOperations = { ...operations };
            delete nextOperations[requestedRepoPath];
            return nextOperations;
          });
        }
      });
    } finally {
      if (!background) {
        operationStartGuardRef.current.delete(requestedRepoPath);
      }
    }
  }

  function handleDismissOperation(id: string): void {
    operationRetryActionsRef.current.delete(id);
    setOperationLogEntries((entries) => entries.filter((entry) => entry.id !== id));
  }

  async function handleCancelOperation(entry: OperationLogEntry): Promise<void> {
    if (!entry.operationId) {
      return;
    }

    const result = await window.api.cancelRepositoryOperation(entry.repoPath, entry.operationId);
    setOperationLogEntries((entries) =>
      entries.map((candidate) =>
        candidate.id === entry.id
          ? {
              ...candidate,
              detail: result.message,
              happenedAt: new Date().toISOString()
            }
          : candidate
      )
    );
  }

  function handleRetryOperation(entry: OperationLogEntry): void {
    const retry = operationRetryActionsRef.current.get(entry.id);
    operationRetryActionsRef.current.delete(entry.id);
    setOperationLogEntries((entries) => entries.filter((candidate) => candidate.id !== entry.id));

    if (retry) {
      void runRepositoryOperation(retry.label, retry.action, {
        repoPath: retry.repoPath,
        retryable: retry.retryable
      });
    }
  }

  function repositoryOverviewForPath(repoPath: string): GitRepositoryOverview | undefined {
    return queryClient.getQueryData<GitRepositoryOverview>(repositoryOverviewQueryKey(repoPath));
  }

  function repositoryNameForPath(repoPath: string): string {
    return workspaceTabsRef.current.find((tab) => tab.path === repoPath)?.name ?? repoPath;
  }

  function isRepositoryRecoveryUnavailable(repoPath: string): boolean {
    return (
      localMutationCount > 0 ||
      !workspace.tabs.some((tab) => tab.path === repoPath) ||
      Boolean(activeRepositoryOperations[repoPath] && !activeRepositoryOperations[repoPath]?.background) ||
      operationLogEntries.some(
        (entry) => entry.repoPath === repoPath && entry.status === 'pending' && !entry.background
      )
    );
  }

  async function handleReviewBlockedChanges(entry: OperationLogEntry): Promise<void> {
    const tab = workspace.tabs.find((candidate) => candidate.path === entry.recovery?.repoPath);

    if (!tab) {
      return;
    }

    await handleActivateRepositoryTab(tab.id);
    setBulkSelectionByTab((value) => ({ ...value, [tab.id]: [] }));
    setReviewTargetByTab((value) => withoutRecordKey(value, tab.id));
    delete reviewViewStateByTabRef.current[tab.id];
    openHistoryDetailPanel();
    await selectFile(tab.id, undefined);
    await selectCommit(tab.id, 'wip');
  }

  function handleStashAndRetryPull(entry: OperationLogEntry): void {
    const recovery = entry.recovery;

    if (!recovery) {
      return;
    }

    openCommandDialog({
      title: `Stash changes and pull ${recovery.branchName}?`,
      description: `This updates ${recovery.branchName} in ${recovery.repoName}.`,
      detailItems: stashAndPullDialogItems(recovery),
      confirmLabel: 'Stash and Pull',
      icon: Archive,
      fields: [],
      onSubmit() {
        void runRepositoryOperation(
          `Stash and pull ${recovery.branchName}`,
          (repoPath) => window.api.pullRepository(repoPath, {
            mode: recovery.mode,
            expectedBranch: recovery.branchName,
            stashChanges: true
          }),
          {
            repoPath: recovery.repoPath,
            replacesEntryId: entry.id,
            refreshOnFailure: true,
            savesChangesInStashes: true,
            failureState: resolveStashedOperationFailure
          }
        );
      }
    });
  }

  function handleResetBlockedBranch(entry: OperationLogEntry): void {
    const recovery = entry.recovery;

    if (recovery?.upstream) {
      openResetLocalBranchDialog({
        repoPath: recovery.repoPath,
        localName: recovery.branchName,
        remoteName: recovery.upstream,
        replacesEntryId: entry.id
      });
    }
  }

  function handleCopyOperationDetails(entry: OperationLogEntry): void {
    const detail = [entry.label, entry.status, entry.detail].filter(Boolean).join('\n');
    void navigator.clipboard.writeText(detail);
  }

  function openCommandDialog(dialog: Omit<CommandDialogConfig, 'id'>): void {
    setCommandDialog({
      ...dialog,
      id: createLogId()
    });
  }

  function handleFetch(): void {
    const tabId = activeTab?.id;

    void runRepositoryOperation('Fetch', (repoPath) => window.api.fetchRepository(repoPath), {
      retryable: true
    }).then((completed) => {
      if (!completed || !tabId) {
        return;
      }

      setGraphScrollResetByTab((signals) => ({
        ...signals,
        [tabId]: (signals[tabId] ?? 0) + 1
      }));
    });
  }

  function handleFetchRemote(remote: GitRemote): void {
    const tabId = activeTab?.id;

    void runRepositoryOperation(
      `Fetch ${remote.name}`,
      (repoPath) => window.api.fetchRemote(repoPath, remote.name),
      { retryable: true }
    ).then((completed) => {
      if (!completed || !tabId) {
        return;
      }

      setGraphScrollResetByTab((signals) => ({
        ...signals,
        [tabId]: (signals[tabId] ?? 0) + 1
      }));
    });
  }

  function handleAddRemote(): void {
    openCommandDialog({
      title: 'Add remote',
      icon: Cloud,
      description: 'Connect this repository to another Git remote.',
      confirmLabel: 'Add Remote',
      fields: [
        {
          id: 'name',
          kind: 'text',
          label: 'Name',
          value: '',
          placeholder: 'origin',
          required: true,
          autoFocus: true
        },
        {
          id: 'fetchUrl',
          kind: 'text',
          label: 'Fetch URL',
          value: '',
          placeholder: 'git@github.com:owner/repository.git',
          required: true
        },
        {
          id: 'pushUrl',
          kind: 'text',
          label: 'Push URL',
          value: '',
          placeholder: 'Uses the fetch URL when empty',
          helper: 'Optional. Use this when pushes should go to a different URL.'
        }
      ],
      onSubmit: ({ text }) => {
        void runRepositoryOperation(`Add remote ${text.name.trim()}`, (repoPath) =>
          window.api.addRemote(repoPath, {
            name: text.name,
            fetchUrl: text.fetchUrl,
            pushUrl: text.pushUrl || undefined
          })
        );
      }
    });
  }

  function handleEditRemote(remote: GitRemote): void {
    openCommandDialog({
      title: `Edit remote ${remote.name}`,
      icon: Cloud,
      description: 'Update the remote name and its fetch or push destinations.',
      confirmLabel: 'Save Remote',
      fields: [
        {
          id: 'name',
          kind: 'text',
          label: 'Name',
          value: remote.name,
          required: true,
          autoFocus: true
        },
        {
          id: 'fetchUrl',
          kind: 'text',
          label: 'Fetch URL',
          value: remote.fetchUrl ?? '',
          required: true
        },
        {
          id: 'pushUrl',
          kind: 'text',
          label: 'Push URL',
          value: remote.pushUrlExplicit ? remote.pushUrl ?? '' : '',
          placeholder: 'Uses the fetch URL when empty',
          helper: 'Leave empty to use the fetch URL for pushes.'
        }
      ],
      onSubmit: ({ text }) => {
        void runRepositoryOperation(`Edit remote ${remote.name}`, (repoPath) =>
          window.api.updateRemote(repoPath, {
            oldName: remote.name,
            name: text.name,
            fetchUrl: text.fetchUrl,
            pushUrl: text.pushUrl || undefined
          })
        );
      }
    });
  }

  function handleRemoveRemote(remote: GitRemote): void {
    openCommandDialog({
      title: `Remove remote ${remote.name}?`,
      description: 'This removes the remote configuration and its remote-tracking branches from this repository.',
      detail: remote.fetchUrl,
      confirmLabel: 'Remove Remote',
      tone: 'danger',
      fields: [],
      onSubmit: () => {
        void runRepositoryOperation(`Remove remote ${remote.name}`, (repoPath) =>
          window.api.removeRemote(repoPath, remote.name)
        );
      }
    });
  }

  function runPullWithRecovery(pull: PullOperation): Promise<boolean> {
    const pullRepoPath = pull.repoPath ?? activeTab?.path;
    const { expectedBranch, mode } = pull;
    // A failed checkout before the pull says the same words, but pull recovery cannot fix it.
    let reachedPull = !pull.prepare;

    return runRepositoryOperation(
      pull.label,
      async (repoPath) => {
        await pull.prepare?.(repoPath);
        reachedPull = true;
        return window.api.pullRepository(repoPath, { mode, expectedBranch });
      },
      {
        repoPath: pullRepoPath,
        checkout: pull.checkout,
        refreshOnFailure: true,
        failureState: (message) => {
          if (!reachedPull || !expectedBranch || !pullRepoPath) {
            return undefined;
          }

          return resolvePullFailure(message, {
            repoPath: pullRepoPath,
            repoName: repositoryNameForPath(pullRepoPath),
            branchName: expectedBranch,
            upstream:
              repositoryOverviewForPath(pullRepoPath)?.refs.localBranches
                .find((branch) => branch.name === expectedBranch)?.upstream ?? pull.upstream,
            mode
          });
        }
      }
    );
  }

  function upstreamForBranch(name: string): string | undefined {
    return repositoryQuery.data?.refs.localBranches.find((branch) => branch.name === name)?.upstream;
  }

  function handlePull(mode: 'ff' | 'ff-only' | 'rebase' = 'ff-only'): void {
    const branch = repositoryQuery.data?.status.branch;
    const expectedBranch = branch && !branch.isDetached ? branch.head : undefined;
    const label = mode === 'rebase'
      ? 'Pull with rebase'
      : mode === 'ff'
        ? 'Pull fast-forward if possible'
        : 'Pull fast-forward only';
    void runPullWithRecovery({ label, mode, expectedBranch, upstream: branch?.upstream });
  }

  function handlePrimarySync(operation: PrimarySyncOperation): void {
    if (operation === 'fetch-all') {
      handleFetch();
      return;
    }

    handlePull(
      operation === 'pull-rebase'
        ? 'rebase'
        : operation === 'pull-ff'
          ? 'ff'
          : 'ff-only'
    );
  }

  function handleChangeDefaultSyncOperation(defaultSyncOperation: PrimarySyncOperation): void {
    void window.api.updateSettings({ defaultSyncOperation }).then(setSettings).catch((error: unknown) => {
      setSettingsErrorMessage(
        error instanceof Error ? error.message : 'Unable to save the default sync operation.'
      );
    });
  }

  function handlePullBranch(name: string): void {
    void runPullWithRecovery({
      label: `Pull ${name}`,
      mode: 'ff-only',
      expectedBranch: name,
      upstream: upstreamForBranch(name)
    });
  }

  function handleCopyBranchName(name: string): void {
    void navigator.clipboard.writeText(name);
  }

  function handleSetBranchUpstream(name: string): void {
    const remoteBranches = [...(repositoryQuery.data?.refs.remoteBranches ?? [])].sort(
      (left, right) => {
        const leftMatches = branchNameFromRemoteRef(left.name) === name ? 0 : 1;
        const rightMatches = branchNameFromRemoteRef(right.name) === name ? 0 : 1;
        return leftMatches - rightMatches || left.name.localeCompare(right.name);
      }
    );
    const firstRemoteBranch = remoteBranches[0];

    if (!firstRemoteBranch) {
      return;
    }

    openCommandDialog({
      title: `Set upstream for ${name}`,
      icon: Link2,
      description: 'Choose the existing remote branch this local branch should track.',
      confirmLabel: 'Set Upstream',
      fields: [
        {
          id: 'upstream',
          kind: 'select',
          label: 'Remote branch',
          value: firstRemoteBranch.name,
          options: remoteBranches.map((branch) => ({
            value: branch.name,
            label: branch.name,
            description:
              branchNameFromRemoteRef(branch.name) === name
                ? 'Same branch name'
                : `Track ${branch.name}`
          }))
        }
      ],
      onSubmit(values) {
        const upstream = dialogText(values, 'upstream');

        if (!upstream) {
          return;
        }

        void runRepositoryOperation(`Set upstream for ${name}`, (repoPath) =>
          window.api.setBranchUpstream(repoPath, { branch: name, upstream })
        );
      }
    });
  }

  function handlePush(): void {
    const branch = repositoryQuery.data?.refs.localBranches.find((candidate) => candidate.current);
    const pushPlan = branch
      ? createPushPlan(branch, repositoryQuery.data?.remotes ?? [])
      : undefined;

    setPushRejectionPrompt(undefined);
    void runRepositoryOperation(
      'Push',
      (repoPath) =>
        window.api.pushRepository(
          repoPath,
          pushPlan
            ? {
                forceWithLease: false,
                branch: pushPlan.branchName,
                expectedLocalSha: pushPlan.expectedLocalSha,
                target: pushPlan.target
              }
            : { forceWithLease: false }
        ),
      {
        onFailure: ({ repoPath, message }) => {
          if (pushPlan && isNonFastForwardPushError(message)) {
            setPushRejectionPrompt(
              createPushRejectionPrompt(
                repoPath,
                pushPlan,
                repositoryQuery.data?.refs.remoteBranches ?? []
              )
            );
          }
        }
      }
    );
  }

  function handlePushBranch(name: string): void {
    const branch = repositoryQuery.data?.refs.localBranches.find((candidate) => candidate.name === name);
    const pushPlan = branch
      ? createPushPlan(branch, repositoryQuery.data?.remotes ?? [])
      : undefined;

    setPushRejectionPrompt(undefined);
    void runRepositoryOperation(
      `Push ${name}`,
      (repoPath) =>
        window.api.pushRepository(
          repoPath,
          pushPlan
            ? {
                forceWithLease: false,
                branch: pushPlan.branchName,
                expectedLocalSha: pushPlan.expectedLocalSha,
                target: pushPlan.target
              }
            : { forceWithLease: false, branch: name }
        ),
      {
        onFailure: ({ repoPath, message }) => {
          if (pushPlan && isNonFastForwardPushError(message)) {
            setPushRejectionPrompt(
              createPushRejectionPrompt(
                repoPath,
                pushPlan,
                repositoryQuery.data?.refs.remoteBranches ?? []
              )
            );
          }
        }
      }
    );
  }

  function handlePushBranchWithTag(name: string, tagName: string): void {
    const branch = repositoryQuery.data?.refs.localBranches.find((candidate) => candidate.name === name);

    if (!branch) {
      return;
    }

    setPushRejectionPrompt(undefined);
    void runRepositoryOperation(
      `Push ${name} & Push ${tagName}`,
      (repoPath) =>
        window.api.publishBranchWithTag(repoPath, {
          branch: name,
          expectedLocalSha: branch.sha,
          tagName
        })
    );
  }

  function handlePullRejectedBranch(prompt: PushRejectionPrompt): void {
    setPushRejectionPrompt(undefined);

    if (prompt.isCurrentBranch) {
      void runPullWithRecovery({
        label: `Pull ${prompt.branchName}`,
        mode: 'ff-only',
        expectedBranch: prompt.branchName,
        upstream: prompt.remoteBranchName,
        repoPath: prompt.repoPath
      });
      return;
    }

    const activation = resolveLocalBranchActivation(
      prompt.branchName,
      repositoryQuery.data?.worktrees ?? []
    );

    if (activation.kind === 'activate-worktree') {
      void activateWorktreeAndPull(activation.branchName, activation.worktreePath);
      return;
    }

    void runPullWithRecovery({
      label: `Checkout and pull ${prompt.branchName}`,
      mode: 'ff-only',
      expectedBranch: prompt.branchName,
      upstream: prompt.remoteBranchName,
      repoPath: prompt.repoPath,
      prepare: async (repoPath) => {
        await window.api.checkoutRef(repoPath, { kind: 'local', name: prompt.branchName });
      },
      checkout: { targetRef: { kind: 'branch', name: prompt.branchName } }
    });
  }

  function handleOfferForcePush(prompt: PushRejectionPrompt): void {
    if (!settings.confirmForcePush) {
      executeForcePush(prompt);
      return;
    }

    openCommandDialog({
      title: `Force push ${prompt.branchName}?`,
      description: 'Force push is a destructive action and cannot be undone. Are you sure?',
      detail: `This can discard commits from ${prompt.remoteBranchName}. Git Gud uses force-with-lease so the push is refused if the remote changed since your last fetch.`,
      confirmLabel: 'Force Push',
      tone: 'danger',
      fields: [
        {
          id: 'dontAskAgain',
          kind: 'checkbox',
          label: "Don't ask again",
          checked: false,
          helper: 'You can restore this confirmation in Settings → Safety.'
        }
      ],
      onSubmit(values) {
        if (dialogChecked(values, 'dontAskAgain')) {
          void updateForcePushConfirmation(false);
        }
        executeForcePush(prompt);
      }
    });
  }

  function executeForcePush(prompt: PushRejectionPrompt): void {
    setPushRejectionPrompt(undefined);
    void runRepositoryOperation(
      `Force push ${prompt.branchName}`,
      (repoPath) =>
        window.api.pushRepository(repoPath, {
          forceWithLease: true,
          branch: prompt.branchName,
          expectedLocalSha: prompt.expectedLocalSha,
          target: prompt.target
        }),
      { repoPath: prompt.repoPath }
    );
  }

  async function updateForcePushConfirmation(confirmForcePush: boolean): Promise<void> {
    try {
      const savedSettings = await window.api.updateSettings({ confirmForcePush });
      setSettings(savedSettings);
    } catch (error) {
      setSettingsErrorMessage(
        error instanceof Error ? error.message : 'Unable to save the force-push confirmation preference.'
      );
    }
  }

  function handleDiscardWipFile(file: GitFileChangeDetail): void {
    openCommandDialog({
      title: 'Discard file changes',
      description: `Discard all staged and unstaged changes for ${file.path}.`,
      detail: file.status === 'untracked'
        ? 'This deletes the untracked file from disk.'
        : 'This restores the path from HEAD and removes any new worktree file left by an add, copy, or rename.',
      confirmLabel: 'Discard',
      tone: 'danger',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Discard ${file.path}`, (repoPath) => window.api.discardFile(repoPath, file.path));
      }
    });
  }

  function handleDiscardAllWip(): void {
    openCommandDialog({
      title: 'Discard all changes',
      description: 'Permanently discard every staged and unstaged change in this repository.',
      detail: 'Tracked files will be restored to HEAD and untracked files and folders will be deleted. Ignored files are kept.',
      confirmLabel: 'Discard All',
      tone: 'danger',
      fields: [],
      onSubmit() {
        void runRepositoryOperation('Discard all changes', (repoPath) => window.api.discardAllChanges(repoPath));
      }
    });
  }

  function handleOpenRepositoryInApplication(application: ExternalApplication, repoPath?: string): void {
    setRepositoryApplicationId(application.id);
    savePreferredApplication(window.localStorage, application.id, repositoryApplicationStorageKey);
    void runRepositoryOperation(
      `Open in ${application.name}`,
      (targetPath) => window.api.openRepositoryInApplication(targetPath, application.id),
      { repoPath }
    );
  }

  function handleOpenWipFile(file: GitFileChangeDetail): void {
    void runRepositoryOperation(`Open ${file.path}`, (repoPath) => window.api.openFile(repoPath, file.path));
  }

  function handleRevealWipFile(file: GitFileChangeDetail): void {
    void runRepositoryOperation(`Reveal ${file.path}`, (repoPath) => window.api.revealFile(repoPath, file.path));
  }

  function handleIgnoreWipFile(file: GitFileChangeDetail, mode: GitIgnoreInput['mode']): void {
    void runRepositoryOperation(`Ignore ${file.path}`, (repoPath) =>
      window.api.ignorePath(repoPath, { path: file.path, mode })
    );
  }

  function handleOpenRepositoryMaintenance(): void {
    if (activeTab) {
      setRepositoryMaintenance({ repoPath: activeTab.path, repoName: activeTab.name });
    }
  }

  function handleInspectWipFile(file: GitFileChangeDetail, mode: RepositoryInspectorMode): void {
    if (activeTab) {
      setRepositoryInspector({ repoPath: activeTab.path, mode, path: file.path });
    }
  }

  function handleCopyWipFilePath(file: GitFileChangeDetail): void {
    void navigator.clipboard.writeText(file.path);
  }

  function handleCreateBranch(startPoint?: string): void {
    if (branchCreationUnavailableReason || isOperationBusy) return;
    openCommandDialog({
      title: startPoint ? 'Create branch here' : 'Create branch',
      icon: GitBranch,
      description: startPoint
        ? `Create a local branch at ${startPoint.slice(0, 8)}.`
        : 'Create a local branch from the current HEAD.',
      confirmLabel: 'Create branch',
      fields: [
        {
          id: 'name',
          kind: 'text',
          label: 'Branch name',
          value: '',
          placeholder: 'feature/my-branch',
          required: true,
          autoFocus: true
        },
        {
          id: 'checkout',
          kind: 'checkbox',
          label: 'Check out after creating',
          checked: true
        }
      ],
      onSubmit(values) {
        const name = dialogText(values, 'name');

        if (!name) {
          return;
        }

        void runRepositoryOperation(`Create branch ${name}`, (repoPath) =>
          window.api.createBranch(repoPath, {
            name,
            startPoint,
            checkout: dialogChecked(values, 'checkout')
          })
        );
      }
    });
  }

  function openStashDialog(initialPaths?: string[]): void {
    const tab = activeTab;
    if (!tab) {
      return;
    }
    const requestActiveTabEpoch = activeTabContextRef.current.epoch;

    if ((repositoryQuery.data?.status.conflictedCount ?? 0) > 0) {
      openCommandDialog({
        title: 'Resolve conflicts before stashing',
        tone: 'warning',
        acknowledgeOnly: true,
        description: 'Git cannot create a stash while the repository has unresolved conflicts.',
        confirmLabel: 'Close',
        fields: [],
        onSubmit() {}
      });
      return;
    }

    void window.api.getWipDetail(tab.path).then((detail) => {
      if (
        activeTabContextRef.current.path !== tab.path ||
        activeTabContextRef.current.epoch !== requestActiveTabEpoch
      ) {
        return;
      }
      setStashDialog({
        repoPath: tab.path,
        activeTabEpoch: requestActiveTabEpoch,
        files: detail.files,
        defaultMessage: initialPaths?.length === 1
          ? `WIP: ${initialPaths[0]}`
          : repositoryQuery.data?.status.branch.head ?? 'WIP',
        initialPaths
      });
    }).catch((error: unknown) => {
      openCommandDialog({
        title: 'Unable to load changed files',
        tone: 'warning',
        acknowledgeOnly: true,
        description: error instanceof Error ? error.message : 'The changed files could not be loaded.',
        confirmLabel: 'Close',
        fields: [],
        onSubmit() {}
      });
    });
  }

  function handleStashPush(): void {
    openStashDialog();
  }

  function handleStashWipFile(file: GitFileChangeDetail): void {
    openStashDialog([file.path]);
  }

  function handleSubmitStash(input: GitStashPushInput): void {
    const dialog = visibleStashDialog;
    if (!dialog) {
      return;
    }

    setStashDialog(undefined);
    void runRepositoryOperation('Stash selected files', (repoPath) => window.api.stashPush(repoPath, input), {
      repoPath: dialog.repoPath
    });
  }

  function handleStashApply(input: GitStashRefInput): void {
    const { selector } = input;
    openCommandDialog({
      title: `Apply ${selector}`,
      icon: ArchiveRestore,
      description: 'Apply this stash without removing it from the stash list.',
      confirmLabel: 'Apply Stash',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Apply ${selector}`, (repoPath) => window.api.stashApply(repoPath, input));
      }
    });
  }

  function handleStashPop(input?: GitStashRefInput): void {
    const latestStash = repositoryQuery.data?.stashes[0];
    const stashInput = input ?? (latestStash ? { selector: latestStash.selector, expectedSha: latestStash.sha } : undefined);

    if (!stashInput) {
      return;
    }

    const { selector } = stashInput;

    openCommandDialog({
      title: `Pop ${selector}`,
      icon: ArchiveRestore,
      description: 'Apply this stash and remove it if the operation succeeds.',
      confirmLabel: 'Pop Stash',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Pop ${selector}`, (repoPath) => window.api.stashPop(repoPath, stashInput));
      }
    });
  }

  function handleStashDrop(input: GitStashRefInput): void {
    const { selector } = input;
    openCommandDialog({
      title: `Drop ${selector}`,
      description: 'This removes the stash entry from Git.',
      detail: 'Dropped stashes are not recoverable from this app.',
      confirmLabel: 'Drop Stash',
      tone: 'danger',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Drop ${selector}`, (repoPath) => window.api.stashDrop(repoPath, input));
      }
    });
  }

  function handleCheckoutBranch(name: string): void {
    const activation = resolveLocalBranchActivation(name, repositoryQuery.data?.worktrees ?? []);

    if (activation.kind === 'activate-worktree') {
      void activateLinkedWorktreeWip(activation.worktreePath);
      return;
    }

    void runRepositoryOperation(
      `Checkout ${name}`,
      (repoPath) => window.api.checkoutRef(repoPath, { kind: 'local', name }),
      { checkout: { targetRef: { kind: 'branch', name } } }
    );
  }

  function handleCheckoutRemoteBranch(name: string): void {
    openCommandDialog({
      title: 'Checkout remote branch',
      icon: GitBranch,
      description: `Create a local tracking branch from ${name}.`,
      confirmLabel: 'Checkout',
      fields: [
        {
          id: 'localName',
          kind: 'text',
          label: 'Local branch name',
          value: branchNameFromRemoteRef(name),
          required: true,
          autoFocus: true
        }
      ],
      onSubmit(values) {
        const localName = dialogText(values, 'localName');

        if (!localName) {
          return;
        }

        void runRepositoryOperation(
          `Checkout ${localName}`,
          (repoPath) =>
            window.api.checkoutRef(repoPath, {
              kind: 'remote',
              name,
              localName
            }),
          { checkout: { targetRef: { kind: 'remote', name } } }
        );
      }
    });
  }

  function handleActivateRemoteBranch(name: string): void {
    const activation = resolveRemoteBranchActivation(name, repositoryQuery.data?.refs.localBranches ?? []);

    if (activation.kind === 'none') {
      return;
    }

    if (activation.kind === 'checkout-remote') {
      handleCheckoutRemoteBranch(name);
      return;
    }

    if (activation.kind === 'checkout-local') {
      void runRepositoryOperation(
        `Checkout ${activation.branchName}`,
        (repoPath) => window.api.checkoutRef(repoPath, { kind: 'local', name: activation.branchName }),
        { checkout: { targetRef: { kind: 'remote', name } } }
      );
      return;
    }

    if (activation.kind === 'reset-local') {
      handleResetLocalBranchToRemote(activation.branchName, name);
      return;
    }

    if (activation.kind === 'pull') {
      void runPullWithRecovery({
        label: `Pull ${activation.branchName}`,
        mode: 'ff-only',
        expectedBranch: activation.branchName,
        upstream: name,
        checkout: { targetRef: { kind: 'remote', name } }
      });
      return;
    }

    const localActivation = resolveLocalBranchActivation(
      activation.branchName,
      repositoryQuery.data?.worktrees ?? []
    );

    if (localActivation.kind === 'activate-worktree') {
      void activateWorktreeAndPull(localActivation.branchName, localActivation.worktreePath);
      return;
    }

    void runPullWithRecovery({
      label: `Checkout and pull ${activation.branchName}`,
      mode: 'ff-only',
      expectedBranch: activation.branchName,
      upstream: name,
      prepare: async (repoPath) => {
        await window.api.checkoutRef(repoPath, { kind: 'local', name: activation.branchName });
      },
      checkout: { targetRef: { kind: 'remote', name } }
    });
  }

  async function activateWorktreeAndPull(branchName: string, worktreePath: string): Promise<void> {
    const upstream = upstreamForBranch(branchName);
    await activateLinkedWorktreeWip(worktreePath);
    await runPullWithRecovery({
      label: `Pull ${branchName}`,
      mode: 'ff-only',
      expectedBranch: branchName,
      upstream,
      repoPath: worktreePath
    });
  }

  function handleResetLocalBranchToRemote(localName: string, remoteName: string): void {
    if (activeTab) {
      openResetLocalBranchDialog({ repoPath: activeTab.path, localName, remoteName });
    }
  }

  function openResetLocalBranchDialog({
    repoPath: targetRepoPath,
    localName,
    remoteName,
    replacesEntryId
  }: {
    repoPath: string;
    localName: string;
    remoteName: string;
    replacesEntryId?: string;
  }): void {
    const plan = createLocalResetPlan({
      repoName: repositoryNameForPath(targetRepoPath),
      localName,
      remoteName,
      overview: repositoryOverviewForPath(targetRepoPath),
      assumeDirtyCurrent: Boolean(replacesEntryId)
    });

    openCommandDialog({
      title: plan.title,
      description: plan.description,
      detailItems: plan.detailItems,
      confirmLabel: plan.confirmLabel,
      tone: 'danger',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(
          `Reset ${localName} to ${remoteName}`,
          (repoPath) => window.api.checkoutRef(repoPath, {
            kind: 'remote-reset',
            name: remoteName,
            localName,
            stashChanges: plan.stashChanges
          }),
          {
            repoPath: targetRepoPath,
            checkout: { targetRef: { kind: 'remote', name: remoteName } },
            replacesEntryId,
            ...(plan.stashChanges
              ? {
                  refreshOnFailure: true,
                  savesChangesInStashes: true,
                  failureState: resolveStashedOperationFailure
                }
              : {})
          }
        );
      }
    });
  }

  function handleCheckoutCommit(sha: string): void {
    openCommandDialog({
      title: 'Checkout commit',
      icon: GitCommitHorizontal,
      description: `Checkout ${sha.slice(0, 8)} in detached HEAD.`,
      confirmLabel: 'Checkout',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Checkout ${sha.slice(0, 8)}`, (repoPath) => window.api.checkoutRef(repoPath, { kind: 'commit', sha }));
      }
    });
  }

  function handleRenameBranch(name: string): void {
    openCommandDialog({
      title: 'Rename branch',
      icon: PencilLine,
      description: `Rename ${name}.`,
      confirmLabel: 'Rename',
      fields: [
        {
          id: 'newName',
          kind: 'text',
          label: 'New branch name',
          value: name,
          required: true,
          autoFocus: true
        }
      ],
      onSubmit(values) {
        const newName = dialogText(values, 'newName');

        if (!newName || newName === name) {
          return;
        }

        void runRepositoryOperation(`Rename ${name}`, (repoPath) => window.api.renameBranch(repoPath, { oldName: name, newName }));
      }
    });
  }

  function handleDeleteBranch(name: string): void {
    const localBranch = repositoryQuery.data?.refs.localBranches.find((branch) => branch.name === name);
    const remoteBranch = localBranch
      ? resolveRemoteBranchForLocalBranch(localBranch, repositoryQuery.data?.refs.remoteBranches ?? [])
      : undefined;
    const remote = remoteBranch ? remoteBranchDeleteTarget(remoteBranch) : undefined;
    const fields: CommandDialogConfig['fields'] = [
      ...(remote
        ? [
            {
              id: 'target',
              kind: 'select' as const,
              label: 'Delete',
              value: 'local',
              options: [
                {
                  value: 'local',
                  label: 'Local branch only',
                  description: `Delete ${name} from this repository.`
                },
                {
                  value: 'remote',
                  label: `${remote.name}/${remote.branch} only`,
                  description: 'Delete the shared remote branch and keep the local branch.'
                },
                {
                  value: 'both',
                  label: 'Local and remote branches',
                  description: `Delete both ${name} and ${remote.name}/${remote.branch}.`
                }
              ]
            }
          ]
        : []),
      {
        id: 'force',
        kind: 'checkbox',
        label: 'Force delete if not merged',
        checked: false,
        helper: remote ? 'Applies when the local branch is included.' : undefined
      }
    ];

    openCommandDialog({
      title: 'Delete branch',
      description: remote ? `Choose which copy of ${name} to delete.` : `Delete local branch ${name}.`,
      detail: remote
        ? `Deleting ${remote.name}/${remote.branch} changes the shared remote and cannot be undone. Local deletion can be undone from the operation log.`
        : 'Use force only when you intentionally want to delete an unmerged branch.',
      confirmLabel: 'Delete',
      tone: 'danger',
      fields,
      onSubmit(values) {
        const choice = normalizeBranchDeleteChoice(dialogText(values, 'target'));
        const force = dialogChecked(values, 'force');
        const input: GitDeleteBranchInput = choice === 'remote' && remote
          ? { remote, force: false }
          : choice === 'both' && remote
            ? { localName: name, remote, force }
            : { localName: name, force };

        void runRepositoryOperation(`Delete ${name}`, (repoPath) => window.api.deleteBranch(repoPath, input));
      }
    });
  }

  function handleDeleteRemoteBranch(branch: GitRemoteBranchRef): void {
    const remote = remoteBranchDeleteTarget(branch);

    openCommandDialog({
      title: 'Delete remote branch',
      description: `Delete ${branch.name} from ${branch.remote}.`,
      detail: 'This changes the shared remote and cannot be undone in Git Gud.',
      confirmLabel: 'Delete Remote Branch',
      tone: 'danger',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Delete ${branch.name}`, (repoPath) =>
          window.api.deleteBranch(repoPath, { remote, force: false })
        );
      }
    });
  }

  async function handleCreateTagAtCommit(sha: string, name: string): Promise<boolean> {
    return runRepositoryOperation(`Create tag ${name}`, (repoPath) =>
      window.api.createTag(repoPath, {
        name,
        targetSha: sha
      })
    );
  }

  async function handleCreateAndPushTagAtCommit(sha: string, name: string): Promise<boolean> {
    return runRepositoryOperation(`Create tag ${name} and push to origin`, (repoPath) =>
      window.api.createTag(repoPath, {
        name,
        targetSha: sha,
        annotated: true,
        pushRemote: 'origin'
      })
    );
  }

  function handleOpenCreateTagDialog(sha: string): void {
    openCommandDialog({
      title: 'Create tag here',
      icon: Tag,
      description: `Create a tag at ${sha.slice(0, 8)}.`,
      confirmLabel: 'Create Tag',
      fields: [
        {
          id: 'name',
          kind: 'text',
          label: 'Tag name',
          value: '',
          placeholder: 'v1.0.0',
          required: true,
          autoFocus: true
        }
      ],
      onSubmit(values) {
        const name = dialogText(values, 'name');

        if (!name) {
          return;
        }

        void handleCreateTagAtCommit(sha, name);
      }
    });
  }

  function handleOpenCreateAndPushTagDialog(sha: string): void {
    openCommandDialog({
      title: 'Create tag here and push',
      icon: Tag,
      description: `Create an annotated tag at ${sha.slice(0, 8)} and push it to origin.`,
      confirmLabel: 'Create Tag and Push',
      fields: [
        {
          id: 'name',
          kind: 'text',
          label: 'Tag name',
          value: '',
          placeholder: 'v1.0.0',
          required: true,
          autoFocus: true
        }
      ],
      onSubmit(values) {
        const name = dialogText(values, 'name');

        if (!name) {
          return;
        }

        void handleCreateAndPushTagAtCommit(sha, name);
      }
    });
  }

  // One click, like Push: tag the freshly fetched origin/main with the automatic next tag name.
  function handleCreateRelease(): void {
    const name = suggestedTagName;

    if (!activeTab || isOperationBusy || releaseUnavailableReason || !name) {
      return;
    }

    void runRepositoryOperation(
      `Create release ${name}`,
      (repoPath) => window.api.createRelease(repoPath, { name }),
      { refreshOnFailure: true }
    );
  }

  function handleDeleteTag(input: GitTagDeleteInput): void {
    const { name, target } = input;
    const remote = target === 'local' ? undefined : input.remote;
    const description = target === 'local'
      ? `Delete ${name} from this repository.`
      : target === 'remote'
        ? `Delete ${name} from ${remote} and keep the local tag.`
        : `Delete ${name} from this repository and ${remote}.`;
    const detail = target === 'local'
      ? 'The local tag can be restored from the operation log.'
      : target === 'remote'
        ? 'This changes the shared remote and cannot be undone in Git Gud.'
        : 'Remote deletion cannot be undone. The local tag can be restored from the operation log.';

    openCommandDialog({
      title: 'Delete tag',
      description,
      detail,
      confirmLabel: 'Delete Tag',
      tone: 'danger',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Delete tag ${name}`, (repoPath) => window.api.deleteTag(repoPath, input));
      }
    });
  }

  function handlePushTag(name: string, remote: string): void {
    void runRepositoryOperation(`Push tag ${name}`, (repoPath) =>
      window.api.pushTag(repoPath, { name, remote })
    );
  }

  function handleMergeRef(ref: string, label: string): void {
    const branch = repositoryQuery.data?.status.branch;
    const expectedCurrentBranch = branch && !branch.isDetached ? branch.head : undefined;

    openCommandDialog({
      title: 'Merge into current branch',
      icon: GitMerge,
      description: `Merge ${label} into the checked-out branch.`,
      confirmLabel: 'Merge',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Merge ${label}`, (repoPath) =>
          window.api.mergeRef(repoPath, { ref, expectedCurrentBranch })
        );
      }
    });
  }

  function handleMergeCommit(sha: string): void {
    handleMergeRef(sha, sha.slice(0, 8));
  }

  function handleMergeBranch(name: string): void {
    handleMergeRef(name, name);
  }

  function handleCherryPickCommit(sha: string): void {
    handleCherryPickCommits([sha]);
  }

  function handleCherryPickCommits(shas: string[]): void {
    if (shas.length === 0) {
      return;
    }

    const isBulk = shas.length > 1;
    const subjects = commitSubjectsForShas(graphRows, shas);
    const label = isBulk ? `${shas.length} commits` : subjects[0] ?? 'commit';

    openCommandDialog({
      title: isBulk ? 'Cherry-pick selected commits' : 'Cherry-pick commit',
      icon: Cherry,
      description: isBulk
        ? `Apply ${shas.length} selected commits onto the current branch, oldest to newest.`
        : `Apply \u201c${label}\u201d onto the current branch.`,
      detailItems: isBulk ? subjects : undefined,
      confirmLabel: 'Cherry-pick',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Cherry-pick ${label}`, (repoPath) => window.api.cherryPick(repoPath, shas));
      }
    });
  }

  function handleRevertCommit(sha: string): void {
    openCommandDialog({
      title: 'Revert commit',
      icon: RotateCcw,
      description: `Create a new commit that reverts ${sha.slice(0, 8)}.`,
      confirmLabel: 'Revert',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Revert ${sha.slice(0, 8)}`, (repoPath) => window.api.revertCommit(repoPath, sha));
      }
    });
  }

  function handleResetToCommit(sha: string): void {
    const branch = repositoryQuery.data?.status.branch;
    const targetLabel = branch?.isDetached ? 'HEAD' : branch?.head || 'current branch';

    openCommandDialog({
      title: `Reset ${targetLabel} to this commit`,
      description: `Move ${targetLabel} to ${sha.slice(0, 8)}.`,
      detail: 'Hard reset overwrites tracked working tree changes. Use it only when you intend to discard local file contents.',
      confirmLabel: 'Reset',
      tone: 'danger',
      fields: [
        {
          id: 'mode',
          kind: 'select',
          label: 'Reset mode',
          value: 'mixed',
          options: [
            { value: 'soft', label: 'Soft: keep all changes', description: 'Move HEAD only; keep index and working tree.' },
            { value: 'mixed', label: 'Mixed: keep the working copy, reset the index', description: 'Move HEAD and reset index; keep working tree.' },
            { value: 'hard', label: 'Hard: discard all changes', description: 'Move HEAD, index, and tracked working tree files.' }
          ]
        }
      ],
      onSubmit(values) {
        const resetMode = normalizeResetMode(values.text.mode);

        if (!resetMode) {
          return;
        }

        void runRepositoryOperation(`Reset ${resetMode} to ${sha.slice(0, 8)}`, (repoPath) =>
          window.api.resetToCommit(repoPath, {
            target: sha,
            mode: resetMode
          })
        );
      }
    });
  }

  function handleRebaseOntoRef(ref: string, label: string): void {
    const branch = repositoryQuery.data?.status.branch;
    const expectedCurrentBranch = branch && !branch.isDetached ? branch.head : undefined;

    openCommandDialog({
      title: 'Rebase current branch',
      icon: Workflow,
      description: `Replay the current branch onto ${label}.`,
      confirmLabel: 'Rebase',
      fields: [],
      onSubmit() {
        void runRepositoryOperation(`Rebase onto ${label}`, (repoPath) =>
          window.api.rebaseOnto(repoPath, { target: ref, expectedCurrentBranch })
        );
      }
    });
  }

  function handleRebaseOntoCommit(sha: string): void {
    handleRebaseOntoRef(sha, sha.slice(0, 8));
  }

  function handleRebaseOntoBranch(name: string): void {
    handleRebaseOntoRef(name, name);
  }

  function handleInteractiveRebase(base: string, initialSquashShas?: string[]): void {
    if (!activeTab) {
      return;
    }

    setInteractiveRebaseDialog({
      base,
      initialSquashShas,
      isLoading: true,
      isRunning: false
    });

    window.api
      .getInteractiveRebasePlan(activeTab.path, base)
      .then((plan) => {
        setInteractiveRebaseDialog((state) =>
          state?.base === base
            ? {
                base,
                initialSquashShas,
                plan,
                isLoading: false,
                isRunning: false
              }
            : state
        );
      })
      .catch((error: unknown) => {
        setInteractiveRebaseDialog((state) =>
          state?.base === base
            ? {
                base,
                initialSquashShas,
                isLoading: false,
                isRunning: false,
                errorMessage: error instanceof Error ? error.message : 'Unable to prepare interactive rebase.'
              }
            : state
        );
      });
  }

  function handleInteractiveRebaseFromCommit(sha: string): void {
    handleInteractiveRebase(sha);
  }

  function handleInteractiveRebaseOntoBranch(name: string): void {
    handleInteractiveRebase(name);
  }

  function handleSquashCommits(baseSha: string, squashShas: string[]): void {
    handleInteractiveRebase(baseSha, squashShas);
  }

  async function handleRunInteractiveRebase(input: GitInteractiveRebaseInput): Promise<void> {
    setInteractiveRebaseDialog((state) => (state ? { ...state, isRunning: true, errorMessage: undefined } : state));
    const completed = await runRepositoryOperation(`Interactive rebase onto ${input.base.slice(0, 8)}`, (repoPath) =>
      window.api.runInteractiveRebase(repoPath, input)
    );

    if (completed) {
      setInteractiveRebaseDialog(undefined);
      return;
    }

    setInteractiveRebaseDialog((state) => (state ? { ...state, isRunning: false } : state));
  }

  function handleResolveConflict(action: GitConflictActionInput['action']): void {
    void runRepositoryOperation(`${action} conflict`, (repoPath) => window.api.resolveConflict(repoPath, { action }));
  }

  function handleUndo(): void {
    const undoEntry = repositoryQuery.data?.latestUndo;

    if (!undoEntry || undoEntry.staleReason) {
      return;
    }

    if (undoEntry.requiresConfirmation) {
      openCommandDialog({
        title: undoEntry.label,
        description: undoEntry.warning ?? 'Restore the recorded local state for this operation.',
        detail: formatUndoScope(undoEntry.affectedRefs, undoEntry.affectedPaths),
        confirmLabel: 'Undo',
        tone: 'danger',
        fields: [],
        onSubmit() {
          void runRepositoryOperation(undoEntry.label, (repoPath) => window.api.undoOperation(repoPath, undoEntry.id));
        }
      });
      return;
    }

    void runRepositoryOperation(undoEntry.label, (repoPath) => window.api.undoOperation(repoPath, undoEntry.id));
  }

  const paletteActions: PaletteAction[] = isQuickJumpOpen
    ? [
    {
      id: 'fetch',
      label: 'Fetch all remotes',
      category: 'Git',
      detail: 'Prune and refresh remote references',
      keywords: ['refresh', 'remote', 'network'],
      icon: <RefreshCw size={14} />,
      disabled: !activeTab || isOperationBusy,
      disabledReason: !activeTab ? 'Open a repository first' : isOperationBusy ? 'A Git operation is running' : undefined,
      onSelect: handleFetch
    },
    {
      id: 'pull',
      label: 'Pull fast-forward',
      category: 'Git',
      detail: 'Update the current branch without a merge commit',
      keywords: ['download', 'remote', 'sync'],
      icon: <ArrowDown size={14} />,
      disabled: !activeTab || isOperationBusy,
      disabledReason: !activeTab ? 'Open a repository first' : isOperationBusy ? 'A Git operation is running' : undefined,
      onSelect: handlePull
    },
    {
      id: 'push',
      label: 'Push current branch',
      category: 'Git',
      detail: 'Publish local commits to the configured remote',
      keywords: ['upload', 'remote', 'sync'],
      icon: <ArrowUp size={14} />,
      disabled: !activeTab || isOperationBusy,
      disabledReason: !activeTab ? 'Open a repository first' : isOperationBusy ? 'A Git operation is running' : undefined,
      onSelect: handlePush
    },
    {
      id: 'create-branch',
      label: 'Create branch',
      category: 'Git',
      keywords: ['checkout', 'new branch'],
      icon: <GitBranch size={14} />,
      disabled: !activeTab || isOperationBusy || Boolean(branchCreationUnavailableReason),
      disabledReason: !activeTab ? 'Open a repository first' : branchCreationUnavailableReason ? branchCreationUnavailableReason : isOperationBusy ? 'A Git operation is running' : undefined,
      onSelect: () => handleCreateBranch()
    },
    {
      id: 'stash',
      label: 'Stash working changes',
      category: 'Git',
      keywords: ['save', 'working directory'],
      icon: <Archive size={14} />,
      disabled: !activeTab || isOperationBusy || !(repositoryQuery.data?.status.isDirty ?? false),
      disabledReason: !activeTab
        ? 'Open a repository first'
        : isOperationBusy
          ? 'A Git operation is running'
          : repositoryQuery.data?.status.isDirty
            ? undefined
            : 'The working directory is clean',
      onSelect: handleStashPush
    },
    {
      id: 'rebase-selected',
      label: 'Rebase current branch onto selected commit',
      category: 'Git',
      detail: selectedRow ? selectedRow.subject : 'Select a commit in the graph',
      keywords: ['rebase', 'branch', 'history'],
      icon: <Workflow size={14} />,
      disabled: !selectedRow || selectedRow.node.kind === 'wip' || selectedRow.node.kind === 'stash' || isOperationBusy,
      disabledReason: !selectedRow ? 'Select a commit first' : isOperationBusy ? 'A Git operation is running' : undefined,
      onSelect: () => selectedRow && handleRebaseOntoCommit(selectedRow.sha)
    },
    {
      id: 'interactive-rebase-selected',
      label: 'Interactive rebase from selected commit',
      category: 'Git',
      detail: 'Reorder, reword, squash, fixup, or drop commits',
      keywords: ['rebase', 'squash', 'fixup', 'reword', 'drop', 'history'],
      icon: <Workflow size={14} />,
      disabled: !selectedRow || selectedRow.node.kind === 'wip' || selectedRow.node.kind === 'stash' || isOperationBusy,
      disabledReason: !selectedRow ? 'Select a base commit first' : isOperationBusy ? 'A Git operation is running' : undefined,
      onSelect: () => selectedRow && handleInteractiveRebaseFromCommit(selectedRow.sha)
    },
    {
      id: 'tag-selected',
      label: 'Tag selected commit',
      category: 'Git',
      detail: selectedRow ? selectedRow.sha.slice(0, 8) : 'Select a commit in the graph',
      keywords: ['tag', 'release', 'annotated'],
      icon: <Tag size={14} />,
      disabled: !selectedRow || selectedRow.node.kind === 'wip' || selectedRow.node.kind === 'stash' || isOperationBusy,
      disabledReason: !selectedRow ? 'Select a commit first' : isOperationBusy ? 'A Git operation is running' : undefined,
      onSelect: () => selectedRow && handleOpenCreateTagDialog(selectedRow.sha)
    },
    {
      id: 'create-release',
      label: suggestedTagName ? `Create release ${suggestedTagName}` : 'Create release',
      category: 'Git',
      detail: 'Tag the latest origin/main and push the tag to origin',
      keywords: ['release', 'tag', 'version', 'publish', 'origin', 'main'],
      icon: <Rocket size={14} />,
      disabled: !activeTab || isOperationBusy || Boolean(releaseUnavailableReason),
      disabledReason: !activeTab ? 'Open a repository first' : releaseUnavailableReason ?? (isOperationBusy ? 'A Git operation is running' : undefined),
      onSelect: handleCreateRelease
    },
    {
      id: 'file-history',
      label: 'Inspect file history',
      category: 'Inspect',
      detail: activeTab?.selectedFile ?? 'Enter a repository-relative path',
      keywords: ['log', 'commits', 'path'],
      icon: <FileClock size={14} />,
      disabled: !activeTab,
      disabledReason: activeTab ? undefined : 'Open a repository first',
      onSelect: () => activeTab && setRepositoryInspector({ repoPath: activeTab.path, mode: 'history', path: activeTab.selectedFile })
    },
    {
      id: 'blame',
      label: 'Blame file',
      category: 'Inspect',
      detail: activeTab?.selectedFile ?? 'Enter a repository-relative path',
      keywords: ['authors', 'lines', 'attribution'],
      icon: <SearchCode size={14} />,
      disabled: !activeTab,
      disabledReason: activeTab ? undefined : 'Open a repository first',
      onSelect: () => activeTab && setRepositoryInspector({ repoPath: activeTab.path, mode: 'blame', path: activeTab.selectedFile })
    },
    {
      id: 'compare',
      label: 'Compare references',
      category: 'Inspect',
      detail: 'Ahead, behind, stats, and changed files',
      keywords: ['branches', 'tags', 'diff'],
      icon: <GitCompareArrows size={14} />,
      disabled: !activeTab,
      disabledReason: activeTab ? undefined : 'Open a repository first',
      onSelect: () => activeTab && setRepositoryInspector({ repoPath: activeTab.path, mode: 'compare' })
    },
    {
      id: 'repository-maintenance',
      label: 'Repository maintenance',
      category: 'Git',
      detail: 'Clean up merged and stale local or remote branches',
      keywords: ['cleanup', 'clean up', 'prune', 'merged', 'stale', 'branches', 'delete branches', 'squash', 'rebase'],
      icon: <GitBranchMinus size={14} />,
      disabled: !activeTab,
      disabledReason: activeTab ? undefined : 'Open a repository first',
      onSelect: handleOpenRepositoryMaintenance
    },
    {
      id: 'toggle-sidebar',
      label: isSidebarCollapsed ? 'Expand repository sidebar' : 'Collapse repository sidebar',
      category: 'View',
      icon: <PanelLeftClose size={14} />,
      onSelect: handleToggleSidebar
    },
    {
      id: 'toggle-details',
      label: isDetailPanelCollapsed ? 'Expand commit details' : 'Collapse commit details',
      category: 'View',
      icon: <PanelRightClose size={14} />,
      onSelect: handleToggleDetailPanel
    },
    {
      id: 'settings',
      label: 'Open settings',
      category: 'Workspace',
      keywords: ['preferences', 'graph columns', 'avatars'],
      icon: <Settings size={14} />,
      onSelect: handleOpenSettings
    },
    {
      id: 'toggle-diff-style',
      label: `Use ${activeDiffStyle === 'unified' ? 'split' : 'unified'} diffs`,
      category: 'View',
      keywords: ['diff layout', 'unified', 'split'],
      icon: <Rows3 size={14} />,
      disabled: !activeTab,
      disabledReason: activeTab ? undefined : 'Open a repository first',
      onSelect: () => handleSetDiffStyle(activeDiffStyle === 'unified' ? 'split' : 'unified')
    },
    {
      id: 'keyboard-shortcuts',
      label: 'Keyboard shortcuts',
      category: 'Help',
      keywords: ['keys', 'commands', 'help'],
      icon: <Keyboard size={14} />,
      onSelect: () =>
        openCommandDialog({
          title: 'Keyboard shortcuts',
          icon: Keyboard,
          acknowledgeOnly: true,
          description: 'Navigate and run common actions without leaving the graph.',
          detail: [
            '⌘P  Command palette',
            '⌘T  New tab',
            '⌘W  Close tab',
            '⇧⌘T  Reopen closed tab',
            '⌘1–⌘9  Switch to tab (⌘9 selects the last tab)',
            '⌃Tab / ⌃⇧Tab  Next / previous tab',
            '⌘O  Open repository',
            '⌘,  Settings',
            '⌘F  Find commits by SHA or message',
            '⌘⇧F  Fetch all remotes',
            '⌘⇧U  Push current branch',
            '⌘\\  Toggle diff layout',
            '⌘⌥F  Focus sidebar filter',
            '↑ / ↓  Select graph rows or files',
            'J / K  Next / previous review block',
            '] / [  Next / previous file in a review block',
            'Page Down / Page Up  Read through long review files',
            'Shift F10  Open the selected context menu',
            'Esc  Close the current dialog or file view'
          ].join('\n'),
          confirmLabel: 'Done',
          fields: [],
          onSubmit() {}
        })
    },
    {
      id: 'clear-operation-log',
      label: 'Clear operation log',
      category: 'Workspace',
      keywords: ['logs', 'history', 'notifications'],
      icon: <Trash2 size={14} />,
      disabled: operationLogEntries.length === 0 || isOperationBusy,
      disabledReason: isOperationBusy ? 'Wait for the running operation' : 'The operation log is empty',
      onSelect: () => {
        operationRetryActionsRef.current.clear();
        setOperationLogEntries([]);
      }
    },
    ...externalApplications.map((application): PaletteAction => ({
      id: `open-in-${application.id}`,
      label: `Open repository in ${application.name}`,
      category: 'Workspace',
      detail: activeTab?.path,
      keywords: ['open', 'editor', 'terminal', 'finder', 'reveal', application.name],
      icon: <ApplicationIcon application={application} size={14} />,
      disabled: !activeTab || isOperationBusy,
      disabledReason: !activeTab ? 'Open a repository first' : isOperationBusy ? 'A Git operation is running' : undefined,
      onSelect: () => handleOpenRepositoryInApplication(application)
    }))
  ] : [];

  return (
    <main
      className="relative flex h-screen min-h-0 flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-1)]"
      aria-busy={Boolean(profileTransition)}
    >
      <RepositoryDropOverlay
        disabled={isModalOpen || Boolean(profileTransition)}
        onOpenPaths={(paths) => void handleOpenDroppedRepositories(paths)}
      />
      <DashboardActionsMonitor
        dashboards={dashboardsQuery.data?.dashboards ?? []}
        isDashboardVisible={gitHubWorkspaceView?.kind === 'dashboard'}
        profileId={connectedGitHubProfileId}
        onRunningCountChange={setDashboardRunningCount}
      />
      <TabStrip
        tabs={workspace.tabs}
        activeTabId={
          isStartTabActive || gitHubWorkspaceView
            ? undefined
            : workspace.activeTabId
        }
        isStartTabOpen={isStartTabOpen}
        isStartTabActive={isStartTabActive && !gitHubWorkspaceView}
        isDashboardsTabActive={
          gitHubWorkspaceView?.kind === 'dashboard' ||
          gitHubWorkspaceView?.kind === 'workflow-run'
        }
        dashboardUnreadCount={dashboardActionAlertsQuery.data?.unreadCount ?? 0}
        dashboardRunningCount={dashboardRunningCount}
        profileState={workspaceProfileState}
        activeRepoDirty={(repositoryQuery.data?.status.dirtyCount ?? 0) > 0}
        onActivateTab={(tabId) => void handleActivateRepositoryTab(tabId)}
        onReorderTab={(tabId, targetIndex) => void reorderTab(tabId, targetIndex)}
        onCloseTab={(tabId) => void handleCloseTab(tabId)}
        onCloseOtherTabs={(tabId) => void handleCloseTabsFrom(tabId, 'others')}
        onCloseTabsToRight={(tabId) => void handleCloseTabsFrom(tabId, 'right')}
        repositoryApplication={repositoryApplication}
        onOpenTabInApplication={(tabId, application) =>
          handleOpenRepositoryInApplication(application, workspace.tabs.find((tab) => tab.id === tabId)?.path)
        }
        onOpenStartTab={handleOpenStartTab}
        onActivateStartTab={handleActivateStartTab}
        onCloseStartTab={handleCloseStartTab}
        onActivateDashboardsTab={handleActivateDashboardsTab}
        isPullRequestsTabActive={
          gitHubWorkspaceView?.kind === 'inbox' || gitHubWorkspaceView?.kind === 'review'
        }
        pullRequestCount={pullRequestInboxQuery.data?.pullRequests.length}
        isPullRequestLoading={pullRequestInboxQuery.isLoading}
        onActivatePullRequestsTab={handleOpenPullRequestInbox}
        onOpenSettings={handleOpenSettings}
        onActivateProfile={handleActivateProfile}
        onOpenProfileSettings={handleOpenProfileSettings}
      />

      {!gitHubWorkspaceView && !isStartTabActive && !repositoryUnavailable ? (
        <Toolbar
          activeTab={activeTab}
          repositoryOverview={repositoryQuery.data}
          isBusy={isOperationBusy}
          latestUndo={repositoryQuery.data?.latestUndo}
          defaultSyncOperation={settings.defaultSyncOperation}
          onSync={handlePrimarySync}
          onChangeDefaultSyncOperation={handleChangeDefaultSyncOperation}
          onPush={handlePush}
          onCreateBranch={() => handleCreateBranch()}
          onStashPush={handleStashPush}
          onStashPop={() => handleStashPop()}
          onUndo={handleUndo}
          onOpenQuickJump={() => setIsQuickJumpOpen(true)}
          hasSelectedCommit={Boolean(selectedRow && selectedRow.node.kind !== 'wip' && selectedRow.node.kind !== 'stash')}
          onMergeSelected={() => selectedRow && handleMergeCommit(selectedRow.sha)}
          onRebaseSelected={() => selectedRow && handleRebaseOntoCommit(selectedRow.sha)}
          onInteractiveRebaseSelected={() => selectedRow && handleInteractiveRebaseFromCommit(selectedRow.sha)}
          onTagSelected={() => selectedRow && handleOpenCreateTagDialog(selectedRow.sha)}
          releaseTagName={suggestedTagName}
          onCreateRelease={handleCreateRelease}
          onOpenRepositoryMaintenance={handleOpenRepositoryMaintenance}
          applications={externalApplications}
          selectedApplication={repositoryApplication}
          onOpenInApplication={handleOpenRepositoryInApplication}
        />
      ) : null}

      {pullRequestDeepLinkError ? (
        <div
          className="flex shrink-0 items-center justify-between border-b border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-1.5 text-xs text-[var(--danger-text)]"
          role="alert"
        >
          <span>{pullRequestDeepLinkError}</span>
          <button
            className="icon-btn h-6 w-6"
            type="button"
            onClick={() => setPullRequestDeepLinkError(undefined)}
            aria-label="Dismiss pull request link error"
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      {!gitHubWorkspaceView && !repositoryUnavailable && (errorMessage || (repositoryError && !repairPrompt)) ? (
        <OperationErrorNotice message={errorMessage ?? repositoryError ?? ''}>
          {errorMessage ? (
            <button className="icon-btn h-6 w-6 shrink-0" type="button" onClick={clearError} aria-label="Dismiss error">
              <X size={13} />
            </button>
          ) : (
            <button
              className="btn-subtle h-6 shrink-0 px-2 text-[11px]"
              type="button"
              disabled={repositoryQuery.isFetching || graphQuery.isFetching}
              onClick={() => {
                void repositoryQuery.refetch();
                void graphQuery.refetch();
              }}
            >
              Retry
            </button>
          )}
        </OperationErrorNotice>
      ) : null}

      {!gitHubWorkspaceView &&
      !isStartTabActive &&
      !repositoryUnavailable &&
      pushRejectionPrompt?.repoPath === activeTab?.path ? (
        <PushRejectedBanner
          prompt={pushRejectionPrompt}
          isBusy={isOperationBusy}
          onPull={handlePullRejectedBranch}
          onForcePush={handleOfferForcePush}
          onDismiss={() => setPushRejectionPrompt(undefined)}
        />
      ) : null}

      {!gitHubWorkspaceView && !isStartTabActive && !repositoryUnavailable ? (
        <ConflictBanner
          conflictState={repositoryQuery.data?.conflictState}
          isBusy={isOperationBusy}
          onResolve={handleResolveConflict}
          onSelectFile={handleOpenConflictFile}
        />
      ) : null}

      <section className="flex min-h-0 flex-1">
        {gitHubWorkspaceView?.kind === 'dashboard' ? (
          <Suspense fallback={null}>
            <DashboardView
              profile={activeGitHubProfile}
              requestedDashboardId={gitHubWorkspaceView.dashboardId}
              actionAlerts={dashboardActionAlertsQuery.data?.alerts ?? []}
              onMarkActionAlertsRead={handleMarkDashboardActionAlertsRead}
              onSelectDashboard={handleSelectDashboard}
              onOpenWorkflowRun={handleOpenWorkflowRun}
              onOpenProfileSettings={handleOpenProfileSettings}
              onClose={handleClosePullRequestWorkspace}
              resolveRepositoryPath={resolveDashboardRepositoryPath}
              chooseRepositoryPathForCodex={chooseDashboardRepositoryPathForCodex}
            />
          </Suspense>
        ) : gitHubWorkspaceView?.kind === 'workflow-run' ? (
          <Suspense fallback={null}>
            <WorkflowRunView
              profileId={gitHubWorkspaceView.profileId}
              owner={gitHubWorkspaceView.owner}
              repository={gitHubWorkspaceView.repository}
              run={gitHubWorkspaceView.run}
              onBack={() => openDashboardSurface(gitHubWorkspaceView.dashboardId)}
            />
          </Suspense>
        ) : gitHubWorkspaceView ? (
          <Suspense fallback={null}>
            {gitHubWorkspaceView.kind === 'review' ? (
              <PullRequestWorkspace
                key={gitHubWorkspaceView.pullRequest.profileId}
                inbox={pullRequestInboxQuery}
                pullRequest={gitHubWorkspaceView.pullRequest}
                openTour={gitHubWorkspaceView.openGuide}
                openBugFinder={gitHubWorkspaceView.openBugFinder}
                onSelectPullRequest={viewPullRequestNow}
                codexRepoPath={pullRequestCodexRepoPath}
                diffStyle={activeDiffStyle}
                diffSyntaxTheme={settings.diffSyntaxTheme}
                onSetDiffStyle={handleSetDiffStyle}
                onBackToInbox={openPullRequestInboxNow}
                onOpenCommit={
                  pullRequestCodexRepoPath
                    ? (sha) => void handleOpenPullRequestCommit(sha)
                    : undefined
                }
                onClose={closePullRequestWorkspaceNow}
                onMerged={handleOpenPullRequestInbox}
              />
            ) : (
              <PullRequestInboxView
                key={activeGitHubProfile?.id ?? ''}
                profile={activeGitHubProfile}
                inbox={pullRequestInboxQuery.data}
                suggestions={pullRequestSuggestionsQuery.data}
                isLoading={pullRequestInboxQuery.isLoading}
                isRefreshing={pullRequestInboxQuery.isFetching && !pullRequestInboxQuery.isLoading}
                errorMessage={
                  pullRequestInboxQuery.error instanceof Error
                    ? pullRequestInboxQuery.error.message
                    : undefined
                }
                onRefresh={() => {
                  void pullRequestInboxQuery.refetch();
                  void pullRequestSuggestionsQuery.refetch();
                }}
                onClose={handleClosePullRequestWorkspace}
                onOpenProfileSettings={handleOpenProfileSettings}
                onSelectPullRequest={(pullRequest, openGuide, openBugFinder) =>
                  setGitHubWorkspaceView({ kind: 'review', pullRequest, openGuide, openBugFinder })
                }
              />
            )}
          </Suspense>
        ) : isStartTabActive ? (
          <StartPage
            isLoading={isLoading}
            recentRepos={workspace.recentRepos}
            onOpenRepository={handleOpenRepositoryFromStart}
            onOpenRecentRepository={handleOpenRecentRepositoryFromStart}
            onChooseParentDirectory={chooseRepositoryParentDirectory}
            onInitializeRepository={handleInitializeRepositoryFromStart}
            onCloneRepository={handleCloneRepositoryFromStart}
          />
        ) : activeTab ? (
          isRecoveringRepository ? (
            <RepositoryRecoveryView repoPath={activeTab.path} />
          ) : repositoryUnavailable ? (
            <UnavailableRepositoryView
              repoPath={activeTab.path}
              isOpening={isLoading}
              onRetry={() => {
                void Promise.all([repositoryQuery.refetch(), graphQuery.refetch()]);
              }}
              onOpenAnother={() => void handleOpenRepositoryFromUnavailable()}
              onClose={() => handleCloseTab(activeTab.id)}
            />
          ) : interactiveRebaseDialog ? (
            <Suspense fallback={null}>
              <InteractiveRebaseDialog
                plan={interactiveRebaseDialog.plan}
                initialSquashShas={interactiveRebaseDialog.initialSquashShas}
                isLoading={interactiveRebaseDialog.isLoading}
                isRunning={interactiveRebaseDialog.isRunning}
                errorMessage={interactiveRebaseDialog.errorMessage}
                onClose={() => setInteractiveRebaseDialog(undefined)}
                onRun={handleRunInteractiveRebase}
              />
            </Suspense>
          ) : (
            <>
              <Sidebar
                repositoryOverview={repositoryQuery.data}
                isLoading={repositoryQuery.isLoading}
                isRefreshing={repositoryQuery.isFetching && !repositoryQuery.isLoading}
                errorMessage={repositoryError}
                isCollapsed={isSidebarCollapsed}
                isFlyout={isSidebarFlyout}
                width={effectiveSidebarWidth}
                filterFocusSignal={sidebarFilterFocusSignal}
                onToggleCollapsed={handleToggleSidebar}
                onCloseFlyout={() => setCompactSidebarOpen(false)}
                pullRequestCount={pullRequestInboxQuery.data?.pullRequests.length}
                isPullRequestLoading={pullRequestInboxQuery.isLoading}
                isPullRequestInboxActive={false}
                onTogglePullRequestInbox={handleTogglePullRequestInbox}
                onResize={handleSidebarResize}
                onResizeCommit={handleSidebarResizeCommit}
                onResizeReset={handleSidebarResizeReset}
                branchVisibility={branchVisibility}
                onToggleBranchVisibility={(mode, target) => {
                  if (!branchVisibilityRepositoryKey) {
                    return;
                  }

                  setBranchVisibilityByRepository((current) => {
                    const next = {
                      ...current,
                      [branchVisibilityRepositoryKey]: toggleBranchVisibility(
                        current[branchVisibilityRepositoryKey] ?? EMPTY_BRANCH_VISIBILITY,
                        mode,
                        target
                      )
                    };
                    return next;
                  });
                }}
                onClearBranchVisibility={() => {
                  if (!branchVisibilityRepositoryKey) {
                    return;
                  }

                  setBranchVisibilityByRepository((current) => {
                    const next = { ...current };
                    delete next[branchVisibilityRepositoryKey];
                    return next;
                  });
                }}
                isOperationBusy={isOperationBusy}
                onAddRemote={handleAddRemote}
                onFetchRemote={handleFetchRemote}
                onEditRemote={handleEditRemote}
                onRemoveRemote={handleRemoveRemote}
                onCheckoutBranch={handleCheckoutBranch}
                onCheckoutRemoteBranch={handleActivateRemoteBranch}
                onCopyBranchName={handleCopyBranchName}
                onPullBranch={handlePullBranch}
                onResetBranchToUpstream={handleResetLocalBranchToRemote}
                onPushBranch={handlePushBranch}
                onPushBranchWithTag={handlePushBranchWithTag}
                onSetBranchUpstream={handleSetBranchUpstream}
                onRenameBranch={handleRenameBranch}
                onReviewBranch={handleOpenBranchReview}
                onViewPullRequest={handleViewPullRequest}
                localPullRequestsByBranch={pullRequestsByBranch.local}
                remotePullRequestsByBranch={pullRequestsByBranch.remote}
                onMergeBranch={handleMergeBranch}
                onRebaseOntoBranch={handleRebaseOntoBranch}
                onCreateTagAtCommit={handleOpenCreateAndPushTagDialog}
                suggestedTagName={suggestedTagName}
                onCreateSuggestedTagAtCommit={handleCreateAndPushTagAtCommit}
                onDeleteBranch={handleDeleteBranch}
                onDeleteRemoteBranch={handleDeleteRemoteBranch}
                tagPushRemote={tagPushRemote}
                onPushTag={handlePushTag}
                onDeleteTag={handleDeleteTag}
                onStashApply={handleStashApply}
                onStashPop={handleStashPop}
                onStashDrop={handleStashDrop}
                machines={machineListQuery.data ?? EMPTY_MACHINES}
                machineSnapshots={machinesQuery.data?.machines ?? EMPTY_MACHINE_SNAPSHOTS}
                onSetMachineEnabled={(machine, enabled) => void handleSetMachineEnabled(machine, enabled)}
                onRevealCommit={(sha) => void handleRevealMachineCommit(sha)}
              />
              {activeReviewTarget ? (
                <Suspense
                  fallback={
                    <section className="grid min-w-0 flex-1 place-items-center bg-[var(--bg-app)] text-xs text-[var(--text-3)]">
                      Loading context review…
                    </section>
                  }
                >
                  <ReviewView
                    key={`${activeTab.path}:${activeReviewTarget.kind}:${activeReviewTarget.kind === 'wip' ? activeReviewTarget.scope : activeReviewTarget.sha}`}
                    repoPath={activeTab.path}
                    target={activeReviewTarget}
                    initialViewState={reviewViewStateByTabRef.current[activeTab.id]}
                    onViewStateChange={(state) => {
                      reviewViewStateByTabRef.current[activeTab.id] = state;
                    }}
                    diffStyle={activeDiffStyle}
                    diffSyntaxTheme={settings.diffSyntaxTheme}
                    onSetDiffStyle={handleSetDiffStyle}
                    onClose={() => handleSetReviewOpen(false)}
                  />
                </Suspense>
              ) : selectedMachineWip && activeMachineFile ? (
                <MachineFileDiffView
                  key={`${activeMachineFile.machineId}:${activeMachineFile.path}`}
                  repoPath={activeTab.path}
                  machineId={activeMachineFile.machineId}
                  machineName={selectedMachineWip.name}
                  file={activeMachineFile}
                  diffStyle={activeDiffStyle}
                  diffSyntaxTheme={settings.diffSyntaxTheme}
                  onClose={() => setMachineFile(undefined)}
                />
              ) : activeTab.selectedFile && !selectedMachineWip && isSelectedFileConflicted ? (
                <Suspense
                  fallback={
                    <section className="grid min-w-0 flex-1 place-items-center bg-[var(--bg-app)] text-xs text-[var(--text-3)]">
                      Loading conflict resolver…
                    </section>
                  }
                >
                  <ConflictResolver
                    key={`conflict:${activeTab.selectedFile}`}
                    repoPath={activeTab.path}
                    path={activeTab.selectedFile}
                    unresolvedPaths={conflictedPaths}
                    operation={repositoryQuery.data?.conflictState.operation}
                    isOperationBusy={isOperationBusy}
                    onSelectFile={handleOpenConflictFile}
                    onClose={() => handleSelectFile(undefined)}
                  />
                </Suspense>
              ) : activeTab.selectedFile && !selectedMachineWip ? (
                <Suspense
                  fallback={
                    <section className="grid min-w-0 flex-1 place-items-center bg-[var(--bg-app)] text-xs text-[var(--text-3)]">
                      Loading diff viewer…
                    </section>
                  }
                >
                  <FileFocusView
                    repoPath={activeTab.path}
                    row={selectedRow}
                    selectedShas={selectedCommitShas}
                    selectedFile={activeTab.selectedFile}
                    diffStyle={activeDiffStyle}
                    diffSyntaxTheme={settings.diffSyntaxTheme}
                    wipScopeByPath={activeWipScopeByPath}
                    focusSignal={fileFocusByTab[activeTab.id] ?? 0}
                    isOperationBusy={isOperationBusy}
                    onSetDiffStyle={handleSetDiffStyle}
                    onChangeWipScope={handleChangeWipScope}
                    onSelectFile={handleSelectFile}
                    onClose={() => handleSelectFile(undefined)}
                  />
                </Suspense>
              ) : (
                <GraphView
                  rows={graphRows}
                  tagRunSource={connectedGitHubProfileId && tagRepository
                    ? { profileId: connectedGitHubProfileId, ...tagRepository }
                    : undefined}
                  linkedWorktreeBranches={linkedWorktreeBranches}
                  selectedSha={selectedRow?.sha}
                  bulkSelectedShas={activeBulkSelectedShas}
                  isLoading={graphQuery.isLoading}
                  isFetching={graphQuery.isFetching}
                  errorMessage={graphError}
                  repairPrompt={repairPrompt}
                  onRetry={() => {
                    void repositoryQuery.refetch();
                    void graphQuery.refetch();
                  }}
                  hasMore={canLoadMoreCommitGraph(graphQuery.data)}
                  isLoadingMore={activeGraphPagination?.status === 'loading'}
                  loadMoreErrorMessage={
                    activeGraphPagination?.status === 'error' ? activeGraphPagination.message : undefined
                  }
                  onSelectRow={handleSelectRow}
                  onBulkSelectionChange={handleBulkSelectionChange}
                  onLoadMore={handleLoadMoreGraphRows}
                  onStageAllWip={handleStageAllWip}
                  onOpenWipCommitComposer={handleOpenWipCommitComposer}
                  onStashPush={handleStashPush}
                  onStashApply={handleStashApply}
                  onStashPop={handleStashPop}
                  onStashDrop={handleStashDrop}
                  onCheckoutBranch={handleCheckoutBranch}
                  localBranches={repositoryQuery.data?.refs.localBranches}
                  remoteBranches={repositoryQuery.data?.refs.remoteBranches}
                  canSetBranchUpstream={Boolean(repositoryQuery.data?.refs.remoteBranches.length)}
                  pullRequestsByBranch={pullRequestsByBranch.local}
                  pullRequestsBySha={pullRequestsBySha}
                  onCopyBranchName={handleCopyBranchName}
                  onPullBranch={handlePullBranch}
                  onResetBranchToUpstream={handleResetLocalBranchToRemote}
                  onPushBranch={handlePushBranch}
                  onPushBranchWithTag={handlePushBranchWithTag}
                  onSetBranchUpstream={handleSetBranchUpstream}
                  onRenameBranch={handleRenameBranch}
                  onViewPullRequest={handleViewPullRequest}
                  onActivateRemoteBranch={handleActivateRemoteBranch}
                  onDeleteRemoteBranch={handleDeleteRemoteBranch}
                  onMergeBranch={handleMergeBranch}
                  onRebaseOntoBranch={handleRebaseOntoBranch}
                  onInteractiveRebaseOntoBranch={handleInteractiveRebaseOntoBranch}
                  onReviewBranch={handleOpenBranchReview}
                  onDeleteBranch={handleDeleteBranch}
                  onCheckoutCommit={handleCheckoutCommit}
                  onCreateBranchAtCommit={branchCreationUnavailableReason ? undefined : handleCreateBranch}
                  onCreateTagAtCommit={handleCreateAndPushTagAtCommit}
                  suggestedTagName={suggestedTagName}
                  tagPushRemote={tagPushRemote}
                  onPushTag={handlePushTag}
                  onDeleteTag={handleDeleteTag}
                  onMergeCommit={handleMergeCommit}
                  onRebaseOntoCommit={handleRebaseOntoCommit}
                  onInteractiveRebaseFromCommit={handleInteractiveRebaseFromCommit}
                  onCherryPickCommit={handleCherryPickCommit}
                  onCherryPickCommits={handleCherryPickCommits}
                  onSquashCommits={handleSquashCommits}
                  onRevertCommit={handleRevertCommit}
                  onResetToCommit={handleResetToCommit}
                  isOperationBusy={isOperationBusy}
                  checkoutTransition={checkoutTransition}
                  largeRepoMode={settings.largeRepoMode}
                  columns={settings.graphColumns}
                  hasNoCommits={hasNoCommits}
                  remoteAvatars={settings.remoteAvatars}
                  scrollToTopSignal={graphScrollResetByTab[activeTab.id] ?? 0}
                  isSearchOpen={isCommitSearchOpen}
                  searchFocusSignal={commitSearchFocusSignal}
                  onCloseSearch={() => setIsCommitSearchOpen(false)}
                />
              )}
              {!activeReviewTarget && selectedMachineWip && !isDetailPanelCollapsed ? (
                <MachineWipPanel
                  snapshot={selectedMachineSnapshot}
                  width={effectiveDetailPanelWidth}
                  selectedFile={activeMachineFile}
                  onSelectFile={(file) => setMachineFile(file ? { ...file, machineId: selectedMachineWip.id, repoPath: activeTab.path } : undefined)}
                />
              ) : !activeReviewTarget ? (
                <CommitDetailPanel
                  repoPath={activeTab.path}
                  row={selectedRow}
                  isHistoryLoading={graphQuery.isLoading && !repairPrompt}
                  hasNoCommits={hasNoCommits}
                  selectedShas={selectedCommitShas}
                  parentSha={parentSha}
                  headSha={repositoryQuery.data?.status.branch.oid}
                  selectedFile={activeTab.selectedFile}
                  wipDirtyCount={repositoryQuery.data?.status.dirtyCount}
                  showWorkingDirectoryBanner={activeTab.gitDir !== activeTab.commonDir}
                  profileState={repositoryQuery.data?.profileState}
                  commitFocusSignal={commitComposerFocusByTab[activeTab.id] ?? 0}
                  isOperationBusy={isOperationBusy}
                  width={effectiveDetailPanelWidth}
                  isCollapsed={isDetailPanelCollapsed}
                  isResizable={!isCompactWorkspace}
                  remoteAvatars={settings.remoteAvatars}
                  isReviewOpen={isReviewOpen}
                  onToggleCollapsed={handleToggleDetailPanel}
                  onResize={handleDetailPanelResize}
                  onResizeCommit={handleDetailPanelResizeCommit}
                  onResizeReset={handleDetailPanelResizeReset}
                  onSelectCommit={handleSelectRow}
                  onSelectFile={handleSelectFile}
                  onSetReviewOpen={handleSetReviewOpen}
                  onOpenWipChanges={handleOpenWipChanges}
                  onDiscardAllWip={handleDiscardAllWip}
                  onDiscardWipFile={handleDiscardWipFile}
                  onIgnoreWipFile={handleIgnoreWipFile}
                  onInspectWipFile={handleInspectWipFile}
                  onCopyWipFilePath={handleCopyWipFilePath}
                  onOpenWipFile={handleOpenWipFile}
                  onRevealWipFile={handleRevealWipFile}
                  onStashWipFile={handleStashWipFile}
                  stashActions={{ onApply: handleStashApply, onPop: handleStashPop, onDrop: handleStashDrop }}
                />
              ) : null}
            </>
          )
        ) : (
          <StartPage
            isLoading={isLoading}
            recentRepos={workspace.recentRepos}
            onOpenRepository={handleOpenRepositoryFromStart}
            onOpenRecentRepository={handleOpenRecentRepositoryFromStart}
            onChooseParentDirectory={chooseRepositoryParentDirectory}
            onInitializeRepository={handleInitializeRepositoryFromStart}
            onCloneRepository={handleCloneRepositoryFromStart}
          />
        )}
      </section>

      {gitHubWorkspaceView?.kind !== 'inbox' && gitHubWorkspaceView?.kind !== 'review' ? <StatusBar
        // Dashboards are not about the open repository, so its path and status stay out of the bar there.
        activeTab={isStartTabActive || gitHubWorkspaceView ? undefined : activeTab}
        repositoryOverview={isStartTabActive || gitHubWorkspaceView ? undefined : repositoryQuery.data}
        isRepositoryLoading={!isStartTabActive && !gitHubWorkspaceView && repositoryQuery.isLoading}
        isRepositoryRefreshing={
          !isStartTabActive &&
          !gitHubWorkspaceView &&
          !checkoutTransition &&
          Boolean(repositoryQuery.data || graphQuery.data) &&
          (repositoryQuery.isFetching || graphQuery.isFetching)
        }
        activeOperation={
          isStartTabActive || gitHubWorkspaceView || checkoutTransition
            ? undefined
            : statusBarForegroundOperation
        }
        backgroundOperation={
          isStartTabActive || gitHubWorkspaceView || checkoutTransition
            ? undefined
            : statusBarBackgroundOperation
        }
      /> : null}
      {import.meta.env.DEV && !isReviewBenchmarkOpen ? (
        <button
          className="fixed bottom-10 right-3 z-40 flex h-8 items-center gap-1.5 rounded-md border border-[var(--select-border)] bg-[var(--bg-popover)] px-2.5 text-[10px] font-semibold text-[var(--accent-2)] shadow-lg shadow-black/50 hover:bg-[var(--bg-hover)]"
          type="button"
          onClick={() => setIsReviewBenchmarkOpen(true)}
          title="Inspect expected and current review grouping benchmark plans"
        >
          <Beaker size={13} />
          Review benchmarks
        </button>
      ) : null}
      {import.meta.env.DEV && isReviewBenchmarkOpen && ReviewBenchmarkExplorer ? (
        <Suspense
          fallback={
            <section className="fixed inset-x-0 bottom-0 top-9 z-50 grid place-items-center bg-[var(--bg-app)] text-xs text-[var(--text-3)]">
              Loading benchmark explorer…
            </section>
          }
        >
          <ReviewBenchmarkExplorer
            diffStyle={reviewBenchmarkDiffStyle}
            diffSyntaxTheme={settings.diffSyntaxTheme}
            onSetDiffStyle={setReviewBenchmarkDiffStyle}
            onClose={() => setIsReviewBenchmarkOpen(false)}
          />
        </Suspense>
      ) : null}
      <OperationLog
        entries={operationLogEntries}
        onDismiss={handleDismissOperation}
        onCancel={(entry) => void handleCancelOperation(entry)}
        onRetry={handleRetryOperation}
        onCopyDetails={handleCopyOperationDetails}
        onReviewChanges={(entry) => void handleReviewBlockedChanges(entry)}
        onStashAndRetryPull={handleStashAndRetryPull}
        onResetLocalBranch={handleResetBlockedBranch}
        isRecoveryUnavailable={isRepositoryRecoveryUnavailable}
      />
      {profileTransition ? <ProfileTransition transition={profileTransition} /> : null}
      {isQuickJumpOpen ? (
        <QuickJumpDialog
          tabs={workspace.tabs}
          activeTabId={workspace.activeTabId}
          repositoryOverview={repositoryQuery.data}
          graphRows={graphRows}
          paletteActions={paletteActions}
          isOperationBusy={isOperationBusy}
          onClose={() => setIsQuickJumpOpen(false)}
          onActivateTab={(tabId) => void handleActivateRepositoryTab(tabId)}
          onCheckoutBranch={handleCheckoutBranch}
          onCheckoutRemoteBranch={handleActivateRemoteBranch}
          onSelectCommit={handleSelectRow}
          onOpenWorktree={(worktreePath) => void activateLinkedWorktreeWip(worktreePath)}
        />
      ) : null}
      {repositoryInspector && repositoryInspector.repoPath === activeTab?.path ? (
        <Suspense fallback={null}>
          <RepositoryInspectorDialog
            repoPath={repositoryInspector.repoPath}
            initialMode={repositoryInspector.mode}
            initialPath={repositoryInspector.path}
            refs={repositoryQuery.data?.refs}
            onSelectCommit={(sha) => {
              handleSelectRow(sha);
              setRepositoryInspector(undefined);
            }}
            onClose={() => setRepositoryInspector(undefined)}
          />
        </Suspense>
      ) : null}
      {repositoryMaintenance ? (
        <Suspense fallback={null}>
          <RepositoryMaintenanceDialog
            repoPath={repositoryMaintenance.repoPath}
            repoName={repositoryMaintenance.repoName}
            refs={repositoryQuery.data?.repoPath === repositoryMaintenance.repoPath ? repositoryQuery.data.refs : undefined}
            isRepositoryBusy={Boolean(
              activeRepositoryOperations[repositoryMaintenance.repoPath] &&
                !activeRepositoryOperations[repositoryMaintenance.repoPath]?.background
            )}
            runOperation={(label, action) =>
              runRepositoryOperation(label, action, { repoPath: repositoryMaintenance.repoPath })
            }
            onClose={() => setRepositoryMaintenance(undefined)}
          />
        </Suspense>
      ) : null}
      {isSettingsOpen ? (
        <Suspense fallback={null}>
          <SettingsPanel
            settings={settings}
            isSaving={isSettingsSaving}
            errorMessage={settingsErrorMessage}
            codexSkillState={codexSkillState}
            isCodexSkillBusy={isCodexSkillBusy}
            codexSkillErrorMessage={codexSkillErrorMessage}
            onClose={() => setIsSettingsOpen(false)}
            onSave={handleSaveSettings}
            onInstallCodexSkill={handleInstallCodexSkill}
            onRemoveCodexSkill={handleRemoveCodexSkill}
            profileState={workspaceProfileState}
            onSaveProfile={handleSaveProfile}
            initialSection={settingsSection}
          />
        </Suspense>
      ) : null}
      {commandDialog ? <CommandDialog key={commandDialog.id} dialog={commandDialog} onClose={() => setCommandDialog(undefined)} /> : null}
      {visibleStashDialog ? (
        <StashDialog
          files={visibleStashDialog.files}
          defaultMessage={visibleStashDialog.defaultMessage}
          initialPaths={visibleStashDialog.initialPaths}
          isBusy={isOperationBusy}
          onClose={() => setStashDialog(undefined)}
          onSubmit={handleSubmitStash}
        />
      ) : null}
    </main>
  );
}

function ProfileTransition({ transition }: { transition: ProfileTransitionState }): ReactElement {
  return (
    <div
      className="profile-transition-overlay"
      data-phase={transition.phase}
      role="status"
      aria-live="polite"
      aria-label={`Switching workspace from ${transition.from.label} to ${transition.to.label}`}
    >
      <div className="profile-transition-card">
        <p className="profile-transition-kicker">Switching workspace</p>
        <div className="profile-transition-identities" aria-hidden="true">
          <ProfileTransitionAvatar identity={transition.from} />
          <ArrowRight size={16} className="profile-transition-arrow" />
          <ProfileTransitionAvatar identity={transition.to} isTarget />
        </div>
        <p className="profile-transition-labels">
          <span>{transition.from.label}</span>
          <span className="text-[var(--text-3)]">to</span>
          <span>{transition.to.label}</span>
        </p>
        <div className="profile-transition-progress" aria-hidden="true">
          <span />
        </div>
        <p className="profile-transition-detail">Restoring tabs and repository state…</p>
      </div>
    </div>
  );
}

function UnavailableRepositoryView({
  repoPath,
  isOpening,
  onRetry,
  onOpenAnother,
  onClose
}: {
  repoPath: string;
  isOpening: boolean;
  onRetry: () => void;
  onOpenAnother: () => void;
  onClose: () => void;
}): ReactElement {
  return (
    <section className="grid min-w-0 flex-1 place-items-center bg-[var(--bg-app)] px-8 py-12">
      <div className="w-full max-w-xl rounded-xl border border-[var(--border)] bg-[var(--bg-sidebar)] p-8 text-center shadow-2xl">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-text)]">
          <FolderX size={22} />
        </span>
        <h1 className="mt-5 text-base font-semibold text-[var(--text-1)]">
          Repository folder is unavailable
        </h1>
        <p className="mt-2 text-sm leading-6 text-[var(--text-2)]">
          This worktree may have been removed or its drive may be disconnected.
        </p>
        <p className="mono mt-4 break-all rounded-md border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2.5 text-left text-xs text-[var(--text-3)]">
          {repoPath}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <button
            className="btn-primary btn-regular"
            type="button"
            disabled={isOpening}
            onClick={onOpenAnother}
          >
            <FolderOpen size={14} />
            Open another repository
          </button>
          <button className="btn-subtle btn-regular" type="button" onClick={onRetry}>
            <RefreshCw size={14} />
            Retry
          </button>
          <button className="btn-subtle btn-regular" type="button" onClick={onClose}>
            <X size={14} />
            Close tab
          </button>
        </div>
      </div>
    </section>
  );
}

function RepositoryRecoveryView({ repoPath }: { repoPath: string }): ReactElement {
  return (
    <section className="grid min-w-0 flex-1 place-items-center bg-[var(--bg-app)] px-8 py-12">
      <div className="text-center" role="status">
        <RefreshCw className="mx-auto animate-spin text-[var(--accent)]" size={22} />
        <p className="mt-3 text-sm font-medium text-[var(--text-1)]">Opening the base repository…</p>
        <p className="mono mt-1 max-w-xl break-all text-xs text-[var(--text-3)]">{repoPath}</p>
      </div>
    </section>
  );
}

function ProfileTransitionAvatar({
  identity,
  isTarget = false
}: {
  identity: ProfileTransitionIdentity;
  isTarget?: boolean;
}): ReactElement {
  return (
    <span
      className="profile-transition-avatar"
      data-target={isTarget ? 'true' : undefined}
      style={{ background: identity.color }}
    >
      {profileInitials(identity.label)}
    </span>
  );
}

function profileTransitionIdentity(profile: GitProfile | undefined): ProfileTransitionIdentity {
  return profile
    ? { label: profile.name, color: profile.avatarColor }
    : { label: 'Git config', color: 'var(--accent-2)' };
}

function profileInitials(value: string): string {
  return (
    value
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'P'
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function createLogId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }

  return `${Date.now()}:${Math.random().toString(16).slice(2)}`;
}

function withoutRecordKey<TValue>(record: Record<string, TValue>, key: string): Record<string, TValue> {
  return Object.fromEntries(Object.entries(record).filter(([candidate]) => candidate !== key));
}

function moveRecordKey<TValue>(
  record: Record<string, TValue>,
  sourceKey: string,
  targetKey: string,
  fallback?: TValue
): Record<string, TValue> {
  const value = record[sourceKey] ?? fallback;
  const withoutSourceOrTarget = withoutRecordKey(withoutRecordKey(record, sourceKey), targetKey);

  return value === undefined
    ? withoutSourceOrTarget
    : { ...withoutSourceOrTarget, [targetKey]: value };
}

function dialogText(values: CommandDialogValues, id: string): string {
  return values.text[id]?.trim() ?? '';
}

function dialogChecked(values: CommandDialogValues, id: string): boolean {
  return values.checked[id] ?? false;
}

function normalizeBranchDeleteChoice(value: string): 'local' | 'remote' | 'both' {
  return value === 'remote' || value === 'both' ? value : 'local';
}

function formatUndoScope(refs: string[] | undefined, paths: string[] | undefined): string | undefined {
  const lines: string[] = [];

  if (refs?.length) {
    lines.push(`References: ${refs.join(', ')}`);
  }

  if (paths?.length) {
    lines.push(`Files: ${paths.join(', ')}`);
  }

  return lines.length > 0 ? lines.join('\n') : undefined;
}

function normalizeResetMode(value: string | null | undefined): GitResetInput['mode'] | undefined {
  const normalized = value?.trim().toLowerCase();

  if (normalized === 'soft' || normalized === 'mixed' || normalized === 'hard') {
    return normalized;
  }

  return undefined;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}
