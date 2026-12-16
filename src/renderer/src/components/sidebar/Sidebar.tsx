import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  EyeOff,
  FolderGit2,
  Focus,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Laptop,
  Loader2,
  MoreVertical,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  TreePine,
  X
} from 'lucide-react';

import { handleMenuKeyDown } from '@renderer/components/accessibility/menuKeyboard';
import { BranchContextMenuItems } from '@renderer/components/operations/BranchContextMenuItems';
import { CreateSuggestedTagMenuItem } from '@renderer/components/operations/CreateSuggestedTagMenuItem';
import { TagMenuItems } from '@renderer/components/operations/TagMenuItems';
import { ContextMenuSeparator, ContextMenuSurface } from '@renderer/components/ui/context-menu';
import { branchNameFromRemoteRef } from '@renderer/lib/gitRefs';
import {
  branchVisibilityModeForRef,
  isBranchVisibilityTargetActive,
  type BranchVisibilityMode,
  type BranchVisibilityState,
  type BranchVisibilityTarget
} from '@renderer/workspace/branchVisibility';
import type {
  GitBranchRef,
  GitHubPullRequestSummary,
  GitRemoteBranchRef,
  GitRemote,
  GitRepositoryOverview,
  GitStashEntry,
  GitStashRefInput,
  GitTagDeleteInput,
  GitTagRef,
  RemoteMachine,
  RemoteMachineRepository
} from '@shared/types';
import { MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, normalizeSidebarWidth } from '@shared/workspace';

import { MachineSidebarSections } from './MachineSidebarSections';
import { buildBranchTree, prioritizeWorktreeBranches, type BranchTreeNode } from './branchTree';
import { flyoutReturnFocusTarget, isFlyoutEscape } from './sidebarFlyout';

type SidebarProps = {
  repositoryOverview?: GitRepositoryOverview;
  isLoading: boolean;
  isRefreshing: boolean;
  errorMessage?: string;
  isCollapsed: boolean;
  isFlyout?: boolean;
  width: number;
  filterFocusSignal: number;
  onToggleCollapsed: () => void;
  onCloseFlyout?: () => void;
  pullRequestCount?: number;
  isPullRequestLoading: boolean;
  isPullRequestInboxActive: boolean;
  onTogglePullRequestInbox: () => void;
  onResize: (width: number) => void;
  onResizeCommit: (width: number) => void;
  onResizeReset: () => void;
  branchVisibility: BranchVisibilityState;
  onToggleBranchVisibility: (mode: BranchVisibilityMode, target: BranchVisibilityTarget) => void;
  onClearBranchVisibility: () => void;
  isOperationBusy: boolean;
  onAddRemote: () => void;
  onFetchRemote: (remote: GitRemote) => void;
  onEditRemote: (remote: GitRemote) => void;
  onRemoveRemote: (remote: GitRemote) => void;
  onCheckoutBranch: (name: string) => void;
  onCheckoutRemoteBranch: (name: string) => void;
  onCopyBranchName: (name: string) => void;
  onPullBranch: (name: string) => void;
  onResetBranchToUpstream: (name: string, upstream: string) => void;
  onPushBranch: (name: string) => void;
  onPushBranchWithTag: (branchName: string, tagName: string) => void;
  onSetBranchUpstream: (name: string) => void;
  onRenameBranch: (name: string) => void;
  onReviewBranch: (name: string, sha: string) => void;
  onViewPullRequest: (pullRequest: GitHubPullRequestSummary) => void;
  localPullRequestsByBranch: ReadonlyMap<string, GitHubPullRequestSummary>;
  remotePullRequestsByBranch: ReadonlyMap<string, GitHubPullRequestSummary>;
  onMergeBranch: (name: string) => void;
  onRebaseOntoBranch: (name: string) => void;
  onCreateTagAtCommit: (sha: string) => void;
  suggestedTagName?: string;
  onCreateSuggestedTagAtCommit: (sha: string, name: string) => Promise<boolean>;
  onDeleteBranch: (name: string) => void;
  onDeleteRemoteBranch: (branch: GitRemoteBranchRef) => void;
  tagPushRemote?: string;
  onPushTag: (name: string, remote: string) => void;
  onDeleteTag: (input: GitTagDeleteInput) => void;
  onStashApply: (input: GitStashRefInput) => void;
  onStashPop: (input: GitStashRefInput) => void;
  onStashDrop: (input: GitStashRefInput) => void;
  machines?: readonly RemoteMachine[];
  machineSnapshots?: readonly RemoteMachineRepository[];
  onSetMachineEnabled?: (machine: RemoteMachine, enabled: boolean) => void;
  onRevealCommit?: (sha: string) => void;
};

type SectionId = 'local' | 'remote' | 'worktrees' | 'stashes' | 'tags';

type SidebarContextMenuTarget =
  | {
      kind: 'local';
      branch: GitBranchRef;
    }
  | {
      kind: 'remote';
      branch: GitRemoteBranchRef;
    }
  | {
      kind: 'remote-config';
      remote: GitRemote;
    }
  | {
      kind: 'tag';
      tag: GitTagRef;
    }
  | {
      kind: 'stash';
      stash: GitStashEntry;
    }
  | {
      kind: 'folder';
      label: string;
      visibilityTarget: BranchVisibilityTarget;
    };

type SidebarContextMenuState = SidebarContextMenuTarget & {
  x: number;
  y: number;
};

type SidebarResizeState = {
  startX: number;
  startWidth: number;
  width: number;
};

const SECTIONS: Array<{ id: SectionId; title: string; icon: ReactNode }> = [
  { id: 'local', title: 'Local', icon: <Laptop size={14} /> },
  { id: 'remote', title: 'Remote', icon: <Cloud size={14} /> },
  { id: 'worktrees', title: 'Worktrees', icon: <FolderGit2 size={14} /> },
  { id: 'stashes', title: 'Stashes', icon: <Archive size={14} /> },
  { id: 'tags', title: 'Tags', icon: <Tag size={14} /> }
];

const COLLAPSED_SECTIONS: Array<{ id: SectionId; title: string; icon: ReactNode }> = [
  { id: 'local', title: 'Local branches', icon: <Laptop size={16} /> },
  { id: 'remote', title: 'Remote branches', icon: <Cloud size={16} /> },
  { id: 'worktrees', title: 'Worktrees', icon: <FolderGit2 size={16} /> },
  { id: 'stashes', title: 'Stashes', icon: <Archive size={16} /> },
  { id: 'tags', title: 'Tags', icon: <Tag size={16} /> }
];

const SIDEBAR_REF_PAGE_SIZE = 10;

function formatCollapsedCount(count: number): string {
  return count > 999 ? '999+' : String(count);
}

export function Sidebar({
  repositoryOverview,
  isLoading,
  isRefreshing,
  errorMessage,
  isCollapsed,
  isFlyout = false,
  width,
  filterFocusSignal,
  onToggleCollapsed,
  onCloseFlyout,
  pullRequestCount,
  isPullRequestLoading,
  isPullRequestInboxActive,
  onTogglePullRequestInbox,
  onResize,
  onResizeCommit,
  onResizeReset,
  branchVisibility,
  onToggleBranchVisibility,
  onClearBranchVisibility,
  isOperationBusy,
  onAddRemote,
  onFetchRemote,
  onEditRemote,
  onRemoveRemote,
  onCheckoutBranch,
  onCheckoutRemoteBranch,
  onCopyBranchName,
  onPullBranch,
  onResetBranchToUpstream,
  onPushBranch,
  onPushBranchWithTag,
  onSetBranchUpstream,
  onRenameBranch,
  onReviewBranch,
  onViewPullRequest,
  localPullRequestsByBranch,
  remotePullRequestsByBranch,
  onMergeBranch,
  onRebaseOntoBranch,
  onCreateTagAtCommit,
  suggestedTagName,
  onCreateSuggestedTagAtCommit,
  onDeleteBranch,
  onDeleteRemoteBranch,
  tagPushRemote,
  onPushTag,
  onDeleteTag,
  onStashApply,
  onStashPop,
  onStashDrop,
  machines,
  machineSnapshots,
  onSetMachineEnabled,
  onRevealCommit
}: SidebarProps): ReactElement {
  const resizeStateRef = useRef<SidebarResizeState | undefined>(undefined);
  const contextMenuReturnFocusRef = useRef<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState<Record<SectionId, boolean>>({
    local: true,
    remote: true,
    worktrees: false,
    stashes: false,
    tags: false
  });
  const [filter, setFilter] = useState('');
  const [contextMenu, setContextMenu] = useState<SidebarContextMenuState>();
  const [isResizing, setIsResizing] = useState(false);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const handledFilterFocusSignalRef = useRef(filterFocusSignal);
  const sidebarRef = useRef<HTMLElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const railToggleRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const pendingSectionRef = useRef<SectionId | undefined>(undefined);
  const railPointerFocusRef = useRef<Element | null>(null);
  const flyoutReturnFocusRef = useRef<Element | null>(null);
  const shouldRestoreFlyoutFocusRef = useRef(false);
  const hadDockedFocusRef = useRef(false);
  const counts = {
    local: repositoryOverview?.refs.localBranches.length ?? 0,
    remote: repositoryOverview?.refs.remoteBranches.length ?? 0,
    worktrees: repositoryOverview?.worktrees.length ?? 0,
    stashes: repositoryOverview?.stashes.length ?? 0,
    tags: repositoryOverview?.refs.tags.length ?? 0
  };
  const pullRequestLabel = isPullRequestLoading ? 'Pull request inbox, loading'
    : pullRequestCount === undefined ? 'Pull request inbox, unavailable'
      : `Pull request inbox, ${pullRequestCount} ${pullRequestCount === 1 ? 'item' : 'items'}`;
  const pullRequestTitle = isPullRequestLoading ? 'Pull requests: loading'
    : pullRequestCount === undefined ? 'Pull requests: unavailable' : `Pull requests: ${pullRequestCount}`;
  const viewingCount = counts.local + counts.remote + counts.tags;
  const visibilityFilterCount = branchVisibility.solo.length + branchVisibility.hidden.length;

  useLayoutEffect(() => {
    if (isFlyout) {
      flyoutReturnFocusRef.current ??= document.activeElement;
      closeButtonRef.current?.focus({ preventScroll: true });
      return;
    }

    if (shouldRestoreFlyoutFocusRef.current) {
      const target = flyoutReturnFocusTarget(flyoutReturnFocusRef.current, document.body, railToggleRef.current);
      (target as HTMLElement | null)?.focus({ preventScroll: true });
    }

    shouldRestoreFlyoutFocusRef.current = false;
    flyoutReturnFocusRef.current = null;
  }, [isFlyout]);

  useLayoutEffect(() => {
    if (isCollapsed) {
      // Hiding navigation must leave keyboard focus on its visible rail.
      if (hadDockedFocusRef.current && (
        document.activeElement === document.body || sidebarRef.current?.contains(document.activeElement)
      )) {
        railToggleRef.current?.focus({ preventScroll: true });
      }

      hadDockedFocusRef.current = false;
      return;
    }

    const sectionId = pendingSectionRef.current;
    pendingSectionRef.current = undefined;

    if (sectionId) {
      const section = treeRef.current?.querySelector(`[data-sidebar-section="${sectionId}"]`);
      section?.scrollIntoView({ block: 'start' });
      section?.querySelector<HTMLElement>('[role="treeitem"]')?.focus({ preventScroll: true });
    }
  }, [isCollapsed]);

  useEffect(() => {
    if (filterFocusSignal !== handledFilterFocusSignalRef.current && !isCollapsed) {
      handledFilterFocusSignalRef.current = filterFocusSignal;
      filterInputRef.current?.focus({ preventScroll: true });
    }
  }, [filterFocusSignal, isCollapsed]);

  useEffect(() => {
    if (!isFlyout) {
      return;
    }

    // Capture phase: Escape must reach the flyout before the graph or diff beneath it.
    function handleKeyDown(event: KeyboardEvent): void {
      if (isFlyoutEscape(event, Boolean(contextMenu))) {
        event.preventDefault();
        event.stopPropagation();
        shouldRestoreFlyoutFocusRef.current = true;
        onCloseFlyout?.();
      }
    }

    function handlePointerDown(event: PointerEvent): void {
      if (!sidebarRef.current?.contains(event.target as Node)) {
        hadDockedFocusRef.current = false;
        flyoutReturnFocusRef.current = null;
        setContextMenu(undefined);
        onCloseFlyout?.();
      }
    }

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [contextMenu, isFlyout, onCloseFlyout]);

  if (isCollapsed && contextMenu) setContextMenu(undefined);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu(undefined);
        contextMenuReturnFocusRef.current?.focus({ preventScroll: true });
      }
    }

    function handleClick(): void {
      setContextMenu(undefined);
    }

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('click', handleClick);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('click', handleClick);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!isResizing) {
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

      const nextWidth = normalizeSidebarWidth(state.startWidth + event.clientX - state.startX);
      state.width = nextWidth;
      onResize(nextWidth);
    }

    function stopResize(): void {
      const nextWidth = resizeStateRef.current?.width;
      resizeStateRef.current = undefined;
      setIsResizing(false);

      if (typeof nextWidth === 'number') {
        onResizeCommit(nextWidth);
      }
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
  }, [isResizing, onResize, onResizeCommit]);

  function handleRowContextMenu(event: MouseEvent<HTMLElement>, state: SidebarContextMenuTarget): void {
    event.preventDefault();
    contextMenuReturnFocusRef.current = event.currentTarget;
    setContextMenu({
      ...state,
      x: event.clientX,
      y: event.clientY
    });
  }

  function handleRemoteActions(event: MouseEvent<HTMLButtonElement>, remote: GitRemote): void {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    contextMenuReturnFocusRef.current = event.currentTarget;
    setContextMenu({
      kind: 'remote-config',
      remote,
      x: rect.right,
      y: rect.bottom
    });
  }

  function handleResizeStart(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    resizeStateRef.current = {
      startX: event.clientX,
      startWidth: width,
      width
    };
    setIsResizing(true);
  }

  function handleResizeNudge(delta: number): void {
    const nextWidth = normalizeSidebarWidth(width + delta);
    onResize(nextWidth);
    onResizeCommit(nextWidth);
  }

  function handleCollapseClick(): void {
    setContextMenu(undefined);
    if (isFlyout) {
      shouldRestoreFlyoutFocusRef.current = true;
      onCloseFlyout?.();
    } else {
      onToggleCollapsed();
    }
  }

  function openFromRail(sectionId?: SectionId, fromPointer = false): void {
    pendingSectionRef.current = sectionId;
    flyoutReturnFocusRef.current = fromPointer ? railPointerFocusRef.current : document.activeElement;
    railPointerFocusRef.current = null;
    onToggleCollapsed();
  }

  const renderCollapsedSection = (section: (typeof COLLAPSED_SECTIONS)[number]): ReactElement => {
    const count = counts[section.id];

    return (
      <button
        key={section.id}
        className="sidebar-collapsed-item"
        type="button"
        onClick={(event) => {
          setExpanded((value) => ({ ...value, [section.id]: true }));
          openFromRail(section.id, event.detail > 0);
        }}
        aria-label={`Expand sidebar to view ${section.title}, ${count} items`}
        title={`${section.title}: ${count}`}
      >
        {section.icon}
        <span>{formatCollapsedCount(count)}</span>
      </button>
    );
  };

  const visibilitySummary = [
    branchVisibility.solo.length > 0 ? `${branchVisibility.solo.length} solo` : undefined,
    branchVisibility.hidden.length > 0 ? `${branchVisibility.hidden.length} hidden` : undefined
  ].filter(Boolean).join(', ');

  const rail = (
    <aside
      className="workspace-sidebar workspace-sidebar--collapsed"
      aria-label="Repository navigation"
      onPointerDownCapture={() => {
        // Pressing a rail control moves focus here, so remember the canvas first.
        railPointerFocusRef.current = document.activeElement;
      }}
    >
      <button
        ref={railToggleRef}
        className="sidebar-collapsed-toggle"
        type="button"
        onClick={(event) => openFromRail(undefined, event.detail > 0)}
        aria-label="Expand sidebar"
        title="Expand sidebar"
      >
        <PanelLeftOpen size={16} aria-hidden="true" />
      </button>
      <div className="sidebar-collapsed-items">
        {visibilityFilterCount > 0 ? (
          <button
            className="sidebar-collapsed-item"
            type="button"
            data-active="true"
            onClick={(event) => openFromRail(undefined, event.detail > 0)}
            aria-label={`${visibilitySummary}, open repository sidebar`}
            title={`Branch filters: ${visibilitySummary}`}
          >
            {branchVisibility.solo.length > 0 ? <Focus size={16} /> : <EyeOff size={16} />}
            <span>{formatCollapsedCount(visibilityFilterCount)}</span>
          </button>
        ) : null}
        <button
          className="sidebar-collapsed-item"
          type="button"
          data-active={isPullRequestInboxActive}
          onClick={onTogglePullRequestInbox}
          aria-label={pullRequestLabel}
          title={pullRequestTitle}
          aria-busy={isPullRequestLoading}
        >
          {isPullRequestLoading ? <Loader2 size={16} className="animate-spin" /> : <GitPullRequest size={16} />}
          <span>{isPullRequestLoading || pullRequestCount === undefined ? '\u00a0' : formatCollapsedCount(pullRequestCount)}</span>
        </button>
        {COLLAPSED_SECTIONS.map(renderCollapsedSection)}
      </div>
    </aside>
  );

  return (
    <>
      {isCollapsed ? rail : null}
      <div className={isCollapsed ? 'hidden' : isFlyout ? 'workspace-sidebar-flyout-slot' : 'contents'}>
        <aside
          ref={sidebarRef}
          className="workspace-sidebar relative flex shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)]"
          style={{ width: normalizeSidebarWidth(width) }}
          aria-label="Repository navigation"
          aria-busy={isLoading || isRefreshing}
          onFocus={() => {
            hadDockedFocusRef.current = true;
          }}
          onBlur={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) {
              hadDockedFocusRef.current = false;
            }
          }}
        >
          {isFlyout || isCollapsed ? null : (
            <SidebarResizeHandle
              value={width}
              isActive={isResizing}
              onPointerDown={handleResizeStart}
              onNudge={handleResizeNudge}
              onReset={onResizeReset}
            />
          )}
          <div className="border-b border-[var(--border)] px-3 pb-2 pt-2">
            <div className="flex items-center gap-2">
              <button ref={closeButtonRef} className="icon-btn h-7 w-7" type="button" onClick={handleCollapseClick} aria-label="Collapse sidebar">
                <PanelLeftClose size={14} />
              </button>
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--text-1)]">Repository</span>
              {visibilityFilterCount > 0 ? (
                <button
                  className="side-visibility-summary"
                  type="button"
                  aria-label="Clear branch visibility filters"
                  title="Clear all Solo and Hide filters"
                  onClick={onClearBranchVisibility}
                >
                  {branchVisibility.solo.length > 0 ? `${branchVisibility.solo.length} solo` : null}
                  {branchVisibility.solo.length > 0 && branchVisibility.hidden.length > 0 ? ' · ' : null}
                  {branchVisibility.hidden.length > 0 ? `${branchVisibility.hidden.length} hidden` : null}
                  <X size={11} aria-hidden="true" />
                </button>
              ) : isRefreshing ? (
                <span className="flex items-center gap-1 text-[11px] text-[var(--text-3)]">
                  <Loader2 size={11} className="animate-spin" />
                  Refreshing
                </span>
              ) : null}
              <span className="shrink-0 text-[11px] text-[var(--text-3)]" title="Local branches, remote branches, and tags">
                {viewingCount} {viewingCount === 1 ? 'ref' : 'refs'}
              </span>
            </div>
            <div className="relative mt-1.5 min-w-0 flex-1">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
              <input
                ref={filterInputRef}
                className="form-input form-input--compact form-input--with-icon"
                placeholder="Filter (⌘⌥F)"
                aria-label="Filter repository references"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
            </div>
          </div>

          <div ref={treeRef} className="sidebar-tree min-h-0 flex-1 overflow-y-auto" role="tree" aria-label="Pull requests, branches, worktrees, stashes, and tags">
            <button
              className="sidebar-pr-destination"
              aria-label={pullRequestLabel}
              title={pullRequestTitle}
              aria-busy={isPullRequestLoading}
              type="button"
              role="treeitem"
              aria-selected={isPullRequestInboxActive}
              data-active={isPullRequestInboxActive}
              onClick={onTogglePullRequestInbox}
            >
              <GitPullRequest size={14} />
              <span className="min-w-0 flex-1 text-left">Pull requests</span>
              {isPullRequestLoading ? (
                <Loader2 size={12} className="animate-spin text-[var(--text-3)]" />
              ) : pullRequestCount !== undefined ? (
                <span className="pr-count-badge">{pullRequestCount}</span>
              ) : null}
            </button>
            {SECTIONS.map((section) => {
              const isExpanded = expanded[section.id];
              const sectionCount = counts[section.id as keyof typeof counts];

              return (
                <section key={section.id} className="sidebar-section m-0" role="group" data-sidebar-section={section.id}>
                  <div className="side-section-header">
                    <button
                      className={`side-section${section.id === 'remote' ? ' side-section--with-action' : ''}`}
                      type="button"
                      role="treeitem"
                      aria-expanded={isExpanded}
                      aria-level={1}
                      onClick={() => setExpanded((value) => ({ ...value, [section.id]: !value[section.id] }))}
                      onKeyDown={handleSidebarTreeKeyDown}
                    >
                      {isExpanded ? (
                        <ChevronDown size={13} className="shrink-0 text-[var(--text-3)]" />
                      ) : (
                        <ChevronRight size={13} className="shrink-0 text-[var(--text-3)]" />
                      )}
                      <span className="shrink-0 text-[var(--text-3)]">{section.icon}</span>
                      <span className="min-w-0 flex-1 truncate text-left">{section.title}</span>
                      {typeof sectionCount === 'number' ? (
                        <span className="shrink-0 text-[11px] font-normal text-[var(--text-3)]">{sectionCount}</span>
                      ) : null}
                    </button>
                    {section.id === 'remote' ? (
                      <button
                        className="side-section-action"
                        type="button"
                        aria-label="Add remote"
                        title="Add remote"
                        disabled={isOperationBusy || !repositoryOverview}
                        onClick={(event) => {
                          event.stopPropagation();
                          onAddRemote();
                        }}
                      >
                        <Plus size={14} />
                      </button>
                    ) : null}
                  </div>
                  {isExpanded ? (
                    <SectionRows
                      key={`${repositoryOverview?.repoPath ?? 'empty'}:${section.id}`}
                      sectionId={section.id}
                      repositoryOverview={repositoryOverview}
                      filter={filter}
                      isLoading={isLoading}
                      isOperationBusy={isOperationBusy}
                      errorMessage={errorMessage}
                      onContextMenu={handleRowContextMenu}
                      onCheckoutBranch={onCheckoutBranch}
                      onCheckoutRemoteBranch={onCheckoutRemoteBranch}
                      onRemoteActions={handleRemoteActions}
                      branchVisibility={branchVisibility}
                    />
                  ) : null}
                </section>
              );
            })}
            {machines?.length && onSetMachineEnabled && onRevealCommit ? (
              <MachineSidebarSections
                machines={machines}
                snapshots={machineSnapshots ?? []}
                filter={filter}
                onSetMachineEnabled={onSetMachineEnabled}
                onRevealCommit={onRevealCommit}
                onTreeKeyDown={handleSidebarTreeKeyDown}
              />
            ) : null}
          </div>

          {contextMenu ? (
            <SidebarContextMenu
              state={contextMenu}
              isOperationBusy={isOperationBusy}
              currentBranchName={
                repositoryOverview?.status.branch.isDetached
                  ? undefined
                  : repositoryOverview?.status.branch.head
              }
              canSetBranchUpstream={Boolean(repositoryOverview?.refs.remoteBranches.length)}
              onClose={() => {
                setContextMenu(undefined);
                contextMenuReturnFocusRef.current?.focus({ preventScroll: true });
              }}
              onCheckoutBranch={onCheckoutBranch}
              onCheckoutRemoteBranch={onCheckoutRemoteBranch}
              onCopyBranchName={onCopyBranchName}
              onPullBranch={onPullBranch}
              onResetBranchToUpstream={onResetBranchToUpstream}
              onPushBranch={onPushBranch}
              onPushBranchWithTag={onPushBranchWithTag}
              onSetBranchUpstream={onSetBranchUpstream}
              onRenameBranch={onRenameBranch}
              onReviewBranch={onReviewBranch}
              onViewPullRequest={onViewPullRequest}
              localPullRequestsByBranch={localPullRequestsByBranch}
              remotePullRequestsByBranch={remotePullRequestsByBranch}
              onMergeBranch={onMergeBranch}
              onRebaseOntoBranch={onRebaseOntoBranch}
              onCreateTagAtCommit={onCreateTagAtCommit}
              suggestedTagName={suggestedTagName}
              onCreateSuggestedTagAtCommit={onCreateSuggestedTagAtCommit}
              onDeleteBranch={onDeleteBranch}
              onDeleteRemoteBranch={onDeleteRemoteBranch}
              onFetchRemote={onFetchRemote}
              onEditRemote={onEditRemote}
              onRemoveRemote={onRemoveRemote}
              tagPushRemote={tagPushRemote}
              onPushTag={onPushTag}
              onDeleteTag={onDeleteTag}
              onStashApply={onStashApply}
              onStashPop={onStashPop}
              onStashDrop={onStashDrop}
              branchVisibility={branchVisibility}
              onToggleBranchVisibility={onToggleBranchVisibility}
            />
          ) : null}
        </aside>
      </div>
    </>
  );
}

function SidebarResizeHandle({
  value,
  isActive,
  onPointerDown,
  onNudge,
  onReset
}: {
  value: number;
  isActive: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onNudge: (delta: number) => void;
  onReset: () => void;
}): ReactElement {
  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const step = event.shiftKey ? 48 : 16;

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onNudge(-step);
      return;
    }

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      onNudge(step);
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      onNudge(MIN_SIDEBAR_WIDTH - value);
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      onNudge(MAX_SIDEBAR_WIDTH - value);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onReset();
    }
  }

  return (
    <div
      className="sidebar-resizer"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={MIN_SIDEBAR_WIDTH}
      aria-valuemax={MAX_SIDEBAR_WIDTH}
      aria-valuenow={Math.round(value)}
      data-active={isActive ? 'true' : undefined}
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onReset();
      }}
      onKeyDown={handleKeyDown}
    />
  );
}

type SectionRowsProps = {
  sectionId: SectionId;
  repositoryOverview?: GitRepositoryOverview;
  filter: string;
  isLoading: boolean;
  isOperationBusy: boolean;
  errorMessage?: string;
  onContextMenu: (event: MouseEvent<HTMLElement>, state: SidebarContextMenuTarget) => void;
  onCheckoutBranch: (name: string) => void;
  onCheckoutRemoteBranch: (name: string) => void;
  onRemoteActions: (event: MouseEvent<HTMLButtonElement>, remote: GitRemote) => void;
  branchVisibility: BranchVisibilityState;
};

function SectionRows({
  sectionId,
  repositoryOverview,
  filter,
  isLoading,
  isOperationBusy,
  errorMessage,
  onContextMenu,
  onCheckoutBranch,
  onCheckoutRemoteBranch,
  onRemoteActions,
  branchVisibility
}: SectionRowsProps): ReactElement {
  if (errorMessage) {
    return <EmptySection label="Could not load Git data." />;
  }

  if (isLoading) {
    return <EmptySection label="Loading refs…" />;
  }

  if (!repositoryOverview) {
    return <EmptySection label="Open a repository to load refs." />;
  }

  const normalizedFilter = filter.trim().toLowerCase();

  if (sectionId === 'local') {
    const linkedWorktreeBranches = new Set(
      repositoryOverview.worktrees.flatMap((worktree) => worktree.branch ? [worktree.branch] : [])
    );
    const rows = prioritizeWorktreeBranches(
      repositoryOverview.refs.localBranches.filter((branch) => matchesFilter(branch.name, normalizedFilter)),
      (branch) => branch.name,
      (branch) => branch.current,
      linkedWorktreeBranches
    );

    return rows.length > 0 ? (
      <div className="py-1">
        <BranchTreeRows
          items={rows}
          getName={(branch) => branch.name}
          scope="local"
          isFiltering={normalizedFilter.length > 0}
          branchVisibility={branchVisibility}
          onFolderContextMenu={onContextMenu}
          renderBranch={(branch, label, depth) => (
            <SidebarRow
              key={branch.fullName}
              icon={linkedWorktreeBranches.has(branch.name) ? <TreePine size={12} /> : undefined}
              label={label}
              meta={formatAheadBehind(branch.ahead, branch.behind)}
              visibilityMode={branchVisibilityModeForRef(branchVisibility, 'local', branch.name)}
              depth={depth}
              isActive={branch.current}
              isActionDisabled={branch.current || isOperationBusy}
              title={isOperationBusy && !branch.current ? 'A Git operation is running' : `${branch.name}${describeAheadBehind(branch.ahead, branch.behind)}`}
              onContextMenu={(event) => onContextMenu(event, { kind: 'local', branch })}
              onDoubleClick={() => {
                if (!branch.current) {
                  onCheckoutBranch(branch.name);
                }
              }}
            />
          )}
        />
      </div>
    ) : (
      <EmptySection label="No local branches." />
    );
  }

  if (sectionId === 'remote') {
    return (
      <RemoteSectionRows
        remotes={repositoryOverview.remotes}
        branches={repositoryOverview.refs.remoteBranches}
        normalizedFilter={normalizedFilter}
        isOperationBusy={isOperationBusy}
        onContextMenu={onContextMenu}
        onRemoteActions={onRemoteActions}
        onCheckoutRemoteBranch={onCheckoutRemoteBranch}
        branchVisibility={branchVisibility}
      />
    );
  }

  if (sectionId === 'worktrees') {
    const rows = repositoryOverview.worktrees.filter((worktree) =>
      matchesFilter(`${worktree.branch ?? worktree.path} ${worktree.path}`, normalizedFilter)
    );
    return rows.length > 0 ? (
      <div className="py-1">
        {rows.map((worktree) => (
          <SidebarRow
            key={worktree.path}
            icon={<FolderGit2 size={12} />}
            label={worktree.branch ?? worktree.path}
            meta={worktree.current ? 'current' : worktree.detached ? 'detached' : undefined}
            isActive={worktree.current}
            title={worktree.path}
          />
        ))}
      </div>
    ) : (
      <EmptySection label="No worktrees." />
    );
  }

  if (sectionId === 'stashes') {
    const rows = repositoryOverview.stashes.filter((stash) =>
      matchesFilter(`${stash.selector} ${stash.subject}`, normalizedFilter)
    );

    return rows.length > 0 ? (
      <div className="py-1">
        {rows.map((stash) => (
          <SidebarRow
            key={stash.selector}
            icon={<Archive size={12} />}
            label={formatStashSubject(stash.subject)}
            meta={stash.selector}
            title={`${stash.selector} ${stash.subject}`}
            onContextMenu={(event) => onContextMenu(event, { kind: 'stash', stash })}
          />
        ))}
      </div>
    ) : (
      <EmptySection label="No stashes." />
    );
  }

  if (sectionId !== 'tags') {
    return <EmptySection label="Not available in the local build." />;
  }

  const rows = repositoryOverview.refs.tags.filter((tag) => matchesFilter(tag.name, normalizedFilter));
  return (
    <PaginatedRefRows
      items={rows}
      renderItems={(tags) => (
        <>
          {tags.map((tag) => (
            <SidebarRow
              key={tag.fullName}
              icon={<Tag size={12} />}
              label={tag.name}
              meta={tag.sha.slice(0, 7)}
              metaKind="hash"
              onContextMenu={(event) => onContextMenu(event, { kind: 'tag', tag })}
            />
          ))}
        </>
      )}
      emptyLabel="No tags."
      itemLabel="tags"
      isFiltering={normalizedFilter.length > 0}
    />
  );
}

function RemoteSectionRows({
  remotes,
  branches,
  normalizedFilter,
  isOperationBusy,
  onContextMenu,
  onRemoteActions,
  onCheckoutRemoteBranch,
  branchVisibility
}: {
  remotes: readonly GitRemote[];
  branches: readonly GitRemoteBranchRef[];
  normalizedFilter: string;
  isOperationBusy: boolean;
  onContextMenu: (event: MouseEvent<HTMLElement>, state: SidebarContextMenuTarget) => void;
  onRemoteActions: (event: MouseEvent<HTMLButtonElement>, remote: GitRemote) => void;
  onCheckoutRemoteBranch: (name: string) => void;
  branchVisibility: BranchVisibilityState;
}): ReactElement {
  const [collapsedRemotes, setCollapsedRemotes] = useState<ReadonlySet<string>>(() => new Set());
  const branchesByRemote = useMemo(() => {
    const remoteNames = remotes.map((remote) => remote.name).sort((left, right) => right.length - left.length);
    const grouped = new Map<string, GitRemoteBranchRef[]>();

    for (const branch of branches) {
      const configuredRemote = remoteNames.find((name) => branch.name.startsWith(`${name}/`));

      if (!configuredRemote) {
        continue;
      }

      const remoteBranches = grouped.get(configuredRemote) ?? [];
      remoteBranches.push(branch);
      grouped.set(configuredRemote, remoteBranches);
    }

    return grouped;
  }, [remotes, branches]);

  const visibleRemotes = useMemo(() => remotes.filter((remote) => {
    if (!normalizedFilter) {
      return true;
    }

    const remoteText = `${remote.name} ${remote.fetchUrl ?? ''} ${remote.pushUrl ?? ''}`;
    return (
      matchesFilter(remoteText, normalizedFilter) ||
      (branchesByRemote.get(remote.name) ?? []).some((branch) => matchesFilter(branch.name, normalizedFilter))
    );
  }), [remotes, normalizedFilter, branchesByRemote]);

  if (visibleRemotes.length === 0) {
    return <EmptySection label={remotes.length === 0 ? 'No remotes.' : 'No matching remotes.'} />;
  }

  return (
    <div className="py-1">
      {visibleRemotes.map((remote) => {
        const isExpanded = normalizedFilter.length > 0 || !collapsedRemotes.has(remote.name);
        const remoteBranches = (branchesByRemote.get(remote.name) ?? []).filter(
          (branch) =>
            !normalizedFilter ||
            matchesFilter(branch.name, normalizedFilter) ||
            matchesFilter(remote.name, normalizedFilter)
        );

        return (
          <div key={remote.name} role="group" aria-label={`${remote.name} remote`}>
            <div className="side-remote-row-wrap">
              <button
                className="side-remote-row"
                type="button"
                role="treeitem"
                aria-level={2}
                aria-expanded={isExpanded}
                title={remote.fetchUrl ?? remote.name}
                onContextMenu={(event) => onContextMenu(event, { kind: 'remote-config', remote })}
                onClick={() => {
                  setCollapsedRemotes((current) => {
                    const next = new Set(current);
                    if (next.has(remote.name)) {
                      next.delete(remote.name);
                    } else {
                      next.add(remote.name);
                    }
                    return next;
                  });
                }}
                onKeyDown={handleSidebarTreeKeyDown}
              >
                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <Cloud size={13} />
                <span>{remote.name}</span>
              </button>
              <button
                className="side-remote-actions"
                type="button"
                aria-label={`Actions for remote ${remote.name}`}
                title="Remote actions"
                disabled={isOperationBusy}
                onClick={(event) => onRemoteActions(event, remote)}
              >
                <MoreVertical size={14} />
              </button>
            </div>
            {isExpanded ? (
              remoteBranches.length > 0 ? (
                <PaginatedRefRows
                  items={remoteBranches}
                  renderItems={(visibleBranches) => (
                    <BranchTreeRows
                      items={visibleBranches}
                      getName={(branch) => remoteBranchDisplayName(branch.name, remote.name)}
                      scope="remote"
                      folderPathPrefix={remote.name}
                      isFiltering={normalizedFilter.length > 0}
                      depthOffset={1}
                      branchVisibility={branchVisibility}
                      onFolderContextMenu={onContextMenu}
                      renderBranch={(branch, label, depth) => (
                        <SidebarRow
                          key={branch.fullName}
                          className="side-row--remote-branch"
                          label={label}
                          meta={branch.sha.slice(0, 7)}
                          metaKind="hash"
                          visibilityMode={branchVisibilityModeForRef(branchVisibility, 'remote', branch.name)}
                          depth={depth}
                          isActionDisabled={isOperationBusy}
                          title={isOperationBusy ? 'A Git operation is running' : branch.name}
                          onContextMenu={(event) => onContextMenu(event, { kind: 'remote', branch })}
                          onDoubleClick={() => onCheckoutRemoteBranch(branch.name)}
                        />
                      )}
                    />
                  )}
                  emptyLabel="No remote branches."
                  itemLabel={`${remote.name} remote branches`}
                  isFiltering={normalizedFilter.length > 0}
                />
              ) : normalizedFilter ? null : (
                <div className="side-remote-empty">No remote branches.</div>
              )
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function remoteBranchDisplayName(branchName: string, remoteName: string): string {
  const prefix = `${remoteName}/`;
  return branchName.startsWith(prefix) ? branchName.slice(prefix.length) : branchNameFromRemoteRef(branchName);
}

function PaginatedRefRows<Item>({
  items,
  renderItems,
  emptyLabel,
  itemLabel,
  isFiltering
}: {
  items: readonly Item[];
  renderItems: (items: readonly Item[]) => ReactNode;
  emptyLabel: string;
  itemLabel: string;
  isFiltering: boolean;
}): ReactElement {
  const [visibleCount, setVisibleCount] = useState(SIDEBAR_REF_PAGE_SIZE);

  if (items.length === 0) {
    return <EmptySection label={emptyLabel} />;
  }

  const visibleItems = isFiltering ? items : items.slice(0, visibleCount);
  const remainingCount = items.length - visibleItems.length;
  const nextPageSize = Math.min(SIDEBAR_REF_PAGE_SIZE, remainingCount);
  const canShowLess = !isFiltering && visibleItems.length > SIDEBAR_REF_PAGE_SIZE;
  const hasDisplayControls = canShowLess || remainingCount > 0;

  return (
    <div className="py-1">
      {renderItems(visibleItems)}
      {hasDisplayControls ? (
        <div className="side-ref-controls" role="group" aria-label={`${itemLabel} display controls`}>
          {canShowLess ? (
            <button
              className="side-ref-action"
              type="button"
              role="treeitem"
              aria-level={2}
              aria-label={`Show only the first ${SIDEBAR_REF_PAGE_SIZE} ${itemLabel}`}
              onClick={() => setVisibleCount(SIDEBAR_REF_PAGE_SIZE)}
              onKeyDown={handleSidebarTreeKeyDown}
            >
              Show less
            </button>
          ) : null}
          {remainingCount > 0 ? (
            <button
              className="side-ref-action"
              type="button"
              role="treeitem"
              aria-level={2}
              aria-label={`Show ${nextPageSize} more ${itemLabel}`}
              onClick={() => setVisibleCount((count) => Math.min(count + SIDEBAR_REF_PAGE_SIZE, items.length))}
              onKeyDown={handleSidebarTreeKeyDown}
            >
              Show more
            </button>
          ) : null}
          {remainingCount > SIDEBAR_REF_PAGE_SIZE ? (
            <button
              className="side-ref-action"
              type="button"
              role="treeitem"
              aria-level={2}
              aria-label={`Show all ${items.length} ${itemLabel}`}
              onClick={() => setVisibleCount(items.length)}
              onKeyDown={handleSidebarTreeKeyDown}
            >
              Show all
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function BranchTreeRows<Item>({
  items,
  getName,
  scope,
  folderPathPrefix,
  isFiltering,
  depthOffset = 0,
  branchVisibility,
  onFolderContextMenu,
  renderBranch
}: {
  items: readonly Item[];
  getName: (item: Item) => string;
  scope: BranchVisibilityTarget['scope'];
  folderPathPrefix?: string;
  isFiltering: boolean;
  depthOffset?: number;
  branchVisibility: BranchVisibilityState;
  onFolderContextMenu: (event: MouseEvent<HTMLElement>, state: SidebarContextMenuTarget) => void;
  renderBranch: (item: Item, label: string, depth: number) => ReactElement;
}): ReactElement {
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const nodes = useMemo(() => buildBranchTree(items, getName), [items, getName]);

  function toggleFolder(path: string): void {
    setCollapsedFolders((folders) => {
      const nextFolders = new Set(folders);

      if (nextFolders.has(path)) {
        nextFolders.delete(path);
      } else {
        nextFolders.add(path);
      }

      return nextFolders;
    });
  }

  function renderNodes(branchNodes: readonly BranchTreeNode<Item>[], depth: number): ReactNode {
    return branchNodes.map((node) => {
      if (node.kind === 'branch') {
        return renderBranch(node.item, node.name, depth);
      }

      const isExpanded = isFiltering || !collapsedFolders.has(node.path);
      const visibilityPath = folderPathPrefix ? `${folderPathPrefix}/${node.path}` : node.path;
      const visibilityTarget: BranchVisibilityTarget = {
        scope,
        kind: 'folder',
        path: visibilityPath
      };
      const visibilityMode = branchVisibilityModeForRef(
        branchVisibility,
        scope,
        `${visibilityPath}/__folder_descendant__`
      );

      return (
        <div key={node.path} role="none">
          <button
            className="side-folder-row"
            style={{ paddingLeft: 34 + depth * 18 }}
            type="button"
            role="treeitem"
            aria-level={depth + 2}
            aria-expanded={isExpanded}
            title={node.path}
            onContextMenu={(event) => onFolderContextMenu(event, {
              kind: 'folder',
              label: visibilityPath,
              visibilityTarget
            })}
            onClick={() => toggleFolder(node.path)}
            onKeyDown={handleSidebarTreeKeyDown}
          >
            {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span className="side-row-label">{node.name}</span>
            <BranchVisibilityIcon mode={visibilityMode} />
          </button>
          {isExpanded ? <div role="group">{renderNodes(node.children, depth + 1)}</div> : null}
        </div>
      );
    });
  }

  return <>{renderNodes(nodes, depthOffset)}</>;
}

function SidebarRow({
  className,
  ariaLevel,
  icon,
  label,
  meta,
  metaKind,
  visibilityMode,
  depth = 0,
  isActive = false,
  isActionDisabled = false,
  title,
  onContextMenu,
  onDoubleClick
}: {
  className?: string;
  ariaLevel?: number;
  icon?: ReactNode;
  label: string;
  meta?: string;
  metaKind?: 'hash';
  visibilityMode?: BranchVisibilityMode;
  depth?: number;
  isActive?: boolean;
  isActionDisabled?: boolean;
  title?: string;
  onContextMenu?: (event: MouseEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
}): ReactElement {
  const leadingIcon = isActive ? <Check size={12} /> : icon;

  return (
    <div
      className={`side-row${className ? ` ${className}` : ''}`}
      style={{ paddingLeft: 34 + depth * 18 }}
      data-active={isActive}
      title={metaKind === 'hash' ? `${title ?? label} · ${meta}` : title ?? label}
      role="treeitem"
      aria-level={ariaLevel ?? depth + 2}
      aria-current={isActive ? 'page' : undefined}
      aria-disabled={isActionDisabled || undefined}
      tabIndex={isActive ? 0 : -1}
      onContextMenu={onContextMenu}
      onDoubleClick={isActionDisabled ? undefined : onDoubleClick}
      onKeyDown={(event) => {
        handleSidebarTreeKeyDown(event);

        if ((event.key === 'Enter' || event.key === ' ') && onDoubleClick && !isActionDisabled) {
          event.preventDefault();
          onDoubleClick();
          return;
        }

        if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && onContextMenu) {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(
            new globalThis.MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: rect.left + Math.min(24, rect.width / 2),
              clientY: rect.top + rect.height / 2
            })
          );
        }
      }}
    >
      {leadingIcon ? <span className="side-row-icon">{leadingIcon}</span> : null}
      <span className="side-row-label">{label}</span>
      <BranchVisibilityIcon mode={visibilityMode} />
      {meta ? <span className="side-row-meta" data-kind={metaKind}>{meta}</span> : null}
    </div>
  );
}

function BranchVisibilityIcon({ mode }: { mode?: BranchVisibilityMode }): ReactElement | null {
  if (!mode) {
    return null;
  }

  return (
    <span
      className="side-visibility-icon"
      data-mode={mode}
      title={mode === 'solo' ? 'Soloed in graph' : 'Hidden from graph'}
      aria-label={mode === 'solo' ? 'Soloed in graph' : 'Hidden from graph'}
    >
      {mode === 'solo' ? <Focus size={12} aria-hidden="true" /> : <EyeOff size={12} aria-hidden="true" />}
    </span>
  );
}

function handleSidebarTreeKeyDown(event: ReactKeyboardEvent<HTMLElement>): void {
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  ) {
    return;
  }

  const tree = event.currentTarget.closest('[role="tree"]');

  if (!tree) {
    return;
  }

  const items = Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter(
    (item) => item.offsetParent !== null
  );
  const currentIndex = items.indexOf(event.currentTarget);
  let nextIndex: number;

  if (event.key === 'ArrowDown') {
    nextIndex = Math.min(items.length - 1, currentIndex + 1);
  } else if (event.key === 'ArrowUp') {
    nextIndex = Math.max(0, currentIndex - 1);
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else {
    nextIndex = items.length - 1;
  }

  if (nextIndex === currentIndex) {
    return;
  }

  event.preventDefault();
  items[nextIndex]?.focus();
}

function SidebarContextMenu({
  state,
  isOperationBusy,
  currentBranchName,
  canSetBranchUpstream,
  onClose,
  onCheckoutBranch,
  onCheckoutRemoteBranch,
  onCopyBranchName,
  onPullBranch,
  onResetBranchToUpstream,
  onPushBranch,
  onPushBranchWithTag,
  onSetBranchUpstream,
  onRenameBranch,
  onReviewBranch,
  onViewPullRequest,
  localPullRequestsByBranch,
  remotePullRequestsByBranch,
  onMergeBranch,
  onRebaseOntoBranch,
  onCreateTagAtCommit,
  suggestedTagName,
  onCreateSuggestedTagAtCommit,
  onDeleteBranch,
  onDeleteRemoteBranch,
  onFetchRemote,
  onEditRemote,
  onRemoveRemote,
  tagPushRemote,
  onPushTag,
  onDeleteTag,
  onStashApply,
  onStashPop,
  onStashDrop,
  branchVisibility,
  onToggleBranchVisibility
}: {
  state: SidebarContextMenuState;
  isOperationBusy: boolean;
  currentBranchName?: string;
  canSetBranchUpstream: boolean;
  onClose: () => void;
  onCheckoutBranch: (name: string) => void;
  onCheckoutRemoteBranch: (name: string) => void;
  onCopyBranchName: (name: string) => void;
  onPullBranch: (name: string) => void;
  onResetBranchToUpstream: (name: string, upstream: string) => void;
  onPushBranch: (name: string) => void;
  onPushBranchWithTag: (branchName: string, tagName: string) => void;
  onSetBranchUpstream: (name: string) => void;
  onRenameBranch: (name: string) => void;
  onReviewBranch: (name: string, sha: string) => void;
  onViewPullRequest: (pullRequest: GitHubPullRequestSummary) => void;
  localPullRequestsByBranch: ReadonlyMap<string, GitHubPullRequestSummary>;
  remotePullRequestsByBranch: ReadonlyMap<string, GitHubPullRequestSummary>;
  onMergeBranch: (name: string) => void;
  onRebaseOntoBranch: (name: string) => void;
  onCreateTagAtCommit: (sha: string) => void;
  suggestedTagName?: string;
  onCreateSuggestedTagAtCommit: (sha: string, name: string) => Promise<boolean>;
  onDeleteBranch: (name: string) => void;
  onDeleteRemoteBranch: (branch: GitRemoteBranchRef) => void;
  onFetchRemote: (remote: GitRemote) => void;
  onEditRemote: (remote: GitRemote) => void;
  onRemoveRemote: (remote: GitRemote) => void;
  tagPushRemote?: string;
  onPushTag: (name: string, remote: string) => void;
  onDeleteTag: (input: GitTagDeleteInput) => void;
  onStashApply: (input: GitStashRefInput) => void;
  onStashPop: (input: GitStashRefInput) => void;
  onStashDrop: (input: GitStashRefInput) => void;
  branchVisibility: BranchVisibilityState;
  onToggleBranchVisibility: (mode: BranchVisibilityMode, target: BranchVisibilityTarget) => void;
}): ReactElement {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: state.x, top: state.y });
  const branchName =
    state.kind === 'local'
      ? state.branch.name
      : state.kind === 'remote'
        ? branchNameFromRemoteRef(state.branch.name)
        : undefined;
  const pullRequest =
    state.kind === 'local'
      ? localPullRequestsByBranch.get(state.branch.name)
      : state.kind === 'remote'
        ? remotePullRequestsByBranch.get(state.branch.name)
        : undefined;
  const canIntegrateBranch =
    Boolean(currentBranchName) &&
    Boolean(branchName) &&
    (state.kind === 'remote' || branchName !== currentBranchName);
  const visibilityTarget: BranchVisibilityTarget | undefined =
    state.kind === 'local'
      ? { scope: 'local', kind: 'branch', path: state.branch.name }
      : state.kind === 'remote'
        ? { scope: 'remote', kind: 'branch', path: state.branch.name }
        : state.kind === 'folder'
          ? state.visibilityTarget
          : undefined;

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
      aria-label="Reference actions"
      onKeyDown={(event) => handleMenuKeyDown(event, onClose)}
      onClick={(event) => event.stopPropagation()}
    >
      {visibilityTarget ? (
        <>
          <button
            className="menu-row"
            type="button"
            role="menuitemcheckbox"
            aria-checked={isBranchVisibilityTargetActive(branchVisibility, 'solo', visibilityTarget)}
            onClick={() => {
              onToggleBranchVisibility('solo', visibilityTarget);
              onClose();
            }}
          >
            <Focus size={14} />
            <span>{isBranchVisibilityTargetActive(branchVisibility, 'solo', visibilityTarget) ? 'Stop soloing' : 'Solo'}</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitemcheckbox"
            aria-checked={isBranchVisibilityTargetActive(branchVisibility, 'hidden', visibilityTarget)}
            onClick={() => {
              onToggleBranchVisibility('hidden', visibilityTarget);
              onClose();
            }}
          >
            <EyeOff size={14} />
            <span>{isBranchVisibilityTargetActive(branchVisibility, 'hidden', visibilityTarget) ? 'Show in graph' : 'Hide'}</span>
          </button>
          {state.kind === 'folder' ? null : <ContextMenuSeparator />}
        </>
      ) : null}
      {state.kind === 'folder' ? null : state.kind === 'remote-config' ? (
        <>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={isOperationBusy}
            onClick={() => {
              onFetchRemote(state.remote);
              onClose();
            }}
          >
            <Download size={14} />
            <span>Fetch {state.remote.name}</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={isOperationBusy}
            onClick={() => {
              onEditRemote(state.remote);
              onClose();
            }}
          >
            <Pencil size={14} />
            <span>Edit {state.remote.name}…</span>
          </button>
          <ContextMenuSeparator />
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={isOperationBusy}
            onClick={() => {
              onRemoveRemote(state.remote);
              onClose();
            }}
          >
            <Trash2 size={14} />
            <span>Remove {state.remote.name}…</span>
          </button>
        </>
      ) : state.kind === 'local' ? (
        <BranchContextMenuItems
          branchName={state.branch.name}
          targetSha={state.branch.sha}
          currentBranchName={currentBranchName}
          isCurrentBranch={state.branch.current}
          upstream={state.branch.upstream}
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
          onRenameBranch={onRenameBranch}
          onCopyBranchName={onCopyBranchName}
          onDeleteBranch={onDeleteBranch}
          onClose={onClose}
        />
      ) : state.kind === 'remote' ? (
        <>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={isOperationBusy}
            onClick={() => {
              onCheckoutRemoteBranch(state.branch.name);
              onClose();
            }}
          >
            <GitBranch size={14} />
            <span>Checkout tracking branch</span>
          </button>
          {pullRequest ? (
            <>
              <ContextMenuSeparator />
              <button
                className="menu-row"
                type="button"
                role="menuitem"
                onClick={() => {
                  onViewPullRequest(pullRequest);
                  onClose();
                }}
              >
                <GitPullRequest size={14} />
                <span>View pull request #{pullRequest.number}</span>
              </button>
            </>
          ) : null}
          <ContextMenuSeparator />
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={isOperationBusy}
            onClick={() => {
              onCreateTagAtCommit(state.branch.sha);
              onClose();
            }}
          >
            <Tag size={14} />
            <span>Create tag here and push</span>
          </button>
          <CreateSuggestedTagMenuItem
            suggestedTagName={suggestedTagName}
            isOperationBusy={isOperationBusy}
            onCreate={(name) => onCreateSuggestedTagAtCommit(state.branch.sha, name)}
            onClose={onClose}
          />
          <ContextMenuSeparator />
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!canIntegrateBranch || isOperationBusy}
            onClick={() => {
              onMergeBranch(state.branch.name);
              onClose();
            }}
          >
            <GitMerge size={14} />
            <span>Merge {state.branch.name} into {currentBranchName ?? 'current'}</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={!canIntegrateBranch || isOperationBusy}
            onClick={() => {
              onRebaseOntoBranch(state.branch.name);
              onClose();
            }}
          >
            <RefreshCw size={14} />
            <span>Rebase {currentBranchName ?? 'current'} onto {state.branch.name}</span>
          </button>
          <ContextMenuSeparator />
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            onClick={() => {
              onCopyBranchName(state.branch.name);
              onClose();
            }}
          >
            <Copy size={14} />
            <span>Copy branch name</span>
          </button>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={isOperationBusy}
            onClick={() => {
              onDeleteRemoteBranch(state.branch);
              onClose();
            }}
          >
            <Trash2 size={14} />
            <span>Delete remote branch…</span>
          </button>
        </>
      ) : state.kind === 'tag' ? (
        <TagMenuItems
          tagName={state.tag.name}
          remoteName={tagPushRemote}
          isOperationBusy={isOperationBusy}
          onPushTag={onPushTag}
          onDeleteTag={onDeleteTag}
          onClose={onClose}
        />
      ) : (
        <>
          <button
            className="menu-row"
            type="button"
            role="menuitem"
            disabled={isOperationBusy}
            onClick={() => {
              onStashApply({ selector: state.stash.selector, expectedSha: state.stash.sha });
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
            disabled={isOperationBusy}
            onClick={() => {
              onStashPop({ selector: state.stash.selector, expectedSha: state.stash.sha });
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
            disabled={isOperationBusy}
            onClick={() => {
              onStashDrop({ selector: state.stash.selector, expectedSha: state.stash.sha });
              onClose();
            }}
          >
            <Trash2 size={14} />
            <span>Drop stash</span>
          </button>
        </>
      )}
    </ContextMenuSurface>
  );
}

function EmptySection({ label }: { label: string }): ReactElement {
  return <p className="py-1.5 pl-11 pr-3 text-xs leading-5 text-[var(--text-3)]">{label}</p>;
}

function matchesFilter(value: string, filter: string): boolean {
  return filter.length === 0 || value.toLowerCase().includes(filter);
}

function formatAheadBehind(ahead: number, behind: number): string | undefined {
  const parts = [ahead > 0 ? `↑${ahead}` : '', behind > 0 ? `↓${behind}` : ''].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

function describeAheadBehind(ahead: number, behind: number): string {
  const parts = [
    ahead > 0 ? `${ahead} ${ahead === 1 ? 'commit' : 'commits'} to push` : '',
    behind > 0 ? `${behind} to pull` : ''
  ].filter(Boolean);
  return parts.length > 0 ? ` · ${parts.join(', ')}` : '';
}

function formatStashSubject(subject: string): string {
  return subject.replace(/^(WIP|On) on [^:]+:\s*/, '') || subject;
}
