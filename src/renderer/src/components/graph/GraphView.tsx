import type {
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactElement,
  UIEvent as ReactUIEvent
} from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Cherry,
  Check,
  Cloud,
  Copy,
  GitBranch,
  GitBranchPlus,
  GitCommit,
  GitMerge,
  GitPullRequest,
  GitPullRequestDraft,
  LaptopMinimal,
  Loader2,
  Monitor,
  Pencil,
  RefreshCw,
  RotateCcw,
  Tag,
  TreePine,
  Trash2,
  Unplug,
  Undo2,
  Workflow,
  X
} from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';

import { handleMenuKeyDown } from '@renderer/components/accessibility/menuKeyboard';
import { CopyRepairPromptButton } from '@renderer/components/operations/CopyRepairPromptButton';
import { CommitSearchBar } from '@renderer/components/graph/CommitSearchBar';
import { buildCommitSearchIndex, findCommitSearchMatches } from '@renderer/components/graph/commitSearch';
import {
  fitGraphColumnVisibility,
  fitGraphColumnWidths,
  graphGridTemplate,
  graphLanesWidth,
  graphMetadataWidth,
  GRAPH_COLUMN_LIMITS,
  LANE_GAP,
  LANE_X0,
  parseGraphColumnPreferences,
  resetGraphColumnPreference,
  resizeGraphColumnPreference,
  type GraphColumnPreferences,
  type GraphColumnVisibility,
  type ResizableGraphColumn
} from '@renderer/components/graph/graphColumnLayout';
import {
  roundedRailCurveInPath,
  roundedRailCurveOutPath
} from '@renderer/components/graph/graphGeometry';
import {
  canExpandGraphTag,
  graphBranchCheckoutLocation,
  graphOverrideColor,
  graphRowAriaLabel,
  pullRequestLabel,
  readableTextOn,
  type GraphBranchCheckoutLocation
} from '@renderer/components/graph/graphRowPresentation';
import { WipStatusCounts } from '@renderer/components/graph/WipStatusCounts';
import { TagRunStatus, TagRunTooltip } from '@renderer/components/graph/TagRunStatus';
import { workflowRunPresentation } from '@renderer/components/dashboard/workflowRunPresentation';
import { useGraphTagRuns, type TagRunSource } from '@renderer/queries/graphTagRuns';
import { isNearGraphBottom } from '@renderer/components/graph/graphLoadMore';
import { describeWipWorktree } from '@renderer/components/graph/worktreePresentation';
import { BranchContextMenuItems } from '@renderer/components/operations/BranchContextMenuItems';
import { CreateSuggestedTagMenuItem } from '@renderer/components/operations/CreateSuggestedTagMenuItem';
import { TagMenuItems } from '@renderer/components/operations/TagMenuItems';
import { ContextMenuSeparator, ContextMenuSurface } from '@renderer/components/ui/context-menu';
import {
  findCurrentBranchName,
  findRemoteBranchForMenu,
  findSelectedContextMenuRow,
  orderSelectedCommitsForCherryPick,
  preferredBranchName,
  registerRefClick,
  resolveBulkSquashSelection,
  selectCommitRange,
  toggleSelectedCommit,
  type RefClickState
} from '@renderer/components/graph/graphInteraction';
import { branchNameFromRemoteRef } from '@renderer/lib/gitRefs';
import type { CheckoutTransition } from '@renderer/workspace/checkoutTransition';
import { laneColor, laneRefColor, uniqueRelativeDateMarkerLabels } from '@shared/graph';
import type {
  CommitGraphRow,
  GitBranchRef,
  GitHubPullRequestSummary,
  GitHubTagRun,
  GitRemoteBranchRef,
  GitStashRefInput,
  GitTagDeleteInput,
  GraphMachine,
  GraphMachineWip,
  GraphRailSegment,
  GraphRefChip,
  GraphWorktree
} from '@shared/types';

const ROW_HEIGHT = 30;
const TAG_OFFSET = 24;
const GRAPH_RAIL_STROKE_WIDTH = 2;
const GRAPH_NODE_EDGE_INSET = 12;
const GRAPH_COLUMN_WIDTH_STORAGE_KEY = 'git-gud:graph-column-preferences:v3';

type ColumnResizeState = {
  column: ResizableGraphColumn;
  startX: number;
  startWidth: number;
  otherColumnWidth: number;
};

type GraphViewport = {
  width: number;
  scrollLeft: number;
};

type GraphViewProps = {
  rows: CommitGraphRow[];
  tagRunSource?: TagRunSource;
  linkedWorktreeBranches: ReadonlySet<string>;
  localBranches?: readonly GitBranchRef[];
  remoteBranches?: readonly GitRemoteBranchRef[];
  canSetBranchUpstream?: boolean;
  pullRequestsByBranch?: ReadonlyMap<string, GitHubPullRequestSummary>;
  /** Open pull requests by the commit their label sits on. */
  pullRequestsBySha?: ReadonlyMap<string, readonly GitHubPullRequestSummary[]>;
  selectedSha?: string;
  bulkSelectedShas: string[];
  isLoading: boolean;
  isFetching: boolean;
  errorMessage?: string;
  repairPrompt?: string;
  onRetry?: () => void;
  hasMore: boolean;
  isLoadingMore?: boolean;
  loadMoreErrorMessage?: string;
  onSelectRow: (sha: string) => void;
  onBulkSelectionChange: (shas: string[]) => void;
  onLoadMore: () => void;
  onStageAllWip?: () => Promise<void> | void;
  onOpenWipCommitComposer?: () => void;
  onStashPush?: () => Promise<void> | void;
  onStashApply?: (input: GitStashRefInput) => Promise<void> | void;
  onStashPop?: (input: GitStashRefInput) => Promise<void> | void;
  onStashDrop?: (input: GitStashRefInput) => Promise<void> | void;
  onCheckoutBranch?: (name: string) => Promise<void> | void;
  onCopyBranchName?: (name: string) => Promise<void> | void;
  onPullBranch?: (name: string) => Promise<void> | void;
  onResetBranchToUpstream?: (name: string, upstream: string) => Promise<void> | void;
  onPushBranch?: (name: string) => Promise<void> | void;
  onPushBranchWithTag?: (branchName: string, tagName: string) => Promise<void> | void;
  onSetBranchUpstream?: (name: string) => Promise<void> | void;
  onRenameBranch?: (name: string) => Promise<void> | void;
  onReviewBranch?: (name: string, sha: string) => Promise<void> | void;
  onViewPullRequest?: (pullRequest: GitHubPullRequestSummary) => Promise<void> | void;
  onActivateRemoteBranch?: (name: string) => Promise<void> | void;
  onDeleteRemoteBranch?: (branch: GitRemoteBranchRef) => void;
  onMergeBranch?: (name: string) => Promise<void> | void;
  onRebaseOntoBranch?: (name: string) => Promise<void> | void;
  onInteractiveRebaseOntoBranch?: (name: string) => Promise<void> | void;
  onDeleteBranch?: (name: string) => Promise<void> | void;
  onCheckoutCommit?: (sha: string) => Promise<void> | void;
  onCreateBranchAtCommit?: (sha: string) => Promise<void> | void;
  onCreateTagAtCommit?: (sha: string, name: string) => Promise<boolean>;
  suggestedTagName?: string;
  tagPushRemote?: string;
  onPushTag?: (name: string, remote: string) => Promise<void> | void;
  onDeleteTag?: (input: GitTagDeleteInput) => Promise<void> | void;
  onMergeCommit?: (sha: string) => Promise<void> | void;
  onRebaseOntoCommit?: (sha: string) => Promise<void> | void;
  onInteractiveRebaseFromCommit?: (sha: string) => Promise<void> | void;
  onCherryPickCommit?: (sha: string) => Promise<void> | void;
  onCherryPickCommits?: (shas: string[]) => Promise<void> | void;
  onSquashCommits?: (baseSha: string, squashShas: string[]) => Promise<void> | void;
  onRevertCommit?: (sha: string) => Promise<void> | void;
  onResetToCommit?: (sha: string) => Promise<void> | void;
  isOperationBusy?: boolean;
  checkoutTransition?: CheckoutTransition;
  largeRepoMode?: boolean;
  columns?: GraphColumnVisibility;
  hasNoCommits?: boolean;
  remoteAvatars?: boolean;
  scrollToTopSignal?: number;
  isSearchOpen?: boolean;
  searchFocusSignal?: number;
  onCloseSearch?: () => void;
};

const DEFAULT_GRAPH_COLUMN_VISIBILITY: GraphColumnVisibility = {
  author: false,
  date: false,
  sha: false
};

type CommitContextMenuState = {
  kind: 'commit';
  row: CommitGraphRow;
  remoteBranchName?: string;
  x: number;
  y: number;
};

type BranchContextMenuState = {
  kind: 'branch';
  branchName: string;
  currentBranchName: string;
  targetSha: string;
  upstream?: string;
  x: number;
  y: number;
};

type TagContextMenuState = {
  kind: 'tag';
  tagName: string;
  x: number;
  y: number;
};

type ContextMenuState = CommitContextMenuState | BranchContextMenuState | TagContextMenuState;

type TagCreationState = {
  targetSha: string;
  suggestedTagName?: string;
};

export function GraphView({
  rows,
  tagRunSource,
  linkedWorktreeBranches,
  localBranches,
  remoteBranches,
  canSetBranchUpstream = false,
  pullRequestsByBranch,
  pullRequestsBySha,
  selectedSha,
  bulkSelectedShas,
  isLoading,
  isFetching,
  errorMessage,
  repairPrompt,
  onRetry,
  hasMore,
  isLoadingMore = false,
  loadMoreErrorMessage,
  onSelectRow,
  onBulkSelectionChange,
  onLoadMore,
  onStageAllWip,
  onOpenWipCommitComposer,
  onStashPush,
  onStashApply,
  onStashPop,
  onStashDrop,
  onCheckoutBranch,
  onCopyBranchName,
  onPullBranch,
  onResetBranchToUpstream,
  onPushBranch,
  onPushBranchWithTag,
  onSetBranchUpstream,
  onRenameBranch,
  onReviewBranch,
  onViewPullRequest,
  onActivateRemoteBranch,
  onDeleteRemoteBranch,
  onMergeBranch,
  onRebaseOntoBranch,
  onInteractiveRebaseOntoBranch,
  onDeleteBranch,
  onCheckoutCommit,
  onCreateBranchAtCommit,
  onCreateTagAtCommit,
  suggestedTagName,
  tagPushRemote,
  onPushTag,
  onDeleteTag,
  onMergeCommit,
  onRebaseOntoCommit,
  onInteractiveRebaseFromCommit,
  onCherryPickCommit,
  onCherryPickCommits,
  onSquashCommits,
  onRevertCommit,
  onResetToCommit,
  isOperationBusy = false,
  checkoutTransition,
  largeRepoMode = false,
  columns = DEFAULT_GRAPH_COLUMN_VISIBILITY,
  remoteAvatars = false,
  scrollToTopSignal = 0,
  isSearchOpen = false,
  searchFocusSignal = 0,
  onCloseSearch,
  hasNoCommits = false
}: GraphViewProps): ReactElement {
  const sectionRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const graphScrollerRef = useRef<HTMLDivElement>(null);
  const lastRefClickRef = useRef<RefClickState | undefined>(undefined);
  const selectionAnchorShaRef = useRef<string | undefined>(selectedSha);
  const resizeStateRef = useRef<ColumnResizeState | undefined>(undefined);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>();
  const [tagCreation, setTagCreation] = useState<TagCreationState>();
  const [columnPreferences, setColumnPreferences] = useState<GraphColumnPreferences>(loadGraphColumnPreferences);
  const [graphContainerWidth, setGraphContainerWidth] = useState<number>();
  const [resizingColumn, setResizingColumn] = useState<ResizableGraphColumn>();
  const [graphScrollLeft, setGraphScrollLeft] = useState(0);
  const [scrolledDateMarker, setScrolledDateMarker] = useState<string | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSearchSha, setActiveSearchSha] = useState<string>();
  const visibleColumns = useMemo(
    () => fitGraphColumnVisibility(columns, graphContainerWidth),
    [columns, graphContainerWidth]
  );
  const metadataWidth = graphMetadataWidth(visibleColumns);
  const lanesWidth = useMemo(() => graphLanesWidth(rows), [rows]);
  const columnWidths = useMemo(
    () => fitGraphColumnWidths(columnPreferences, { lanesWidth, containerWidth: graphContainerWidth, metadataWidth }),
    [columnPreferences, graphContainerWidth, lanesWidth, metadataWidth]
  );
  const graphWidth = columnWidths.graph;
  const graphContentWidth = Math.max(graphWidth, lanesWidth);
  const currentBranchName = useMemo(() => findCurrentBranchName(rows), [rows]);
  const dateMarkersByRow = useMemo(() => buildDateMarkers(rows), [rows]);
  const dateSeparatorLabelsByRow = useMemo(
    () =>
      uniqueRelativeDateMarkerLabels(
        rows.map((row, index) =>
          index > 0 && row.dateMarker ? row.committedAt ?? row.authoredAt : undefined
        )
      ),
    [rows]
  );
  const refCellWidth = columnWidths.refs;
  const gridTemplateColumns = graphGridTemplate(refCellWidth, graphWidth, visibleColumns);
  const isLoadingHistory = isLoading && !hasNoCommits && !repairPrompt && rows.length === 0;
  const currentDateMarker = rows.length ? scrolledDateMarker ?? dateMarkersByRow[0] : undefined;
  const commitSearchIndex = useMemo(
    () => (isSearchOpen ? buildCommitSearchIndex(rows) : []),
    [isSearchOpen, rows]
  );
  const searchMatches = useMemo(
    () => findCommitSearchMatches(commitSearchIndex, searchQuery),
    [commitSearchIndex, searchQuery]
  );
  const searchMatchShas = useMemo(() => new Set(searchMatches.map((row) => row.sha)), [searchMatches]);
  const activeSearchMatchIndex = searchMatches.findIndex((row) => row.sha === activeSearchSha);
  const isSearchFiltering = isSearchOpen && searchQuery.trim().length > 0;
  const bulkSelection = useMemo(() => new Set(bulkSelectedShas), [bulkSelectedShas]);
  const cherryPickShas = useMemo(
    () => orderSelectedCommitsForCherryPick(rows, bulkSelectedShas),
    [bulkSelectedShas, rows]
  );
  const squashSelection = useMemo(
    () => resolveBulkSquashSelection(rows, bulkSelectedShas),
    [bulkSelectedShas, rows]
  );
  // TanStack Virtual is the row windowing layer for M2; the virtualizer stays local to this component.
  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: largeRepoMode ? 8 : 24
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const viewportTop = rowVirtualizer.scrollOffset ?? 0;
  const viewportBottom = viewportTop + (rowVirtualizer.scrollRect?.height ?? 0);
  const visibleTags = tagRunSource ? virtualRows.flatMap(({ index, start, end }) => {
    if (end <= viewportTop || start >= viewportBottom) return [];
    const row = rows[index];
    return row?.refs?.flatMap((ref) => ref.kind === 'tag' ? [{ name: ref.label, sha: row.sha }] : []) ?? [];
  }) : [];
  const tagRuns = useGraphTagRuns(tagRunSource, visibleTags);
  const canAutoLoadMore =
    hasMore && !isLoadingMore && !loadMoreErrorMessage && !isLoading && !repairPrompt && rows.length > 0;
  const loadMoreRef = useRef(onLoadMore);

  useEffect(() => {
    loadMoreRef.current = onLoadMore;
  }, [onLoadMore]);

  useEffect(() => {
    const element = scrollRef.current;

    // Scroll events cannot fire when a short first page does not fill the viewport.
    if (element && canAutoLoadMore && element.scrollHeight <= element.clientHeight) {
      loadMoreRef.current();
    }
  }, [canAutoLoadMore, rows.length]);
  const selectedRowIsMounted = virtualRows.some(
    (virtualRow) => rows[virtualRow.index]?.sha === selectedSha
  );

  useEffect(() => {
    if (bulkSelectedShas.length === 0) {
      return;
    }

    const selectableShas = new Set(
      rows
        .filter((row) => row.node.kind !== 'wip' && row.node.kind !== 'stash')
        .map((row) => row.sha)
    );

    const next = bulkSelectedShas.filter((sha) => selectableShas.has(sha));

    if (next.length !== bulkSelectedShas.length) {
      onBulkSelectionChange(next.length > 1 ? next : []);
    }
  }, [bulkSelectedShas, onBulkSelectionChange, rows]);

  useEffect(() => {
    if (!selectedSha) {
      return;
    }

    const selectedIndex = rows.findIndex((row) => row.sha === selectedSha);

    if (selectedIndex >= 0) {
      rowVirtualizer.scrollToIndex(selectedIndex, { align: 'auto' });
    }
  }, [rowVirtualizer, rows, selectedSha]);

  useEffect(() => {
    if (scrollToTopSignal === 0) {
      return;
    }

    scrollRef.current?.scrollTo({ top: 0 });
    setScrolledDateMarker(undefined);
  }, [scrollToTopSignal]);

  useEffect(() => {
    if (bulkSelectedShas.length < 2) {
      selectionAnchorShaRef.current = selectedSha;
    }
  }, [bulkSelectedShas.length, selectedSha]);

  useEffect(() => {
    if (tagCreation && !rows.some((row) => row.sha === tagCreation.targetSha)) {
      setTagCreation(undefined);
    }
  }, [rows, tagCreation]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setContextMenu(undefined);
        scrollRef.current?.focus({ preventScroll: true });
      }
    }

    function handleClick(): void {
      setContextMenu(undefined);
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('click', handleClick);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('click', handleClick);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (resizingColumn) {
      return;
    }

    saveGraphColumnPreferences(columnPreferences);
  }, [columnPreferences, resizingColumn]);

  useLayoutEffect(() => {
    const element = sectionRef.current;

    if (!element) {
      return;
    }

    const observedElement = element;

    function updateContainerWidth(): void {
      setGraphContainerWidth(Math.round(observedElement.getBoundingClientRect().width));
    }

    updateContainerWidth();

    const observer = new ResizeObserver(updateContainerWidth);
    observer.observe(observedElement);

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!resizingColumn) {
      return;
    }

    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    function handlePointerMove(event: PointerEvent): void {
      const state = resizeStateRef.current;

      if (!state) {
        return;
      }

      const nextWidth = state.startWidth + event.clientX - state.startX;
      setColumnPreferences((current) =>
        resizeGraphColumnPreference(current, state.column, nextWidth, state.otherColumnWidth, {
          containerWidth: graphContainerWidth,
          metadataWidth
        })
      );
    }

    function stopResize(): void {
      resizeStateRef.current = undefined;
      setResizingColumn(undefined);
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
  }, [graphContainerWidth, metadataWidth, resizingColumn]);

  useEffect(() => {
    const maxScrollLeft = Math.max(0, graphContentWidth - graphWidth);

    if (graphScrollLeft <= maxScrollLeft) {
      return;
    }

    setGraphScrollLeft(maxScrollLeft);

    if (graphScrollerRef.current) {
      graphScrollerRef.current.scrollLeft = maxScrollLeft;
    }
  }, [graphContentWidth, graphScrollLeft, graphWidth]);

  function handleContextMenu(event: MouseEvent<HTMLElement>, row: CommitGraphRow, remoteBranchName?: string): void {
    event.preventDefault();
    setTagCreation(undefined);
    selectionAnchorShaRef.current = row.sha;
    onBulkSelectionChange([]);
    onSelectRow(row.sha);
    // Other machines are view-only: no actions apply to their working directory.
    if (row.machineWip) {
      setContextMenu(undefined);
      return;
    }
    setContextMenu({
      kind: 'commit',
      row,
      remoteBranchName,
      x: event.clientX,
      y: event.clientY
    });
  }

  function handleRowClick(event: MouseEvent<HTMLDivElement>, row: CommitGraphRow): void {
    const isCommit = row.node.kind !== 'wip' && row.node.kind !== 'stash';

    if (event.shiftKey && isCommit) {
      const anchorSha = selectionAnchorShaRef.current ?? selectedSha ?? row.sha;
      const range = selectCommitRange(rows, anchorSha, row.sha);
      const next = event.metaKey || event.ctrlKey
        ? [...new Set([...bulkSelectedShas, ...range])]
        : range;

      onBulkSelectionChange(next.length > 1 ? next : []);
      onSelectRow(row.sha);
      return;
    }

    if ((event.metaKey || event.ctrlKey) && isCommit) {
      const focusedCommit = rows.find((candidate) => candidate.sha === selectedSha && candidate.node.kind !== 'wip' && candidate.node.kind !== 'stash');
      const initialSelection = bulkSelectedShas.length > 1
        ? bulkSelectedShas
        : focusedCommit
          ? [focusedCommit.sha]
          : [];
      const next = toggleSelectedCommit(initialSelection, row.sha);

      if (next.length > 1) {
        onBulkSelectionChange(next);
        onSelectRow(next.includes(row.sha) ? row.sha : (next.at(-1) ?? row.sha));
      } else {
        const remainingSha = next[0] ?? row.sha;
        selectionAnchorShaRef.current = remainingSha;
        onBulkSelectionChange([]);
        onSelectRow(remainingSha);
      }
      return;
    }

    selectionAnchorShaRef.current = row.sha;
    onBulkSelectionChange([]);
    onSelectRow(row.sha);
  }

  function handleBranchContextMenu(event: MouseEvent<HTMLElement>, row: CommitGraphRow, ref: GraphRefChip): void {
    const branchName = ref.label;
    if (ref.kind === 'remote') {
      event.stopPropagation();
      handleContextMenu(event, row, branchName);
      return;
    }

    if (!currentBranchName) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    setTagCreation(undefined);
    selectionAnchorShaRef.current = row.sha;
    onBulkSelectionChange([]);
    onSelectRow(row.sha);
    setContextMenu({
      kind: 'branch',
      branchName,
      currentBranchName,
      targetSha: row.sha,
      upstream: localBranches?.find((branch) => branch.name === branchName)?.upstream,
      x: event.clientX,
      y: event.clientY
    });
  }

  function handleTagContextMenu(event: MouseEvent<HTMLElement>, row: CommitGraphRow, tagName: string): void {
    event.preventDefault();
    event.stopPropagation();
    setTagCreation(undefined);
    selectionAnchorShaRef.current = row.sha;
    onBulkSelectionChange([]);
    onSelectRow(row.sha);
    setContextMenu({
      kind: 'tag',
      tagName,
      x: event.clientX,
      y: event.clientY
    });
  }

  function handleStartTagCreation(sha: string): void {
    setTagCreation({
      targetSha: sha,
      suggestedTagName
    });
  }

  function handleCancelTagCreation(restoreGraphFocus = false): void {
    setTagCreation(undefined);

    if (restoreGraphFocus) {
      window.requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }));
    }
  }

  function handleRefClick(row: CommitGraphRow, ref: RefChipDisplay): void {
    selectionAnchorShaRef.current = row.sha;
    onBulkSelectionChange([]);
    onSelectRow(row.sha);

    const result = registerRefClick(lastRefClickRef.current, ref, Date.now());
    lastRefClickRef.current = result.nextState;

    if (result.activate && ref.pullRequest) {
      void onViewPullRequest?.(ref.pullRequest);
      return;
    }

    if (!result.activate || isOperationBusy) {
      return;
    }

    if (ref.kind === 'branch' && ref.label !== currentBranchName && onCheckoutBranch) {
      void onCheckoutBranch(ref.label);
    }

    if (ref.kind === 'remote' && onActivateRemoteBranch) {
      void onActivateRemoteBranch(ref.label);
    }
  }

  function handleListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape' && bulkSelectedShas.length > 0) {
      event.preventDefault();
      onBulkSelectionChange([]);
      return;
    }

    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const row = findSelectedContextMenuRow(rows, selectedSha);

      if (row && !row.machineWip) {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setContextMenu({ kind: 'commit', row, x: rect.left + Math.min(rect.width / 2, 420), y: rect.top + 48 });
      }

      return;
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }

    event.preventDefault();

    if (rows.length === 0) {
      return;
    }

    const currentIndex = rows.findIndex((row) => row.sha === selectedSha);
    const nextIndex =
      event.key === 'ArrowDown'
        ? Math.min(rows.length - 1, currentIndex + 1)
        : Math.max(0, (currentIndex === -1 ? rows.length : currentIndex) - 1);
    const nextRow = rows[nextIndex];

    if (nextRow) {
      selectionAnchorShaRef.current = nextRow.sha;
      onBulkSelectionChange([]);
      onSelectRow(nextRow.sha);
      rowVirtualizer.scrollToIndex(nextIndex, { align: 'auto' });
    }
  }

  function handleGraphScroll(event: ReactUIEvent<HTMLDivElement>): void {
    setGraphScrollLeft(event.currentTarget.scrollLeft);
  }

  function handleListScroll(event: ReactUIEvent<HTMLDivElement>): void {
    const rowIndex = Math.min(rows.length - 1, Math.max(0, Math.floor(event.currentTarget.scrollTop / ROW_HEIGHT)));
    const nextDateMarker = dateMarkersByRow[rowIndex];
    setScrolledDateMarker((previous) => (previous === nextDateMarker ? previous : nextDateMarker));
    loadMoreNearBottom(event.currentTarget);
  }

  function loadMoreNearBottom(element: HTMLElement): void {
    // A failed page waits for the manual retry so scrolling cannot loop on the same error.
    if (canAutoLoadMore && isNearGraphBottom(element, ROW_HEIGHT)) {
      onLoadMore();
    }
  }

  function handleColumnResizeStart(event: ReactPointerEvent<HTMLDivElement>, column: ResizableGraphColumn): void {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    resizeStateRef.current = {
      column,
      startX: event.clientX,
      startWidth: columnWidths[column],
      otherColumnWidth: columnWidths[column === 'refs' ? 'graph' : 'refs']
    };
    setResizingColumn(column);
  }

  function handleColumnResizeNudge(column: ResizableGraphColumn, delta: number): void {
    setColumnPreferences((current) =>
      resizeGraphColumnPreference(current, column, columnWidths[column] + delta, columnWidths[column === 'refs' ? 'graph' : 'refs'], {
        containerWidth: graphContainerWidth,
        metadataWidth
      })
    );
  }

  function handleColumnResizeReset(column: ResizableGraphColumn): void {
    setColumnPreferences((current) => resetGraphColumnPreference(current, column));
  }

  function handleSearchQueryChange(query: string): void {
    const matches = findCommitSearchMatches(commitSearchIndex, query);
    const nextMatch = matches.find((row) => row.sha === selectedSha) ?? matches[0];

    setSearchQuery(query);
    setActiveSearchSha(nextMatch?.sha);

    if (nextMatch) {
      selectionAnchorShaRef.current = nextMatch.sha;
      onBulkSelectionChange([]);
      onSelectRow(nextMatch.sha);
    }
  }

  function handleSearchNavigate(direction: 1 | -1): void {
    if (searchMatches.length === 0) {
      return;
    }

    const currentIndex = activeSearchMatchIndex >= 0 ? activeSearchMatchIndex : direction === 1 ? -1 : 0;
    const nextIndex = (currentIndex + direction + searchMatches.length) % searchMatches.length;
    const nextMatch = searchMatches[nextIndex];

    if (nextMatch) {
      setActiveSearchSha(nextMatch.sha);
      selectionAnchorShaRef.current = nextMatch.sha;
      onBulkSelectionChange([]);
      onSelectRow(nextMatch.sha);
    }
  }

  function handleCloseSearch(): void {
    setSearchQuery('');
    setActiveSearchSha(undefined);
    onCloseSearch?.();
    window.requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }));
  }

  return (
    <section ref={sectionRef} className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-graph)]">
      {isSearchOpen ? (
        <CommitSearchBar
          query={searchQuery}
          resultCount={searchMatches.length}
          activeResultIndex={activeSearchMatchIndex}
          focusSignal={searchFocusSignal}
          onQueryChange={handleSearchQueryChange}
          onPrevious={() => handleSearchNavigate(-1)}
          onNext={() => handleSearchNavigate(1)}
          onClose={handleCloseSearch}
        />
      ) : null}
      {(!hasNoCommits || rows.length > 0) ? <div
        className="grid h-7 shrink-0 items-center border-b border-[var(--border)] bg-[var(--bg-graph-header)] pr-[var(--scrollbar-size)] text-[12px] font-medium text-[var(--text-3)]"
        style={{ gridTemplateColumns }}
      >
        <div className="graph-column-header flex h-full items-center border-r border-[var(--border)] pl-3">
          <span className="truncate">Branch / Tag</span>
          <GraphColumnResizeHandle
            column="refs"
            label="Branch / Tag"
            value={refCellWidth}
            isActive={resizingColumn === 'refs'}
            onPointerDown={handleColumnResizeStart}
            onNudge={handleColumnResizeNudge}
            onReset={handleColumnResizeReset}
          />
        </div>
        <div className="graph-column-header flex h-full items-center border-r border-[var(--border)] pl-3">
          <span className="truncate">Graph</span>
          <GraphColumnResizeHandle
            column="graph"
            label="Graph"
            value={graphWidth}
            isActive={resizingColumn === 'graph'}
            onPointerDown={handleColumnResizeStart}
            onNudge={handleColumnResizeNudge}
            onReset={handleColumnResizeReset}
          />
        </div>
        <span className="flex h-full min-w-0 items-center justify-between pl-3 pr-3">
          <span>Commit message</span>
          <span className="flex items-center gap-2">
            {errorMessage && rows.length > 0 ? (
              <span
                className="flex items-center gap-1 text-[var(--danger-text)]"
                title={errorMessage}
              >
                <AlertCircle size={12} />
                Refresh failed
              </span>
            ) : null}
            {isLoadingHistory ? <span className="history-placeholder w-20" aria-hidden="true" /> : null}
            {currentDateMarker ? <span className="truncate text-[var(--text-2)]">{currentDateMarker}</span> : null}
          </span>
        </span>
        {visibleColumns.author ? <span className="flex h-full items-center border-l border-[var(--border)] px-3">Author</span> : null}
        {visibleColumns.date ? <span className="flex h-full items-center border-l border-[var(--border)] px-3">Date</span> : null}
        {visibleColumns.sha ? <span className="flex h-full items-center border-l border-[var(--border)] px-3">SHA</span> : null}
      </div> : null}

      {repairPrompt ? (
        <section className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-8 py-10" aria-label="Repository repair">
          <div className="w-full max-w-lg">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-1)]">
              <AlertCircle size={16} className="shrink-0 text-[var(--danger-text)]" />
              Git data is damaged
            </h2>
            <p className="mt-3 text-xs leading-5 text-[var(--text-2)]">
              Git cannot read this repository’s history. Copy a repair prompt for your AI agent to diagnose the problem and preserve your local work before making changes.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <CopyRepairPromptButton prompt={repairPrompt} />
              {onRetry ? (
                <button className="btn-subtle h-6 px-2 text-[11px]" type="button" disabled={isFetching} onClick={onRetry}>
                  Retry
                </button>
              ) : null}
            </div>
            {errorMessage ? (
              <details className="mt-4 text-xs text-[var(--text-3)]">
                <summary className="cursor-pointer">Git error details</summary>
                <p className="mt-2 whitespace-pre-wrap break-all leading-5">{errorMessage}</p>
              </details>
            ) : null}
          </div>
        </section>
      ) : null}

      <div
        ref={scrollRef}
        tabIndex={0}
        role="listbox"
        aria-label="Commit history"
        aria-multiselectable="true"
        aria-busy={isLoading || isFetching || isLoadingMore}
        aria-activedescendant={selectedSha && selectedRowIsMounted ? graphRowDomId(selectedSha) : undefined}
        onKeyDown={handleListKeyDown}
        onScroll={handleListScroll}
        className={repairPrompt ? 'hidden' : 'min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none [scrollbar-gutter:stable]'}
      >
        {isLoadingHistory ? (
          <GraphSkeleton gridTemplateColumns={gridTemplateColumns} visibleColumns={visibleColumns} />
        ) : errorMessage && rows.length === 0 ? (
          <GraphMessage icon={<RefreshCw size={15} />} label={errorMessage} />
        ) : rows.length === 0 ? (
          <GraphMessage
            icon={<GitCommit size={15} />}
            label={hasNoCommits ? 'No commits yet' : 'No commits found.'}
            hint={hasNoCommits ? 'Add or change files in this folder. They appear here as a working copy row, where you can stage and commit them.' : undefined}
          />
        ) : (
          <>
            <div className="relative" style={{ height: rowVirtualizer.getTotalSize() }}>
              {virtualRows.map((virtualRow) => {
                const row = rows[virtualRow.index];
                if (!row) {
                  return null;
                }

                const nextRow = rows[virtualRow.index + 1];
                const gitRefs = row.node.kind === 'wip' || !row.refs?.length ? [] : coalesceRemotePeers(row.refs, tagRuns);
                const visibleRefs = [...gitRefs, ...(pullRequestsBySha?.get(row.sha) ?? []).map(pullRequestChip)];
                // Overscan keeps offscreen rows mounted. Never leave a tag visible without its commit.
                const showTagBelow =
                  canExpandGraphTag(gitRefs, nextRow) &&
                  !(nextRow && pullRequestsBySha?.has(nextRow.sha)) &&
                  virtualRow.start >= viewportTop && virtualRow.end + TAG_OFFSET <= viewportBottom &&
                  row.sha !== tagCreation?.targetSha && nextRow?.sha !== tagCreation?.targetSha;

                return (
                  <div
                    key={row.sha}
                    className="graph-row-shell absolute left-0 top-0 w-full"
                    style={{
                      height: virtualRow.size,
                      transform: `translateY(${virtualRow.start}px)`,
                      zIndex: row.sha === tagCreation?.targetSha ? 40 : undefined
                    }}
                  >
                    <GraphRowView
                      row={row}
                      visibleRefs={visibleRefs}
                      showTagBelow={showTagBelow}
                      linkedWorktreeBranches={linkedWorktreeBranches}
                      graphWidth={graphWidth}
                      graphContentWidth={graphContentWidth}
                      graphScrollLeft={graphScrollLeft}
                      refCellWidth={refCellWidth}
                      gridTemplateColumns={gridTemplateColumns}
                      visibleColumns={visibleColumns}
                      remoteAvatars={remoteAvatars}
                      pendingRef={checkoutTransition?.targetRef}
                      dateSeparatorLabel={dateSeparatorLabelsByRow[virtualRow.index]}
                      isSelected={row.sha === selectedSha}
                      isBulkSelected={bulkSelection.has(row.sha)}
                      isSearchMatch={searchMatchShas.has(row.sha)}
                      isSearchFiltering={isSearchFiltering}
                      isCreatingTag={row.sha === tagCreation?.targetSha}
                      onSelect={(event) => handleRowClick(event, row)}
                      onContextMenu={(event) => handleContextMenu(event, row)}
                      onRefClick={(ref) => handleRefClick(row, ref)}
                      onBranchContextMenu={(event, ref) => handleBranchContextMenu(event, row, ref)}
                      onTagContextMenu={(event, tagName) => handleTagContextMenu(event, row, tagName)}
                      onCreateTag={
                        onCreateTagAtCommit
                          ? (name) => onCreateTagAtCommit(row.sha, name)
                          : undefined
                      }
                      suggestedTagName={tagCreation?.suggestedTagName}
                      onCancelTagCreation={handleCancelTagCreation}
                    />
                  </div>
                );
              })}
            </div>
            {hasMore ? (
              <div className="flex items-center justify-center gap-3 border-t border-[var(--border)] px-3 py-3">
                {loadMoreErrorMessage ? (
                  <span
                    className="flex min-w-0 items-center gap-1 text-[11px] text-[var(--danger-text)]"
                    title={loadMoreErrorMessage}
                  >
                    <AlertCircle size={12} className="shrink-0" />
                    <span className="truncate">Couldn’t load older commits</span>
                  </span>
                ) : null}
                <button className="btn-primary h-8 text-xs" type="button" onClick={onLoadMore} disabled={isLoadingMore}>
                  <RefreshCw size={13} className={isLoadingMore ? 'animate-spin' : undefined} />
                  <span>{isLoadingMore ? 'Loading more…' : loadMoreErrorMessage ? 'Retry' : 'Load more'}</span>
                </button>
                <span className="text-[11px] text-[var(--text-3)]">{rows.length.toLocaleString()} rows loaded</span>
              </div>
            ) : null}
          </>
        )}
      </div>

      {graphContentWidth > graphWidth ? (
        <div
          className="graph-x-scrollbar"
          style={{ left: refCellWidth, width: graphWidth }}
          ref={graphScrollerRef}
          onScroll={handleGraphScroll}
          aria-hidden="true"
        >
          <div style={{ width: graphContentWidth, height: 1 }} />
        </div>
      ) : null}

      {bulkSelectedShas.length > 1 ? (
        <BulkCommitActions
          count={bulkSelectedShas.length}
          canCherryPick={Boolean(onCherryPickCommits) && cherryPickShas.length > 0}
          squashSelection={squashSelection}
          isOperationBusy={isOperationBusy}
          onCherryPick={() => {
            void onCherryPickCommits?.(cherryPickShas);
          }}
          onSquash={() => {
            if (squashSelection.canSquash) {
              void onSquashCommits?.(squashSelection.baseSha, squashSelection.squashShas);
            }
          }}
          onClear={() => onBulkSelectionChange([])}
          canSquash={Boolean(onSquashCommits)}
        />
      ) : null}

      {contextMenu?.kind === 'branch' ? (
        <GraphBranchContextMenu
          state={contextMenu}
          onClose={() => {
            setContextMenu(undefined);
            scrollRef.current?.focus({ preventScroll: true });
          }}
          onCheckoutBranch={onCheckoutBranch}
          onCopyBranchName={onCopyBranchName}
          onPullBranch={onPullBranch}
          onResetBranchToUpstream={onResetBranchToUpstream}
          onPushBranch={onPushBranch}
          onPushBranchWithTag={onPushBranchWithTag}
          onSetBranchUpstream={onSetBranchUpstream}
          onRenameBranch={onRenameBranch}
          onReviewBranch={onReviewBranch}
          pullRequest={pullRequestsByBranch?.get(contextMenu.branchName)}
          onViewPullRequest={onViewPullRequest}
          canSetBranchUpstream={canSetBranchUpstream}
          onCreateTagAtCommit={onCreateTagAtCommit ? handleStartTagCreation : undefined}
          suggestedTagName={suggestedTagName}
          onCreateSuggestedTagAtCommit={onCreateTagAtCommit}
          onMergeBranch={onMergeBranch}
          onRebaseOntoBranch={onRebaseOntoBranch}
          onInteractiveRebaseOntoBranch={onInteractiveRebaseOntoBranch}
          onDeleteBranch={onDeleteBranch}
          isOperationBusy={isOperationBusy}
        />
      ) : contextMenu?.kind === 'tag' ? (
        <GraphTagContextMenu
          state={contextMenu}
          remoteName={tagPushRemote}
          onClose={() => {
            setContextMenu(undefined);
            scrollRef.current?.focus({ preventScroll: true });
          }}
          onPushTag={onPushTag}
          onDeleteTag={onDeleteTag}
          isOperationBusy={isOperationBusy}
        />
      ) : contextMenu ? (
        <GraphContextMenu
          state={contextMenu}
          onClose={() => {
            setContextMenu(undefined);
            scrollRef.current?.focus({ preventScroll: true });
          }}
          onStageAllWip={onStageAllWip}
          onOpenWipCommitComposer={onOpenWipCommitComposer}
          onStashPush={onStashPush}
          onStashApply={onStashApply}
          onStashPop={onStashPop}
          onStashDrop={onStashDrop}
          onCheckoutCommit={onCheckoutCommit}
          onCreateBranchAtCommit={onCreateBranchAtCommit}
          onCreateTagAtCommit={onCreateTagAtCommit ? handleStartTagCreation : undefined}
          suggestedTagName={suggestedTagName}
          onCreateSuggestedTagAtCommit={onCreateTagAtCommit}
          onMergeCommit={onMergeCommit}
          onRebaseOntoCommit={onRebaseOntoCommit}
          onInteractiveRebaseFromCommit={onInteractiveRebaseFromCommit}
          onCherryPickCommit={onCherryPickCommit}
          onRevertCommit={onRevertCommit}
          onResetToCommit={onResetToCommit}
          remoteBranch={findRemoteBranchForMenu(contextMenu.remoteBranchName, contextMenu.row.sha, remoteBranches)}
          onDeleteRemoteBranch={onDeleteRemoteBranch}
          currentBranchName={currentBranchName}
          isOperationBusy={isOperationBusy}
        />
      ) : null}
    </section>
  );
}

type GraphRowViewProps = {
  row: CommitGraphRow;
  visibleRefs: RefChipDisplay[];
  showTagBelow: boolean;
  linkedWorktreeBranches: ReadonlySet<string>;
  graphWidth: number;
  graphContentWidth: number;
  graphScrollLeft: number;
  refCellWidth: number;
  gridTemplateColumns: string;
  visibleColumns: GraphColumnVisibility;
  remoteAvatars: boolean;
  pendingRef?: CheckoutTransition['targetRef'];
  dateSeparatorLabel?: string;
  isSelected: boolean;
  isBulkSelected: boolean;
  isSearchMatch: boolean;
  isSearchFiltering: boolean;
  isCreatingTag: boolean;
  onSelect: (event: MouseEvent<HTMLDivElement>) => void;
  onContextMenu: (event: MouseEvent<HTMLDivElement>) => void;
  onRefClick: (ref: RefChipDisplay) => void;
  onBranchContextMenu: (event: MouseEvent<HTMLElement>, ref: GraphRefChip) => void;
  onTagContextMenu: (event: MouseEvent<HTMLElement>, tagName: string) => void;
  onCreateTag?: (name: string) => Promise<boolean>;
  suggestedTagName?: string;
  onCancelTagCreation: (restoreGraphFocus?: boolean) => void;
};

type GraphColumnResizeHandleProps = {
  column: ResizableGraphColumn;
  label: string;
  value: number;
  isActive: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>, column: ResizableGraphColumn) => void;
  onNudge: (column: ResizableGraphColumn, delta: number) => void;
  onReset: (column: ResizableGraphColumn) => void;
};

function GraphColumnResizeHandle({
  column,
  label,
  value,
  isActive,
  onPointerDown,
  onNudge,
  onReset
}: GraphColumnResizeHandleProps): ReactElement {
  const limits = GRAPH_COLUMN_LIMITS[column];

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const step = event.shiftKey ? 36 : 12;

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onNudge(column, -step);
      return;
    }

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      onNudge(column, step);
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      onNudge(column, limits.min - value);
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      onNudge(column, limits.max - value);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onReset(column);
    }
  }

  return (
    <div
      className="graph-column-resizer"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`Resize ${label} column`}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={Math.round(value)}
      data-active={isActive ? 'true' : undefined}
      title="Drag to resize. Double-click to reset."
      onPointerDown={(event) => onPointerDown(event, column)}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onReset(column);
      }}
      onKeyDown={handleKeyDown}
    />
  );
}

function GraphRowView({
  row,
  visibleRefs,
  showTagBelow,
  linkedWorktreeBranches,
  graphWidth,
  graphContentWidth,
  graphScrollLeft,
  refCellWidth,
  gridTemplateColumns,
  visibleColumns,
  remoteAvatars,
  pendingRef,
  dateSeparatorLabel,
  isSelected,
  isBulkSelected,
  isSearchMatch,
  isSearchFiltering,
  isCreatingTag,
  onSelect,
  onContextMenu,
  onRefClick,
  onBranchContextMenu,
  onTagContextMenu,
  onCreateTag,
  suggestedTagName,
  onCancelTagCreation
}: GraphRowViewProps): ReactElement {
  const overrideColor = graphOverrideColor(row.colorOverride);
  const nodeColor = overrideColor ?? laneColor(row.node.lane);
  const isWip = row.node.kind === 'wip';
  const graphLaneX = graphLaneViewportX(row.node.lane, graphWidth, graphScrollLeft);
  const nodeX = refCellWidth + graphLaneX;
  const tagRise = TAG_OFFSET - (row.node.kind === 'merge' ? 4 : 6);
  const refColor = overrideColor ? hexToRgba(nodeColor, 0.3) : laneRefColor(row.node.lane);
  const currentRefColor = overrideColor ?? laneRefColor(row.node.lane, true);
  const hasRefConnector = visibleRefs.some((ref) => ref.kind === 'branch' || ref.kind === 'remote' || ref.kind === 'tag' || ref.kind === 'machine' || ref.kind === 'pull-request');
  const hasCurrentBranch = visibleRefs.some(
    (ref) => graphBranchCheckoutLocation(ref, linkedWorktreeBranches) === 'current'
  );
  return (
    <div
      id={graphRowDomId(row.sha)}
      className="graph-row group relative grid cursor-pointer items-center"
      role="option"
      aria-selected={isSelected || isBulkSelected}
      aria-label={graphRowAriaLabel(row, visibleRefs.flatMap((ref) => ref.pullRequest ?? []))}
      data-primary-selected={isSelected ? 'true' : undefined}
      data-bulk-selected={isBulkSelected ? 'true' : undefined}
      data-search-match={isSearchFiltering && isSearchMatch ? 'true' : undefined}
      data-search-muted={isSearchFiltering && !isSearchMatch ? 'true' : undefined}
      tabIndex={-1}
      style={{
        height: ROW_HEIGHT,
        gridTemplateColumns
      }}
      onClick={onSelect}
      onContextMenu={onContextMenu}
    >
      {!isSelected ? (
        <div
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity group-hover:opacity-100"
          style={{ background: 'rgb(255 255 255 / 0.035)' }}
        />
      ) : null}

      {showTagBelow ? (
        <svg
          className="graph-tag-connector"
          width={nodeX}
          height={TAG_OFFSET + GRAPH_RAIL_STROKE_WIDTH}
          stroke={nodeColor}
          strokeWidth={GRAPH_RAIL_STROKE_WIDTH}
          fill="none"
          aria-hidden="true"
        >
          <path d={`M 12 1 H ${nodeX}`} />
          <path d={`M 12 ${TAG_OFFSET + 1} H ${refCellWidth - 22} c 16 0 16 -${tagRise} 32 -${tagRise} H ${nodeX}`} />
        </svg>
      ) : hasRefConnector ? (
        <span
          className="graph-ref-connector"
          style={{
            left: 12,
            width: nodeX - 12,
            height: hasCurrentBranch ? GRAPH_RAIL_STROKE_WIDTH : undefined,
            background: hasCurrentBranch ? nodeColor : refColor
          }}
          aria-hidden="true"
        />
      ) : null}

      <div className="ref-cell pl-3">
        {isWip && row.machineWip ? (
          <MachineWipChipView machine={row.machineWip} />
        ) : isWip && row.worktree ? (
          <WorktreeChipView worktree={row.worktree} color={refColor} />
        ) : (
          <RefChipStack
            displayRefs={visibleRefs}
            showTagBelow={showTagBelow}
            linkedWorktreeBranches={linkedWorktreeBranches}
            color={refColor}
            currentColor={currentRefColor}
            pendingRef={pendingRef}
            onRefClick={onRefClick}
            onBranchContextMenu={onBranchContextMenu}
            onTagContextMenu={onTagContextMenu}
          />
        )}
      </div>

      <RailCell
        row={row}
        nodeColor={nodeColor}
        graphWidth={graphWidth}
        graphContentWidth={graphContentWidth}
        graphScrollLeft={graphScrollLeft}
        remoteAvatars={remoteAvatars}
        isSelected={isSelected || isBulkSelected}
      />

      {isCreatingTag && onCreateTag ? (
        <InlineTagEditor
          targetSha={row.sha}
          refCellWidth={refCellWidth}
          onCreate={onCreateTag}
          suggestedTagName={suggestedTagName}
          onCancel={onCancelTagCreation}
        />
      ) : null}

      <div className="relative flex h-full min-w-0 items-center gap-2 pl-3 pr-3">
        {isWip ? (
          <>
            <span className="shrink-0 text-[13px] font-semibold italic leading-4 text-[var(--text-2)]">
              // WIP
            </span>
            {row.files.length > 0 ? <WipStatusCounts files={row.files} /> : null}
            {row.machineWip ? (
              <span className="ml-auto shrink-0 truncate text-[11px] text-[var(--text-3)]">
                read-only · {row.machineWip.stale ? `as of ${formatMachineTime(row.machineWip.checkedAt)}` : 'live'}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <CommitSubjectLine subject={row.subject} isMerge={row.node.kind === 'merge'} />
            {row.unpushedOn ? <UnpushedMachineBadge machines={row.unpushedOn} /> : null}
          </>
        )}
        {dateSeparatorLabel ? (
          <span className="graph-row-date" style={row.machineWip ? { marginLeft: 0 } : undefined} aria-hidden="true">{dateSeparatorLabel}</span>
        ) : null}
      </div>
      {visibleColumns.author ? (
        <span className="relative min-w-0 truncate border-l border-[var(--border)] px-3 text-[13px] text-[var(--text-2)]" title={row.author.email ?? row.author.name}>
          {row.machineWip ? `${row.machineWip.name} · working directory` : isWip ? 'Working directory' : row.author.name || 'Unknown'}
        </span>
      ) : null}
      {visibleColumns.date ? (
        <span className="relative truncate border-l border-[var(--border)] px-3 text-[11px] tabular-nums text-[var(--text-2)]" title={row.authoredAt ?? row.committedAt}>
          {row.machineWip?.stale ? formatMachineTime(row.machineWip.checkedAt) : isWip ? 'Now' : row.dateLabel}
        </span>
      ) : null}
      {visibleColumns.sha ? (
        <span className="mono relative truncate border-l border-[var(--border)] px-3 text-[11px] text-[var(--text-3)]">
          {isWip ? '' : row.sha.slice(0, 7)}
        </span>
      ) : null}

      {dateSeparatorLabel ? <div className="graph-date-separator" aria-hidden="true" /> : null}
    </div>
  );
}

function InlineTagEditor({
  targetSha,
  refCellWidth,
  onCreate,
  suggestedTagName,
  onCancel
}: {
  targetSha: string;
  refCellWidth: number;
  onCreate: (name: string) => Promise<boolean>;
  suggestedTagName?: string;
  onCancel: (restoreGraphFocus?: boolean) => void;
}): ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const [name, setName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const editorLeft = 8;
  const editorWidth = Math.max(112, refCellWidth - editorLeft - 6);
  const suggestionWidth = suggestedTagName
    ? Math.max(104, suggestedTagName.length * 7 + 44)
    : 0;
  const showSuggestionInline = Boolean(suggestedTagName) && editorWidth >= 116 + 8 + suggestionWidth;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await submitTag(name);
  }

  async function submitTag(candidate: string): Promise<void> {
    const tagName = candidate.trim();

    if (!tagName || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    const created = await onCreate(tagName);

    if (created) {
      onCancel();
      return;
    }

    submittingRef.current = false;
    setIsSubmitting(false);
    window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }

  return (
    <form
      className="absolute inset-y-0 z-50 flex cursor-default items-center"
      style={{ left: editorLeft, width: editorWidth }}
      aria-label={`Create tag at ${targetSha.slice(0, 8)}`}
      aria-busy={isSubmitting}
      onSubmit={(event) => void handleSubmit(event)}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onBlur={(event) => {
        const nextTarget = event.relatedTarget;

        if (
          !submittingRef.current &&
          (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget))
        ) {
          onCancel();
        }
      }}
    >
      <input
        ref={inputRef}
        className="h-7 min-w-0 flex-1 cursor-text rounded-md border-2 border-[var(--select-border)] bg-[var(--bg-field)] px-3 text-[13px] text-[var(--text-1)] shadow-lg shadow-black/30 outline-none placeholder:text-[var(--text-3)] focus:ring-1 focus:ring-[var(--select-border)]"
        type="text"
        value={name}
        placeholder="Enter tag name"
        aria-label="Tag name"
        autoFocus
        disabled={isSubmitting}
        spellCheck={false}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();

          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel(true);
          }
        }}
      />
      {suggestedTagName ? (
        <button
          className={
            showSuggestionInline
              ? 'relative z-10 ml-2 flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-[var(--select-border)] bg-[var(--bg-popover)] px-2.5 text-[11px] font-semibold text-[var(--accent-2)] shadow-lg shadow-black/30 transition hover:brightness-110 disabled:opacity-60'
              : 'absolute left-0 top-[calc(100%+4px)] z-10 flex h-7 max-w-64 items-center gap-1.5 rounded-md border border-[var(--select-border)] bg-[var(--bg-popover)] px-2.5 text-[11px] font-semibold text-[var(--accent-2)] shadow-xl shadow-black/40 transition hover:brightness-110 disabled:opacity-60'
          }
          style={{
            width: showSuggestionInline ? suggestionWidth : undefined,
            border: '1px solid var(--select-border)',
            backgroundColor: 'var(--bg-popover)'
          }}
          type="button"
          disabled={isSubmitting}
          aria-label={`Create suggested tag ${suggestedTagName}`}
          title={`Create ${suggestedTagName}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void submitTag(suggestedTagName)}
        >
          <Tag size={12} />
          <span className={showSuggestionInline ? 'whitespace-nowrap' : 'truncate'}>
            {showSuggestionInline ? suggestedTagName : `Create ${suggestedTagName}`}
          </span>
        </button>
      ) : null}
    </form>
  );
}

function CommitSubjectLine({ subject, isMerge }: { subject: string; isMerge: boolean }): ReactElement {
  const [primary, secondary] = splitCommitSubject(subject);

  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-2 text-[13px] font-normal leading-[var(--leading-body)]">
      <span className={isMerge ? 'graph-subject min-w-0 truncate text-[var(--graph-text-muted)]' : 'graph-subject min-w-0 truncate text-[var(--graph-text)]'}>
        {primary}
      </span>
      {secondary ? (
        <span className="hidden min-w-0 shrink-[2] truncate text-[var(--graph-text-muted)] xl:inline">
          {secondary}
        </span>
      ) : null}
    </span>
  );
}

function splitCommitSubject(subject: string): [string, string | undefined] {
  const summaryIndex = subject.indexOf(' ## ');

  if (summaryIndex !== -1) {
    return [subject.slice(0, summaryIndex), subject.slice(summaryIndex + 1)];
  }

  const separatorIndex = subject.indexOf(' | ');

  if (separatorIndex !== -1) {
    return [subject.slice(0, separatorIndex), subject.slice(separatorIndex)];
  }

  return [subject, undefined];
}

function buildDateMarkers(rows: CommitGraphRow[]): Array<string | undefined> {
  let currentMarker: string | undefined;

  return rows.map((row) => {
    currentMarker = row.dateMarker ?? currentMarker ?? row.dateLabel;
    return currentMarker;
  });
}

function graphRowDomId(sha: string): string {
  return `graph-row-${sha.replace(/[^\dA-Za-z_-]/g, '-')}`;
}

function MachineWipChipView({ machine }: { machine: GraphMachineWip }): ReactElement {
  const status = machine.stale ? `unreachable, as of ${formatMachineTime(machine.checkedAt)}` : 'read-only';
  return (
    <span
      className="ref-chip machine-wip-chip"
      data-stale={machine.stale ? 'true' : undefined}
      title={`${machine.name} working directory${machine.branch ? ` on ${machine.branch}` : ''} (${status})`}
      aria-label={`${machine.name}, other machine, has uncommitted changes, ${status}`}
    >
      <Monitor size={12} aria-hidden="true" />
      <span className="ref-chip-label">{machine.name}</span>
      {machine.stale ? <Unplug size={12} aria-hidden="true" /> : null}
    </span>
  );
}

function UnpushedMachineBadge({ machines }: { machines: GraphMachine[] }): ReactElement {
  const names = machines.map((machine) => machine.name).join(', ');
  return (
    <span className="machine-badge" title={`Only on ${names}: no local or remote branch here contains this commit.`}>
      <Monitor size={11} aria-hidden="true" />
      {machines.length === 1 ? 'unpushed' : `unpushed · ${machines.length}`}
    </span>
  );
}

function formatMachineTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function WorktreeChipView({
  worktree,
  color
}: {
  worktree: GraphWorktree;
  color: string;
}): ReactElement | null {
  const { chip } = describeWipWorktree(worktree);

  if (!chip) {
    return null;
  }

  return (
    <span
      className="ref-chip"
      style={{
        background: `var(--graph-selected-ref-background, ${color})`,
        color: 'var(--graph-selected-text, var(--graph-ref-text))'
      }}
      title={`${chip.location}: ${worktree.path}`}
      aria-label={`${chip.label}, ${chip.location.toLowerCase()}, has uncommitted changes`}
    >
      <span className="ref-chip-label">{chip.label}</span>
      <TreePine size={13} className="ref-chip-extra-icon" aria-hidden="true" />
    </span>
  );
}

function loadGraphColumnPreferences(): GraphColumnPreferences {
  try {
    const storedValue = window.localStorage.getItem(GRAPH_COLUMN_WIDTH_STORAGE_KEY);

    return storedValue ? parseGraphColumnPreferences(JSON.parse(storedValue)) : {};
  } catch {
    return {};
  }
}

function saveGraphColumnPreferences(preferences: GraphColumnPreferences): void {
  try {
    window.localStorage.setItem(GRAPH_COLUMN_WIDTH_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Ignore storage failures; resizing should still work for the current session.
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const normalized = hex.trim().replace(/^#/, '');

  if (!/^[\da-f]{6}$/i.test(normalized)) {
    return hex;
  }

  const value = Number.parseInt(normalized, 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;

  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

type RefChipDisplay = GraphRefChip & {
  /** Set for `pull-request` chips. */
  pullRequest?: GitHubPullRequestSummary;
  tagRuns?: GitHubTagRun[];
  remotePeerLabels?: string[];
  /** Machines whose same-named local branch points at this commit. */
  machinePeers?: GraphMachine[];
};

function RefChipStack({
  displayRefs,
  showTagBelow,
  linkedWorktreeBranches,
  color,
  currentColor,
  pendingRef,
  onRefClick,
  onBranchContextMenu,
  onTagContextMenu
}: {
  displayRefs: RefChipDisplay[];
  showTagBelow: boolean;
  linkedWorktreeBranches: ReadonlySet<string>;
  color: string;
  currentColor: string;
  pendingRef?: CheckoutTransition['targetRef'];
  onRefClick: (ref: RefChipDisplay) => void;
  onBranchContextMenu: (event: MouseEvent<HTMLElement>, ref: GraphRefChip) => void;
  onTagContextMenu: (event: MouseEvent<HTMLElement>, tagName: string) => void;
}): ReactElement | null {
  // The pull request leads at its full width and shares the line with the branch. Opening the stack then
  // moves neither label, so a double-click meant for one never lands on the other.
  const pullRequestRef = displayRefs.find((ref) => ref.kind === 'pull-request');
  const [primaryRef, ...overflowRefs] = displayRefs.filter((ref) => ref !== pullRequestRef);

  if (!primaryRef && !pullRequestRef) {
    return null;
  }

  function renderChip(chip: RefChipDisplay): ReactElement {
    return (
      <RefChipView
        key={`${chip.kind}:${chip.label}:${chip.machine?.id ?? ''}`}
        chip={chip}
        linkedWorktreeBranches={linkedWorktreeBranches}
        color={color}
        currentColor={currentColor}
        pendingRef={pendingRef}
        onRefClick={onRefClick}
        onBranchContextMenu={onBranchContextMenu}
        onTagContextMenu={onTagContextMenu}
      />
    );
  }

  const firstLine = (
    <>
      {pullRequestRef ? renderChip(pullRequestRef) : null}
      {primaryRef ? renderChip(primaryRef) : null}
    </>
  );

  if (showTagBelow && overflowRefs[0]) {
    return (
      <div className="ref-branch-tag">
        {firstLine}
        <div className="ref-attached-tag" style={{ top: TAG_OFFSET }}>
          {renderChip(overflowRefs[0])}
        </div>
      </div>
    );
  }

  const title = displayRefs.flatMap(refChipTitleLines).join('\n');
  const hasOverflowRefs = overflowRefs.length > 0;

  return (
    <div className="ref-stack" data-has-overflow={hasOverflowRefs}>
      <div className="ref-stack-summary">
        {firstLine}
        {hasOverflowRefs ? (
          <span
            className="ref-overflow"
            style={{ background: `var(--graph-selected-ref-background, ${color})`, color: 'var(--graph-selected-text, var(--graph-ref-text))' }}
            title={title}
          >
            +{overflowRefs.length}
          </span>
        ) : null}
      </div>
      {hasOverflowRefs || (pullRequestRef && primaryRef) ? (
        <div className="ref-stack-expanded">
          <div className="ref-stack-line">{firstLine}</div>
          {overflowRefs.map(renderChip)}
        </div>
      ) : null}
    </div>
  );
}

function RefChipView({
  chip,
  linkedWorktreeBranches,
  color,
  currentColor,
  pendingRef,
  onRefClick,
  onBranchContextMenu,
  onTagContextMenu
}: {
  chip: RefChipDisplay;
  linkedWorktreeBranches: ReadonlySet<string>;
  color: string;
  currentColor: string;
  pendingRef?: CheckoutTransition['targetRef'];
  onRefClick: (ref: RefChipDisplay) => void;
  onBranchContextMenu: (event: MouseEvent<HTMLElement>, ref: GraphRefChip) => void;
  onTagContextMenu: (event: MouseEvent<HTMLElement>, tagName: string) => void;
}): ReactElement {
  const { kind, label, remotePeerLabels, machinePeers, tagRuns, pullRequest } = chip;
  const hasRemotePeer = (remotePeerLabels?.length ?? 0) > 0;
  const checkoutLocation = graphBranchCheckoutLocation(chip, linkedWorktreeBranches);
  const isCurrentBranch = checkoutLocation === 'current';
  const isLinkedWorktree = checkoutLocation === 'linked-worktree';
  const isPending = kind === pendingRef?.kind && label === pendingRef.name;
  const displayLabel = kind === 'remote' ? branchNameFromRemoteRef(label) : label;
  const title = refChipTitle(chip, checkoutLocation);
  const machinePeerNames = machinePeers?.map((machine) => machine.name).join(', ');
  const ariaLabel = `${label}${kind === 'machine' && chip.machine ? `, on ${chip.machine.name}` : ''}${isPending ? ', checkout in progress' : isCurrentBranch ? ', current branch' : isLinkedWorktree ? ', linked worktree' : ''}${hasRemotePeer ? `, tracks ${remotePeerLabels?.join(', ')}` : ''}${machinePeerNames ? `, also on ${machinePeerNames}` : ''}`;
  const leadingIcon =
    isPending ? (
      <Loader2 size={12} className="animate-spin" aria-hidden="true" />
    ) : isCurrentBranch ? (
      <Check size={12} />
    ) : kind === 'tag' ? (
      <Tag size={10} />
    ) : kind === 'stash' ? (
      <Archive size={10} />
    ) : kind === 'remote' || kind === 'machine' ? null : (
      <GitBranch size={10} />
    );

  const style = {
    background: `var(--graph-selected-ref-background, ${isCurrentBranch ? currentColor : color})`,
    color: `var(--graph-selected-text, ${isCurrentBranch ? readableTextOn(currentColor) : 'var(--graph-ref-text)'})`
  };
  const content = (
    <>
      {leadingIcon}
      <span className="ref-chip-label" title={tagRuns ? undefined : label}>{displayLabel}</span>
      {tagRuns ? <TagRunStatus runs={tagRuns} /> : null}
      {kind === 'branch' ? (
        isLinkedWorktree ? (
          <TreePine size={13} className="ref-chip-extra-icon" aria-hidden="true" />
        ) : (
          <LaptopMinimal size={13} className="ref-chip-extra-icon" aria-hidden="true" />
        )
      ) : null}
      {kind === 'remote' || hasRemotePeer ? (
        <Cloud size={12} className="ref-chip-extra-icon" aria-hidden="true" />
      ) : null}
      {kind === 'machine' || machinePeers?.length ? (
        <Monitor size={12} className="machine-ref-icon" aria-hidden="true" />
      ) : null}
    </>
  );

  if (pullRequest) {
    const PullRequestIcon = pullRequest.isDraft ? GitPullRequestDraft : GitPullRequest;
    return (
      <button
        type="button"
        className="ref-chip ref-chip-pull-request"
        style={style}
        title={`${title}\nDouble-click to open the pull request.`}
        aria-label={pullRequestLabel(pullRequest)}
        onClick={(event) => {
          event.stopPropagation();
          onRefClick(chip);
        }}
      >
        <PullRequestIcon size={12} aria-hidden="true" />
        <span className="ref-chip-label">{label}</span>
      </button>
    );
  }

  if (kind === 'stash' || kind === 'machine') {
    return (
      <span className="ref-chip" style={style} title={title} aria-label={ariaLabel}>
        {content}
      </span>
    );
  }

  const button = (
    <button
      type="button"
      className="ref-chip"
      data-pending={isPending ? 'true' : undefined}
      style={style}
      title={
        isPending
          ? `Switching to ${label}…`
          : kind === 'tag'
            ? tagRuns ? undefined : `${title}\nRight-click for tag actions.`
          : isLinkedWorktree
            ? `${title}\nDouble-click to open its worktree. Right-click for branch actions.`
            : isCurrentBranch
              ? `${title}\nRight-click for branch actions.`
              : `${title}\nDouble-click to ${kind === 'remote' ? 'pull or checkout' : 'checkout'}.${kind === 'branch' ? ' Right-click for branch actions.' : ''}`
      }
      aria-label={tagRuns
        ? `${ariaLabel}, GitHub Actions, ${tagRuns.map((run) => `${run.name} ${workflowRunPresentation(run).label}`).join(', ')}`
        : ariaLabel}
      aria-haspopup={kind === 'tag' ? 'menu' : undefined}
      aria-busy={isPending ? true : undefined}
      onClick={(event) => {
        event.stopPropagation();
        onRefClick(chip);
      }}
      onContextMenu={(event) => {
        if (kind === 'branch' || kind === 'remote') {
          onBranchContextMenu(event, chip);
        } else if (kind === 'tag') {
          onTagContextMenu(event, label);
        }
      }}
    >
      {content}
    </button>
  );
  return tagRuns ? <TagRunTooltip tag={label} runs={tagRuns}>{button}</TagRunTooltip> : button;
}

function pullRequestChip(pullRequest: GitHubPullRequestSummary): RefChipDisplay {
  return { kind: 'pull-request', label: `#${pullRequest.number}`, pullRequest };
}

function coalesceRemotePeers(refs: GraphRefChip[], tagRuns: ReadonlyMap<string, GitHubTagRun[]>): RefChipDisplay[] {
  const localBranchLabels = new Set(refs.filter((ref) => ref.kind === 'branch').map((ref) => ref.label));
  const remotePeersByLocalBranch = new Map<string, string[]>();

  for (const ref of refs) {
    if (ref.kind !== 'remote') {
      continue;
    }

    const localBranchName = branchNameFromRemoteRef(ref.label);

    if (!localBranchLabels.has(localBranchName)) {
      continue;
    }

    const remotePeers = remotePeersByLocalBranch.get(localBranchName) ?? [];
    remotePeers.push(ref.label);
    remotePeersByLocalBranch.set(localBranchName, remotePeers);
  }

  // A machine branch folds into the same-named local branch, or else the same-named remote chip.
  const remoteHostLabels = new Map<string, string>();
  for (const ref of refs) {
    const name = ref.kind === 'remote' ? branchNameFromRemoteRef(ref.label) : undefined;
    if (name && !localBranchLabels.has(name) && !remoteHostLabels.has(name)) remoteHostLabels.set(name, ref.label);
  }
  const machinePeersByHost = new Map<string, GraphMachine[]>();
  for (const ref of refs) {
    if (ref.kind !== 'machine' || !ref.machine) continue;
    const host = localBranchLabels.has(ref.label) ? `branch:${ref.label}` : remoteHostLabels.has(ref.label) ? `remote:${remoteHostLabels.get(ref.label)}` : undefined;
    if (host) machinePeersByHost.set(host, [...machinePeersByHost.get(host) ?? [], ref.machine]);
  }

  return refs.flatMap<RefChipDisplay>((ref) => {
    if (ref.kind === 'tag') return [{ ...ref, tagRuns: tagRuns.get(ref.label) }];
    if (ref.kind === 'remote' && localBranchLabels.has(branchNameFromRemoteRef(ref.label))) {
      return [];
    }

    if (ref.kind === 'machine' && (localBranchLabels.has(ref.label) || remoteHostLabels.has(ref.label))) {
      return [];
    }

    const machinePeers = machinePeersByHost.get(`${ref.kind}:${ref.label}`);
    const withMachines = machinePeers?.length ? { machinePeers } : {};

    if (ref.kind !== 'branch') {
      return [{ ...ref, ...withMachines }];
    }

    const remotePeerLabels = remotePeersByLocalBranch.get(ref.label);

    return [{ ...ref, ...(remotePeerLabels?.length ? { remotePeerLabels } : {}), ...withMachines }];
  });
}

function refChipTitle(
  chip: RefChipDisplay,
  checkoutLocation: GraphBranchCheckoutLocation | undefined = chip.current ? 'current' : undefined
): string {
  if (chip.pullRequest) {
    const { author, baseRefName, isDraft, title } = chip.pullRequest;
    return `${chip.label} ${title}\n${isDraft ? 'Draft' : 'Open'} pull request by ${author} into ${baseRefName}`;
  }
  if (chip.kind === 'machine') return `${chip.label} (local branch on ${chip.machine?.name ?? 'another machine'}, view-only)`;
  const base = localRefChipTitle(chip, checkoutLocation);
  return chip.machinePeers?.length ? `${base}\nAlso at this commit on ${chip.machinePeers.map((machine) => machine.name).join(', ')}` : base;
}

function localRefChipTitle(chip: RefChipDisplay, checkoutLocation: GraphBranchCheckoutLocation | undefined): string {
  const peerLabels = chip.remotePeerLabels ?? [];

  if (checkoutLocation === 'current' && peerLabels.length > 0) {
    return `${chip.label} (current branch, tracks ${peerLabels.join(', ')})`;
  }

  if (checkoutLocation === 'current') {
    return `${chip.label} (current branch)`;
  }

  if (checkoutLocation === 'linked-worktree' && peerLabels.length > 0) {
    return `${chip.label} (linked worktree, tracks ${peerLabels.join(', ')})`;
  }

  if (checkoutLocation === 'linked-worktree') {
    return `${chip.label} (linked worktree)`;
  }

  if (peerLabels.length > 0) {
    return `${chip.label} (tracks ${peerLabels.join(', ')})`;
  }

  return chip.label;
}

function refChipTitleLines(chip: RefChipDisplay): string[] {
  if (chip.pullRequest) return [`${chip.label} ${chip.pullRequest.title}`];
  const label = chip.kind === 'machine' ? `${chip.label} (${chip.machine?.name ?? 'machine'})` : chip.label;
  return [
    label,
    ...(chip.remotePeerLabels ?? []),
    ...(chip.machinePeers ?? []).map((machine) => `${chip.label} (${machine.name})`)
  ];
}

function RailCell({
  row,
  nodeColor,
  graphWidth,
  graphContentWidth,
  graphScrollLeft,
  remoteAvatars,
  isSelected
}: {
  row: CommitGraphRow;
  nodeColor: string;
  graphWidth: number;
  graphContentWidth: number;
  graphScrollLeft: number;
  remoteAvatars: boolean;
  isSelected: boolean;
}): ReactElement {
  const h = ROW_HEIGHT;
  const mid = h / 2;
  const nodeTitle = row.node.kind === 'wip' ? 'Uncommitted changes' : `${row.author.name} · ${row.sha.slice(0, 7)}`;
  const viewport: GraphViewport = {
    width: graphWidth,
    scrollLeft: graphScrollLeft
  };

  return (
    <div className="graph-cell-viewport" data-selected={isSelected} style={{ width: graphWidth, height: h }}>
      <svg
        width={graphContentWidth}
        height={h}
        viewBox={`0 0 ${graphContentWidth} ${h}`}
        className="shrink-0"
        style={{ transform: `translateX(-${graphScrollLeft}px)` }}
        aria-hidden="true"
      >
        {row.rails.map((segment, index) => (
          <RailSegmentPath key={index} segment={segment} height={h} viewport={viewport} />
        ))}
        <GraphNode
          nodeId={row.sha}
          kind={row.node.kind}
          cx={visibleLaneX(row.node.lane, viewport)}
          cy={mid}
          color={isSelected ? 'var(--accent-2)' : nodeColor}
          authorColor={row.author.color}
          authorInitials={row.author.initials}
          avatarUrl={remoteAvatars ? row.author.avatarUrl : undefined}
          fallbackAvatarUrl={remoteAvatars ? row.author.fallbackAvatarUrl : undefined}
          title={nodeTitle}
        />
      </svg>
    </div>
  );
}

function laneX(lane: number): number {
  return LANE_X0 + lane * LANE_GAP;
}

function visibleLaneX(lane: number, viewport: GraphViewport): number {
  return clampViewportX(laneX(lane), viewport);
}

function graphLaneViewportX(lane: number, width: number, scrollLeft: number): number {
  return visibleLaneX(lane, { width, scrollLeft }) - scrollLeft;
}

function clampViewportX(x: number, viewport: GraphViewport): number {
  const minX = viewport.scrollLeft + GRAPH_NODE_EDGE_INSET;
  const maxX = viewport.scrollLeft + Math.max(GRAPH_NODE_EDGE_INSET, viewport.width - GRAPH_NODE_EDGE_INSET);
  return Math.min(maxX, Math.max(minX, x));
}

function RailSegmentPath({
  segment,
  height,
  viewport
}: {
  segment: GraphRailSegment;
  height: number;
  viewport: GraphViewport;
}): ReactElement {
  const mid = height / 2;

  let d: string;
  let fallbackColor: string;

  switch (segment.type) {
    case 'through': {
      const x = visibleLaneX(segment.lane, viewport);
      d = `M ${x} 0 V ${height}`;
      fallbackColor = laneColor(segment.lane);
      break;
    }
    case 'stopTop': {
      const x = visibleLaneX(segment.lane, viewport);
      d = `M ${x} 0 V ${mid}`;
      fallbackColor = laneColor(segment.lane);
      break;
    }
    case 'startBottom': {
      const x = visibleLaneX(segment.lane, viewport);
      d = `M ${x} ${mid} V ${height}`;
      fallbackColor = laneColor(segment.lane);
      break;
    }
    case 'curveIn': {
      const xf = visibleLaneX(segment.from, viewport);
      const xt = visibleLaneX(segment.to, viewport);
      d = roundedRailCurveInPath(xf, xt, height);
      fallbackColor = laneColor(segment.from);
      break;
    }
    case 'curveOut': {
      const xf = visibleLaneX(segment.from, viewport);
      const xt = visibleLaneX(segment.to, viewport);
      d = roundedRailCurveOutPath(xf, xt, height);
      fallbackColor = laneColor(segment.to);
      break;
    }
  }

  return (
    <path
      d={d}
      fill="none"
      stroke={graphOverrideColor(segment.color) ?? fallbackColor}
      strokeLinecap="round"
      strokeWidth={GRAPH_RAIL_STROKE_WIDTH}
      strokeDasharray={segment.dashed ? '1 4' : undefined}
      strokeOpacity={1}
    />
  );
}

type GraphNodeProps = {
  nodeId: string;
  kind: CommitGraphRow['node']['kind'];
  cx: number;
  cy: number;
  color: string;
  authorColor: string;
  authorInitials: string;
  avatarUrl?: string;
  fallbackAvatarUrl?: string;
  title: string;
};

function GraphNode({
  nodeId,
  kind,
  cx,
  cy,
  color,
  authorColor,
  authorInitials,
  avatarUrl,
  fallbackAvatarUrl,
  title
}: GraphNodeProps): ReactElement {
  if (kind === 'stash') {
    return (
      <g>
        <title>{title}</title>
        <rect
          x={cx - 9}
          y={cy - 9}
          width={18}
          height={18}
          rx={3}
          fill="var(--bg-graph)"
          stroke={color}
          strokeDasharray="2 2"
          strokeWidth={1.8}
        />
        <path d={`M ${cx - 5} ${cy - 2} H ${cx + 5}`} stroke={color} strokeWidth={1.5} strokeLinecap="round" />
        <path d={`M ${cx - 3} ${cy + 3} H ${cx + 3}`} stroke={color} strokeWidth={1.5} strokeLinecap="round" />
      </g>
    );
  }

  if (kind === 'wip') {
    return (
      <g>
        <title>{title}</title>
        <circle cx={cx} cy={cy} r={8} fill="var(--bg-graph)" stroke={color} strokeWidth={1.5} strokeDasharray="2 3" />
        <circle cx={cx} cy={cy} r={2} fill={color} />
      </g>
    );
  }

  if (kind === 'merge') {
    return (
      <g>
        <title>{title}</title>
        <circle cx={cx} cy={cy} r={5} fill="var(--graph-node-fill)" stroke={color} strokeWidth={2} />
      </g>
    );
  }

  return (
    <GraphCommitNode
      nodeId={nodeId}
      cx={cx}
      cy={cy}
      color={color}
      authorColor={authorColor}
      authorInitials={authorInitials}
      avatarUrl={avatarUrl}
      fallbackAvatarUrl={fallbackAvatarUrl}
      title={title}
    />
  );
}

type GraphCommitNodeProps = Omit<GraphNodeProps, 'kind'>;

function GraphCommitNode({
  nodeId,
  cx,
  cy,
  color,
  authorColor,
  authorInitials,
  avatarUrl,
  fallbackAvatarUrl,
  title
}: GraphCommitNodeProps): ReactElement {
  const { imageSource, handleImageError } = useAvatarImageSource(avatarUrl, fallbackAvatarUrl);
  const clipId = `graph-avatar-${nodeId.replace(/[^\dA-Za-z_-]/g, '') || 'node'}`;
  const outerRadius = 10;
  const ringStrokeWidth = 1.5;
  const imageRadius = outerRadius - ringStrokeWidth;
  const imageSize = imageRadius * 2;

  return (
    <g>
      <title>{title}</title>
      <g className="graph-commit-identity">
        <circle
          cx={cx}
          cy={cy}
          r={outerRadius - ringStrokeWidth / 2}
          fill="var(--graph-node-fill)"
          stroke={color}
          strokeWidth={ringStrokeWidth}
        />
        {imageSource ? (
          <>
            <clipPath id={clipId}>
              <circle cx={cx} cy={cy} r={imageRadius} />
            </clipPath>
            <image
              href={imageSource}
              x={cx - imageRadius}
              y={cy - imageRadius}
              width={imageSize}
              height={imageSize}
              clipPath={`url(#${clipId})`}
              preserveAspectRatio="xMidYMid slice"
              onError={handleImageError}
            />
          </>
        ) : (
          <>
            <circle cx={cx} cy={cy} r={imageRadius} style={{ fill: `color-mix(in srgb, ${authorColor} 20%, var(--graph-node-fill))` }} />
            <text
              x={cx}
              y={cy + 3}
              textAnchor="middle"
              fontSize="8"
              fontWeight="600"
              style={{ fill: `color-mix(in srgb, ${authorColor} 45%, var(--text-1))` }}
            >
              {authorInitials.slice(0, 2)}
            </text>
          </>
        )}
      </g>
    </g>
  );
}

function useAvatarImageSource(
  avatarUrl: string | undefined,
  fallbackAvatarUrl: string | undefined
): {
  imageSource?: string;
  handleImageError: () => void;
} {
  const sources = useMemo(
    () => [...new Set([avatarUrl, fallbackAvatarUrl].filter((value): value is string => Boolean(value)))],
    [avatarUrl, fallbackAvatarUrl]
  );
  const [failedSources, setFailedSources] = useState<ReadonlySet<string>>(() => new Set());
  const imageSource = sources.find((source) => !failedSources.has(source));

  return {
    imageSource,
    handleImageError: () => {
      if (imageSource) {
        setFailedSources((current) => new Set(current).add(imageSource));
      }
    }
  };
}

// Fixed lengths keep the placeholders still across renders while refs and worktrees arrive.
const SKELETON_SUBJECT_WIDTHS = [78, 92, 54, 72, 85, 63, 94, 48, 81, 69, 89, 57];

function GraphSkeleton({
  gridTemplateColumns,
  visibleColumns
}: Pick<GraphRowViewProps, 'gridTemplateColumns' | 'visibleColumns'>): ReactElement {
  return (
    <div role="status" className="graph-skeleton max-h-full overflow-hidden">
      <span className="sr-only">Loading commit history…</span>
      <div aria-hidden="true">
        {Array.from({ length: 32 }, (_, index) => {
          const subjectWidth = SKELETON_SUBJECT_WIDTHS[index % SKELETON_SUBJECT_WIDTHS.length];
          const refWidth = index === 0 ? 88 : index % 5 === 3 ? 96 : undefined;
          return (
            <div className="grid items-center" style={{ gridTemplateColumns, height: ROW_HEIGHT }} key={index}>
              <div className="flex items-center pl-3">
                {refWidth ? (
                  <>
                    <span className="graph-skeleton-ref" style={{ width: refWidth }} />
                    <span className="graph-skeleton-link" style={{ marginRight: -LANE_X0 }} />
                  </>
                ) : null}
              </div>
              <div className="graph-skeleton-rail" style={{ marginLeft: LANE_X0 }} />
              <div className="px-3">
                <span className="history-placeholder" style={{ width: `${subjectWidth}%` }} />
              </div>
              {visibleColumns.author ? <span className="history-placeholder mx-3" style={{ width: `${subjectWidth * 0.75}%` }} /> : null}
              {visibleColumns.date ? <span className="history-placeholder mx-3" /> : null}
              {visibleColumns.sha ? <span className="history-placeholder mx-3" /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function GraphMessage({ icon, label, hint }: { icon: ReactElement; label: string; hint?: string }): ReactElement {
  return (
    <div className="grid h-full min-h-[240px] place-items-center px-6 text-xs text-[var(--text-3)]" role="status">
      <div className="max-w-[340px] text-center">
        <div className={`flex items-center justify-center gap-2 ${hint ? 'text-[15px] font-semibold text-[var(--text-1)]' : ''}`}>
          {icon}
          <span>{label}</span>
        </div>
        {hint ? <p className="mt-2 leading-5">{hint}</p> : null}
      </div>
    </div>
  );
}

function BulkCommitActions({
  count,
  canCherryPick,
  canSquash,
  squashSelection,
  isOperationBusy,
  onCherryPick,
  onSquash,
  onClear
}: {
  count: number;
  canCherryPick: boolean;
  canSquash: boolean;
  squashSelection: ReturnType<typeof resolveBulkSquashSelection>;
  isOperationBusy: boolean;
  onCherryPick: () => void;
  onSquash: () => void;
  onClear: () => void;
}): ReactElement {
  const squashTitle = !canSquash
    ? 'Squash is unavailable.'
    : squashSelection.canSquash
      ? `Squash ${count} selected commits`
      : squashSelection.reason;

  return (
    <div
      className="absolute bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-lg border border-[var(--select-border)] bg-[var(--bg-popover)] p-1.5 shadow-2xl shadow-black/70"
      role="toolbar"
      aria-label="Bulk commit actions"
      data-testid="bulk-commit-actions"
    >
      <span className="flex h-7 items-center gap-2 whitespace-nowrap border-r border-[var(--border)] pl-2 pr-3 text-xs font-semibold text-[var(--text-1)]">
        <span className="grid h-5 min-w-5 place-items-center rounded bg-[var(--accent)] px-1 text-[10px] font-bold text-[var(--bg-field)]">
          {count}
        </span>
        {count === 1 ? 'commit selected' : 'commits selected'}
      </span>
      <button
        className="btn-subtle h-7 whitespace-nowrap text-[11px]"
        type="button"
        disabled={!canCherryPick || isOperationBusy}
        onClick={onCherryPick}
        title={`Cherry-pick ${count} selected ${count === 1 ? 'commit' : 'commits'} oldest to newest`}
      >
        <Cherry size={13} />
        <span>Cherry-pick</span>
      </button>
      <button
        className="btn-subtle h-7 whitespace-nowrap text-[11px]"
        type="button"
        disabled={!canSquash || !squashSelection.canSquash || isOperationBusy}
        onClick={onSquash}
        title={squashTitle}
      >
        <GitMerge size={13} />
        <span>Squash</span>
      </button>
      <button
        className="icon-btn h-7 w-7"
        type="button"
        onClick={onClear}
        aria-label="Clear commit selection"
        title="Clear selection (Esc)"
      >
        <X size={13} />
      </button>
    </div>
  );
}

function GraphTagContextMenu({
  state,
  remoteName,
  onClose,
  onPushTag,
  onDeleteTag,
  isOperationBusy
}: {
  state: TagContextMenuState;
  remoteName?: string;
  onClose: () => void;
  onPushTag?: (name: string, remote: string) => Promise<void> | void;
  onDeleteTag?: (input: GitTagDeleteInput) => Promise<void> | void;
  isOperationBusy: boolean;
}): ReactElement {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: state.x, top: state.y });

  useLayoutEffect(() => {
    const menu = menuRef.current;

    if (!menu) {
      return;
    }

    const rect = menu.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(state.x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(state.y, window.innerHeight - rect.height - 8))
    });
    menu.focus({ preventScroll: true });
  }, [state]);

  return (
    <ContextMenuSurface
      ref={menuRef}
      className="fixed"
      style={{ left: position.left, top: position.top }}
      role="menu"
      aria-label={`${state.tagName} tag actions`}
      onKeyDown={(event) => handleMenuKeyDown(event, onClose)}
      onClick={(event) => event.stopPropagation()}
    >
      <TagMenuItems
        tagName={state.tagName}
        remoteName={remoteName}
        isOperationBusy={isOperationBusy}
        onPushTag={onPushTag}
        onDeleteTag={onDeleteTag}
        onClose={onClose}
      />
    </ContextMenuSurface>
  );
}

function GraphBranchContextMenu({
  state,
  onClose,
  onCheckoutBranch,
  onCopyBranchName,
  onPullBranch,
  onResetBranchToUpstream,
  onPushBranch,
  onPushBranchWithTag,
  onSetBranchUpstream,
  onRenameBranch,
  onReviewBranch,
  pullRequest,
  onViewPullRequest,
  canSetBranchUpstream,
  onCreateTagAtCommit,
  suggestedTagName,
  onCreateSuggestedTagAtCommit,
  onMergeBranch,
  onRebaseOntoBranch,
  onInteractiveRebaseOntoBranch,
  onDeleteBranch,
  isOperationBusy
}: {
  state: BranchContextMenuState;
  onClose: () => void;
  onCheckoutBranch?: (name: string) => Promise<void> | void;
  onCopyBranchName?: (name: string) => Promise<void> | void;
  onPullBranch?: (name: string) => Promise<void> | void;
  onResetBranchToUpstream?: (name: string, upstream: string) => Promise<void> | void;
  onPushBranch?: (name: string) => Promise<void> | void;
  onPushBranchWithTag?: (branchName: string, tagName: string) => Promise<void> | void;
  onSetBranchUpstream?: (name: string) => Promise<void> | void;
  onRenameBranch?: (name: string) => Promise<void> | void;
  onReviewBranch?: (name: string, sha: string) => Promise<void> | void;
  pullRequest?: GitHubPullRequestSummary;
  onViewPullRequest?: (pullRequest: GitHubPullRequestSummary) => Promise<void> | void;
  canSetBranchUpstream: boolean;
  onCreateTagAtCommit?: (sha: string) => Promise<void> | void;
  suggestedTagName?: string;
  onCreateSuggestedTagAtCommit?: (sha: string, name: string) => Promise<boolean>;
  onMergeBranch?: (name: string) => Promise<void> | void;
  onRebaseOntoBranch?: (name: string) => Promise<void> | void;
  onInteractiveRebaseOntoBranch?: (name: string) => Promise<void> | void;
  onDeleteBranch?: (name: string) => Promise<void> | void;
  isOperationBusy: boolean;
}): ReactElement {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: state.x, top: state.y });
  const isCurrentBranch = state.branchName === state.currentBranchName;

  useLayoutEffect(() => {
    const menu = menuRef.current;

    if (!menu) {
      return;
    }

    const rect = menu.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(state.x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(state.y, window.innerHeight - rect.height - 8))
    });
    menu.focus({ preventScroll: true });
  }, [state]);

  return (
    <ContextMenuSurface
      ref={menuRef}
      className="fixed"
      style={{ left: position.left, top: position.top }}
      role="menu"
      aria-label={`${state.branchName} branch actions`}
      onKeyDown={(event) => handleMenuKeyDown(event, onClose)}
      onClick={(event) => event.stopPropagation()}
    >
      <BranchContextMenuItems
        branchName={state.branchName}
        targetSha={state.targetSha}
        currentBranchName={state.currentBranchName}
        isCurrentBranch={isCurrentBranch}
        upstream={state.upstream}
        canSetBranchUpstream={canSetBranchUpstream}
        suggestedTagName={suggestedTagName}
        pullRequest={pullRequest}
        isOperationBusy={isOperationBusy}
        onCheckoutBranch={onCheckoutBranch}
        onPushBranch={onPushBranch}
        onPushBranchWithTag={onPushBranchWithTag}
        onPullBranch={onPullBranch}
        onResetBranchToUpstream={onResetBranchToUpstream}
        onSetBranchUpstream={onSetBranchUpstream}
        onReviewBranch={onReviewBranch}
        onViewPullRequest={onViewPullRequest}
        onCreateTagAtCommit={onCreateTagAtCommit}
        onCreateSuggestedTagAtCommit={onCreateSuggestedTagAtCommit}
        onMergeBranch={onMergeBranch}
        onRebaseOntoBranch={onRebaseOntoBranch}
        onInteractiveRebaseOntoBranch={onInteractiveRebaseOntoBranch}
        onRenameBranch={onRenameBranch}
        onCopyBranchName={onCopyBranchName}
        onDeleteBranch={onDeleteBranch}
        onClose={onClose}
      />
    </ContextMenuSurface>
  );
}

function GraphContextMenu({
  state,
  onClose,
  onStageAllWip,
  onOpenWipCommitComposer,
  onStashPush,
  onStashApply,
  onStashPop,
  onStashDrop,
  onCheckoutCommit,
  onCreateBranchAtCommit,
  onCreateTagAtCommit,
  suggestedTagName,
  onCreateSuggestedTagAtCommit,
  onMergeCommit,
  onRebaseOntoCommit,
  onInteractiveRebaseFromCommit,
  onCherryPickCommit,
  onRevertCommit,
  onResetToCommit,
  remoteBranch,
  onDeleteRemoteBranch,
  currentBranchName,
  isOperationBusy
}: {
  state: CommitContextMenuState;
  onClose: () => void;
  onStageAllWip?: () => Promise<void> | void;
  onOpenWipCommitComposer?: () => void;
  onStashPush?: () => Promise<void> | void;
  onStashApply?: (input: GitStashRefInput) => Promise<void> | void;
  onStashPop?: (input: GitStashRefInput) => Promise<void> | void;
  onStashDrop?: (input: GitStashRefInput) => Promise<void> | void;
  onCheckoutCommit?: (sha: string) => Promise<void> | void;
  onCreateBranchAtCommit?: (sha: string) => Promise<void> | void;
  onCreateTagAtCommit?: (sha: string) => Promise<void> | void;
  suggestedTagName?: string;
  onCreateSuggestedTagAtCommit?: (sha: string, name: string) => Promise<boolean>;
  onMergeCommit?: (sha: string) => Promise<void> | void;
  onRebaseOntoCommit?: (sha: string) => Promise<void> | void;
  onInteractiveRebaseFromCommit?: (sha: string) => Promise<void> | void;
  onCherryPickCommit?: (sha: string) => Promise<void> | void;
  onRevertCommit?: (sha: string) => Promise<void> | void;
  onResetToCommit?: (sha: string) => Promise<void> | void;
  remoteBranch?: GitRemoteBranchRef;
  onDeleteRemoteBranch?: GraphViewProps['onDeleteRemoteBranch'];
  currentBranchName?: string;
  isOperationBusy: boolean;
}): ReactElement {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: state.x, top: state.y });
  const isWip = state.row.node.kind === 'wip';
  const isStash = state.row.node.kind === 'stash';
  const stashSelector = stashSelectorForRow(state.row);
  const branchName = preferredBranchName(state.row);

  useLayoutEffect(() => {
    const menu = menuRef.current;

    if (!menu) {
      return;
    }

    const rect = menu.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(state.x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(state.y, window.innerHeight - rect.height - 8))
    });
    menu.focus({ preventScroll: true });
  }, [state]);

  async function copySha(): Promise<void> {
    await navigator.clipboard.writeText(state.row.sha);
    onClose();
  }

  async function copyBranchName(): Promise<void> {
    if (!branchName) {
      return;
    }

    await navigator.clipboard.writeText(branchName);
    onClose();
  }

  return (
    <ContextMenuSurface
      ref={menuRef}
      className="fixed"
      style={{ left: position.left, top: position.top }}
      role="menu"
      aria-label="Commit actions"
      onKeyDown={(event) => handleMenuKeyDown(event, onClose)}
      onClick={(event) => event.stopPropagation()}
    >
      {isWip ? (
        <>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onStageAllWip}
            title={onStageAllWip ? 'Stage all WIP files' : 'Open WIP detail panel to stage files'}
            onClick={() => {
              void onStageAllWip?.();
              onClose();
            }}
          >
            <Pencil size={14} />
            <span>Stage all files</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onOpenWipCommitComposer}
            title={onOpenWipCommitComposer ? 'Focus the WIP commit form' : 'Select the WIP row to commit changes'}
            onClick={() => {
              onOpenWipCommitComposer?.();
              onClose();
            }}
          >
            <GitCommit size={14} />
            <span>Commit changes</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onStashPush || isOperationBusy}
            onClick={() => {
              void onStashPush?.();
              onClose();
            }}
          >
            <Archive size={14} />
            <span>Stash all changes</span>
          </button>
        </>
      ) : isStash ? (
        <>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onStashApply || !stashSelector || isOperationBusy}
            onClick={() => {
              if (stashSelector) {
                void onStashApply?.({ selector: stashSelector, expectedSha: state.row.sha });
              }

              onClose();
            }}
          >
            <Archive size={14} />
            <span>Apply stash</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onStashPop || !stashSelector || isOperationBusy}
            onClick={() => {
              if (stashSelector) {
                void onStashPop?.({ selector: stashSelector, expectedSha: state.row.sha });
              }

              onClose();
            }}
          >
            <Archive size={14} />
            <span>Pop stash</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onStashDrop || !stashSelector || isOperationBusy}
            onClick={() => {
              if (stashSelector) {
                void onStashDrop?.({ selector: stashSelector, expectedSha: state.row.sha });
              }

              onClose();
            }}
          >
            <Trash2 size={14} />
            <span>Drop stash</span>
          </button>
          <ContextMenuSeparator />
          <button className="menu-row" type="button" role="menuitem" onClick={() => void copySha()}>
            <Copy size={14} />
            <span>Copy stash SHA</span>
          </button>
        </>
      ) : (
        <>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onCheckoutCommit || isOperationBusy}
            onClick={() => {
              void onCheckoutCommit?.(state.row.sha);
              onClose();
            }}
          >
            <GitBranch size={14} />
            <span>Checkout commit</span>
          </button>
          <ContextMenuSeparator />
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onCreateBranchAtCommit || isOperationBusy}
            onClick={() => {
              void onCreateBranchAtCommit?.(state.row.sha);
              onClose();
            }}
          >
            <GitBranchPlus size={14} />
            <span>Create branch here</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onCreateTagAtCommit || isOperationBusy}
            onClick={() => {
              void onCreateTagAtCommit?.(state.row.sha);
              onClose();
            }}
          >
            <Tag size={14} />
            <span>Create tag here and push</span>
          </button>
          <CreateSuggestedTagMenuItem
            suggestedTagName={suggestedTagName}
            isOperationBusy={isOperationBusy}
            onCreate={
              onCreateSuggestedTagAtCommit
                ? (name) => onCreateSuggestedTagAtCommit(state.row.sha, name)
                : undefined
            }
            onClose={onClose}
          />
          <ContextMenuSeparator />
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onMergeCommit || isOperationBusy}
            onClick={() => {
              void onMergeCommit?.(state.row.sha);
              onClose();
            }}
          >
            <GitMerge size={14} />
            <span>Merge into current</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onRebaseOntoCommit || isOperationBusy}
            onClick={() => {
              void onRebaseOntoCommit?.(state.row.sha);
              onClose();
            }}
          >
            <RefreshCw size={14} />
            <span>Rebase current onto here</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onInteractiveRebaseFromCommit || isOperationBusy}
            onClick={() => {
              void onInteractiveRebaseFromCommit?.(state.row.sha);
              onClose();
            }}
          >
            <Workflow size={14} />
            <span>Interactive rebase from here</span>
          </button>
          <ContextMenuSeparator />
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onCherryPickCommit || isOperationBusy}
            onClick={() => {
              void onCherryPickCommit?.(state.row.sha);
              onClose();
            }}
          >
            <Cherry size={14} />
            <span>Cherry-pick commit</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onRevertCommit || isOperationBusy}
            onClick={() => {
              void onRevertCommit?.(state.row.sha);
              onClose();
            }}
          >
            <Undo2 size={14} />
            <span>Revert commit</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!onResetToCommit || isOperationBusy}
            onClick={() => {
              void onResetToCommit?.(state.row.sha);
              onClose();
            }}
          >
            <RotateCcw size={14} />
            <span>Reset {currentBranchName ?? 'HEAD'} to this commit…</span>
          </button>
          <ContextMenuSeparator />
          <button className="menu-row" type="button" role="menuitem" onClick={() => void copySha()}>
            <Copy size={14} />
            <span>Copy commit SHA</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!branchName}
            title={branchName ? `Copy ${branchName}` : 'No branch points to this commit'}
            onClick={() => void copyBranchName()}
          >
            <GitBranch size={14} />
            <span>Copy branch name</span>
          </button>
          {remoteBranch && onDeleteRemoteBranch ? (
            <button
              className="menu-row"
              type="button"
              role="menuitem"
              disabled={isOperationBusy}
              onClick={() => {
                onDeleteRemoteBranch(remoteBranch);
                onClose();
              }}
            >
              <Trash2 size={14} />
              <span>Delete remote branch…</span>
            </button>
          ) : null}
        </>
      )}
    </ContextMenuSurface>
  );
}


function stashSelectorForRow(row: CommitGraphRow): string | undefined {
  return row.refs?.find((ref) => ref.kind === 'stash')?.label;
}
