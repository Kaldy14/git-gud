import type {
  CommitGraphMachines,
  CommitGraphPage,
  CommitGraphRow,
  GraphFile,
  GraphFileStatus,
  GraphMachine,
  GraphMachineWip,
  GraphNodeKind,
  GraphRefChip,
  GraphRailSegment,
  GraphRailStyle,
  GraphWorktree
} from './types';

export const DEFAULT_COMMIT_GRAPH_LIMIT = 1500;
/** Identity color for other machines; distinct from every lane color. */
export const MACHINE_COLOR = '#f0a13f';
export const COMMIT_GRAPH_LIMIT_STEP = 1500;

const LANE_COLORS = ['#4a9ebc', '#2d68ee', '#8218bb', '#b52eb1', '#c72a70', '#bc271b', '#eccc54'] as const;
const LANE_REF_COLORS = ['#243e49', '#1d3155', '#351949', '#411e46', '#451a36', '#421a1c', '#514a2c'] as const;
const AUTHOR_COLORS = ['#38bdf8', '#c084fc', '#4ade80', '#fbbf24', '#fb7185', '#a78bfa', '#2dd4bf'] as const;
const dateLabelFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
});
const dateMarkerFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric'
});
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export const FILE_STATUS_COLORS: Record<GraphFileStatus, string> = {
  added: '#4cc38a',
  modified: '#f0b35f',
  deleted: '#ef6a6a'
};

export type GraphCommitInput = {
  sha: string;
  parentShas: string[];
  subject: string;
  body?: string;
  authorName: string;
  authorEmail?: string;
  authorAvatarUrl?: string;
  authorAvatarFallbackUrl?: string;
  authoredAt?: string;
  committedAt?: string;
  dateLabel?: string;
  kind?: GraphNodeKind;
  refs?: GraphRefChip[];
  worktree?: GraphWorktree;
  machineWip?: GraphMachineWip;
  unpushedOn?: GraphMachine[];
  colorOverride?: string;
  files?: GraphFile[];
};

export type CommitGraphWorktrees = {
  repoPath: string;
  inputs: GraphCommitInput[];
};

export function mergeCommitGraphWorktrees(page: CommitGraphPage, worktrees: CommitGraphWorktrees | undefined): CommitGraphPage {
  if (!worktrees || worktrees.repoPath !== page.repoPath) return page;
  const hasExistingWorktreeWip = page.rows.some((row) => row.node.kind === 'wip' && Boolean(row.worktree) && !row.worktree?.current);
  if (worktrees.inputs.length === 0 && !hasExistingWorktreeWip) return page;

  const rows = hasExistingWorktreeWip
    ? page.rows.filter((row) => row.node.kind !== 'wip' || !row.worktree || row.worktree.current)
    : page.rows;
  const byBase = new Map<string, GraphCommitInput[]>();
  for (const input of worktrees.inputs) {
    const base = input.parentShas[0] ?? '';
    const existing = byBase.get(base);
    if (existing) {
      existing.push(input);
    } else {
      byBase.set(base, [input]);
    }
  }
  const inputs: GraphCommitInput[] = [];
  for (const row of rows) {
    // Keep WIP tips ahead of stashes attached to the same commit.
    const base = row.node.kind === 'stash' ? row.parentShas[0] ?? '' : row.sha;
    const attached = byBase.get(base);
    if (attached) {
      inputs.push(...attached);
      byBase.delete(base);
    }
    inputs.push(commitGraphRowToInput(row));
  }
  for (const remaining of byBase.values()) inputs.push(...remaining);
  return { ...page, rows: buildCommitGraphRows(inputs) };
}

export function machineWipSha(machineId: string): string {
  return `machine-wip:${machineId}`;
}

function buildMachineWipInputs(machines: CommitGraphMachines): GraphCommitInput[] {
  const wipInputs: GraphCommitInput[] = [];
  for (const snapshot of machines.machines) {
    const status = snapshot.status;
    if (!status?.isDirty) continue;
    const files: GraphFile[] = [];
    for (const file of status.files) {
      if (file.status === 'ignored') continue;
      files.push({
        path: file.path,
        status: file.status === 'deleted'
          ? 'deleted'
          : file.status === 'added' || file.status === 'untracked' || file.status === 'copied'
            ? 'added'
            : 'modified'
      });
    }
    wipInputs.push({
      sha: machineWipSha(snapshot.machine.id),
      parentShas: status.branch.oid ? [status.branch.oid] : [],
      subject: '// WIP',
      authorName: snapshot.machine.name,
      authoredAt: snapshot.checkedAt,
      dateLabel: 'now',
      kind: 'wip',
      colorOverride: MACHINE_COLOR,
      machineWip: {
        id: snapshot.machine.id,
        name: snapshot.machine.name,
        branch: status.branch.isDetached ? undefined : status.branch.head,
        checkedAt: snapshot.checkedAt,
        stale: !snapshot.current
      },
      files
    });
  }
  return wipInputs;
}

function machineWipRowsMatchInputs(
  existingRows: readonly CommitGraphRow[],
  wipInputs: readonly GraphCommitInput[]
): boolean {
  if (existingRows.length !== wipInputs.length) return false;
  for (let i = 0; i < existingRows.length; i += 1) {
    const row = existingRows[i];
    const input = wipInputs[i];
    const rowMeta = row.machineWip;
    const inputMeta = input.machineWip;
    if (!rowMeta || !inputMeta) return false;
    if (
      row.sha !== input.sha ||
      (row.parentShas[0] ?? '') !== (input.parentShas[0] ?? '') ||
      rowMeta.name !== inputMeta.name ||
      rowMeta.branch !== inputMeta.branch ||
      rowMeta.stale !== inputMeta.stale ||
      (rowMeta.stale && rowMeta.checkedAt !== inputMeta.checkedAt)
    ) {
      return false;
    }
    const inputFiles = input.files ?? [];
    if (row.files.length !== inputFiles.length) return false;
    for (let f = 0; f < row.files.length; f += 1) {
      if (row.files[f].path !== inputFiles[f].path || row.files[f].status !== inputFiles[f].status) {
        return false;
      }
    }
  }
  return true;
}

export function mergeCommitGraphMachines(page: CommitGraphPage, machines: CommitGraphMachines | undefined): CommitGraphPage {
  if (!machines || machines.repoPath !== page.repoPath) return page;
  const wipInputs = buildMachineWipInputs(machines);
  const existingMachineRows: CommitGraphRow[] = [];
  for (const row of page.rows) {
    if (row.machineWip) existingMachineRows.push(row);
  }
  if (wipInputs.length === 0 && existingMachineRows.length === 0) return page;
  if (existingMachineRows.length > 0 && machineWipRowsMatchInputs(existingMachineRows, wipInputs)) {
    return page;
  }

  // A linked-worktree transition can seed this page with an already enriched
  // graph. Replace its machine WIP rows, including when the latest snapshot is clean.
  const rows = existingMachineRows.length > 0 ? page.rows.filter((row) => !row.machineWip) : page.rows;
  const byBase = new Map<string, GraphCommitInput[]>();
  for (const input of wipInputs) {
    const base = input.parentShas[0] ?? '';
    const existing = byBase.get(base);
    if (existing) {
      existing.push(input);
    } else {
      byBase.set(base, [input]);
    }
  }
  const inputs: GraphCommitInput[] = [];
  for (const row of rows) {
    if (row.node.kind !== 'stash' && row.node.kind !== 'wip') {
      const attached = byBase.get(row.sha);
      if (attached) {
        inputs.push(...attached);
        byBase.delete(row.sha);
      }
    }
    inputs.push(commitGraphRowToInput(row));
  }
  for (const remaining of byBase.values()) inputs.push(...remaining);
  return { ...page, rows: buildCommitGraphRows(inputs) };
}

/** Merge linked-worktree and remote-machine WIP rows in a single graph layout pass. */
export function mergeCommitGraphEnrichments(
  page: CommitGraphPage,
  worktrees: CommitGraphWorktrees | undefined,
  machines: CommitGraphMachines | undefined
): CommitGraphPage {
  const activeWorktrees = worktrees && worktrees.repoPath === page.repoPath ? worktrees : undefined;
  const activeMachines = machines && machines.repoPath === page.repoPath ? machines : undefined;
  if (!activeWorktrees && !activeMachines) return page;
  if (!activeWorktrees) return mergeCommitGraphMachines(page, activeMachines);
  if (!activeMachines) return mergeCommitGraphWorktrees(page, activeWorktrees);

  const hasExistingWorktreeWip = page.rows.some((row) => row.node.kind === 'wip' && Boolean(row.worktree) && !row.worktree?.current);
  const worktreesNeedMerge = activeWorktrees.inputs.length > 0 || hasExistingWorktreeWip;
  const machineWipInputs = buildMachineWipInputs(activeMachines);
  const existingMachineRows: CommitGraphRow[] = [];
  for (const row of page.rows) {
    if (row.machineWip) existingMachineRows.push(row);
  }
  const machinesUnchanged = existingMachineRows.length === 0
    ? machineWipInputs.length === 0
    : machineWipRowsMatchInputs(existingMachineRows, machineWipInputs);

  if (!worktreesNeedMerge && machinesUnchanged) return page;
  if (!worktreesNeedMerge) return mergeCommitGraphMachines(page, activeMachines);
  if (machinesUnchanged && existingMachineRows.length === 0) return mergeCommitGraphWorktrees(page, activeWorktrees);

  const worktreeByBase = new Map<string, GraphCommitInput[]>();
  for (const input of activeWorktrees.inputs) {
    const base = input.parentShas[0] ?? '';
    const existing = worktreeByBase.get(base);
    if (existing) existing.push(input);
    else worktreeByBase.set(base, [input]);
  }
  const machineByBase = new Map<string, GraphCommitInput[]>();
  for (const input of machineWipInputs) {
    const base = input.parentShas[0] ?? '';
    const existing = machineByBase.get(base);
    if (existing) existing.push(input);
    else machineByBase.set(base, [input]);
  }

  const inputs: GraphCommitInput[] = [];
  for (const row of page.rows) {
    if (row.machineWip) continue;
    if (row.node.kind === 'wip' && row.worktree && !row.worktree.current) continue;
    const worktreeBase = row.node.kind === 'stash' ? row.parentShas[0] ?? '' : row.sha;
    const attachedWorktrees = worktreeByBase.get(worktreeBase);
    if (attachedWorktrees) {
      inputs.push(...attachedWorktrees);
      worktreeByBase.delete(worktreeBase);
    }
    if (row.node.kind !== 'stash' && row.node.kind !== 'wip') {
      const attachedMachines = machineByBase.get(row.sha);
      if (attachedMachines) {
        inputs.push(...attachedMachines);
        machineByBase.delete(row.sha);
      }
    }
    inputs.push(commitGraphRowToInput(row));
  }
  for (const remaining of worktreeByBase.values()) inputs.push(...remaining);
  for (const remaining of machineByBase.values()) inputs.push(...remaining);
  return { ...page, rows: buildCommitGraphRows(inputs) };
}

export function commitGraphRowToInput(row: CommitGraphRow): GraphCommitInput {
  return {
    sha: row.sha,
    parentShas: row.parentShas,
    subject: row.subject,
    body: row.body,
    authorName: row.author.name,
    authorEmail: row.author.email,
    authorAvatarUrl: row.author.avatarUrl,
    authorAvatarFallbackUrl: row.author.fallbackAvatarUrl,
    authoredAt: row.authoredAt,
    committedAt: row.committedAt,
    dateLabel: row.dateLabel,
    kind: row.node.kind,
    refs: row.refs,
    worktree: row.worktree,
    machineWip: row.machineWip,
    unpushedOn: row.unpushedOn,
    colorOverride: row.colorOverride,
    files: row.files
  };
}

const EMPTY_GRAPH_FILES: GraphFile[] = [];

export function buildCommitGraphRows(commits: GraphCommitInput[]): CommitGraphRow[] {
  const expectedByLane: Array<string | undefined> = [];
  const styleByLane: Array<GraphRailStyle | undefined> = [];
  const expectedLanesBySha = new Map<string, number[]>();
  const initialsCache = new Map<string, string>();
  const colorCache = new Map<string, string>();
  const rows: CommitGraphRow[] = new Array(commits.length);
  let previousDay = -1;

  for (let commitIndex = 0; commitIndex < commits.length; commitIndex += 1) {
    const commit = commits[commitIndex];
    const matchingLanes = expectedLanesBySha.get(commit.sha);
    const lane = matchingLanes !== undefined && matchingLanes.length > 0
      ? matchingLanes[0]
      : firstFreeLane(expectedByLane);
    const rails = buildIncomingRails(expectedByLane, styleByLane, matchingLanes, lane);

    if (matchingLanes !== undefined) {
      expectedLanesBySha.delete(commit.sha);
      for (let i = 0; i < matchingLanes.length; i += 1) {
        const matchingLane = matchingLanes[i];
        styleByLane[matchingLane] = undefined;

        if (matchingLane !== lane) {
          expectedByLane[matchingLane] = undefined;
        }
      }
    }

    const parentShas = commit.parentShas;
    const isSyntheticTip = commit.kind === 'wip' || commit.kind === 'stash';
    let firstParent: string | undefined;
    let additionalParents: string[] | undefined;

    if (parentShas.length === 1) {
      firstParent = parentShas[0] || undefined;
    } else if (parentShas.length > 1) {
      const unique = uniqueParents(parentShas);
      firstParent = unique[0];
      if (unique.length > 1) {
        additionalParents = unique;
      }
    }

    if (firstParent) {
      expectedByLane[lane] = firstParent;
      addExpectedLane(expectedLanesBySha, firstParent, lane);
      if (isSyntheticTip) {
        const style: GraphRailStyle = { color: commit.colorOverride ?? laneColor(lane), dashed: true };
        styleByLane[lane] = style;
        rails.push({ type: 'startBottom', lane, color: style.color, dashed: style.dashed });
      } else {
        styleByLane[lane] = undefined;
        rails.push({ type: 'startBottom', lane });
      }
    } else {
      expectedByLane[lane] = undefined;
      styleByLane[lane] = undefined;
    }

    if (additionalParents !== undefined) {
      for (let i = 1; i < additionalParents.length; i += 1) {
        const parentSha = additionalParents[i];
        const parentLane = laneForParent(expectedByLane, expectedLanesBySha, parentSha, lane);
        if (expectedByLane[parentLane] !== parentSha) {
          expectedByLane[parentLane] = parentSha;
          addExpectedLane(expectedLanesBySha, parentSha, parentLane);
        }
        styleByLane[parentLane] = undefined;
        rails.push({ type: 'curveOut', from: lane, to: parentLane });
      }
    }

    trimTrailingFreeLanes(expectedByLane, styleByLane);

    const displayDate = commit.committedAt ?? commit.authoredAt;
    let validDate: Date | undefined;
    if (displayDate) {
      const parsed = new Date(displayDate);
      if (!Number.isNaN(parsed.getTime())) {
        validDate = parsed;
      }
    }

    let dateMarker: string | undefined;
    if (validDate) {
      const day = validDate.getFullYear() * 10000 + (validDate.getMonth() + 1) * 100 + validDate.getDate();
      if (day !== previousDay) {
        dateMarker = dateMarkerFormatter.format(validDate);
        previousDay = day;
      }
    }

    const initialsKey = commit.authorName || commit.authorEmail || commit.sha;
    let authorInitials = initialsCache.get(initialsKey);
    if (authorInitials === undefined) {
      authorInitials = initials(initialsKey);
      initialsCache.set(initialsKey, authorInitials);
    }

    const colorKey = commit.authorEmail ?? commit.authorName;
    let computedAuthorColor = colorCache.get(colorKey);
    if (computedAuthorColor === undefined) {
      computedAuthorColor = authorColor(colorKey);
      colorCache.set(colorKey, computedAuthorColor);
    }

    const row: CommitGraphRow = {
      sha: commit.sha,
      parentShas: commit.parentShas,
      subject: commit.subject,
      body: commit.body,
      author: {
        name: commit.authorName,
        email: commit.authorEmail,
        initials: authorInitials,
        color: computedAuthorColor,
        avatarUrl: commit.authorAvatarUrl,
        fallbackAvatarUrl: commit.authorAvatarFallbackUrl
      },
      authoredAt: commit.authoredAt,
      committedAt: commit.committedAt,
      dateLabel: commit.dateLabel ?? (validDate ? dateLabelFormatter.format(validDate) : ''),
      node: {
        lane,
        kind: commit.kind ?? (commit.parentShas.length > 1 ? 'merge' : 'commit')
      },
      colorOverride: commit.colorOverride,
      rails,
      refs: commit.refs,
      worktree: commit.worktree,
      dateMarker,
      files: commit.files ?? EMPTY_GRAPH_FILES
    };

    if (commit.machineWip) {
      row.machineWip = commit.machineWip;
    }
    if (commit.unpushedOn?.length) {
      row.unpushedOn = commit.unpushedOn;
    }

    rows[commitIndex] = row;
  }

  return rows;
}

export function laneColor(lane: number): string {
  return LANE_COLORS[lane % LANE_COLORS.length];
}

export function laneRefColor(lane: number, current = false): string {
  return current ? laneColor(lane) : LANE_REF_COLORS[lane % LANE_REF_COLORS.length];
}

export function relativeDateMarkerLabel(value: string | undefined, now = new Date()): string | undefined {
  if (!value) {
    return undefined;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return undefined;
  }

  const today = localDayStart(now);
  const markerDay = localDayStart(date);
  const daysAgo = Math.max(0, Math.round((today - markerDay) / MILLISECONDS_PER_DAY));

  if (daysAgo === 0) {
    return 'today';
  }

  if (daysAgo === 1) {
    return 'yesterday';
  }

  if (daysAgo < 7) {
    return `${daysAgo} days ago`;
  }

  if (daysAgo < 30) {
    return relativeUnitLabel(Math.floor(daysAgo / 7), 'week');
  }

  if (daysAgo < 365) {
    return relativeUnitLabel(Math.floor(daysAgo / 30), 'month');
  }

  return relativeUnitLabel(Math.floor(daysAgo / 365), 'year');
}

export function uniqueRelativeDateMarkerLabels(
  values: Array<string | undefined>,
  now = new Date()
): Array<string | undefined> {
  const seenLabels = new Set<string>();

  return values.map((value) => {
    const label = relativeDateMarkerLabel(value, now);

    if (!label || seenLabels.has(label)) {
      return undefined;
    }

    seenLabels.add(label);
    return label;
  });
}

function buildIncomingRails(
  expectedByLane: Array<string | undefined>,
  styleByLane: Array<GraphRailStyle | undefined>,
  matchingLanes: number[] | undefined,
  nodeLane: number
): GraphRailSegment[] {
  const rails: GraphRailSegment[] = [];
  const matchCount = matchingLanes?.length ?? 0;
  const singleMatchLane = matchCount === 1 ? matchingLanes![0] : -1;
  const matchingSet = matchCount > 3 ? new Set(matchingLanes) : undefined;

  for (let lane = 0; lane < expectedByLane.length; lane += 1) {
    if (expectedByLane[lane] === undefined) {
      continue;
    }

    const style = styleByLane[lane];
    let isMatch = false;
    if (matchCount === 1) {
      isMatch = lane === singleMatchLane;
    } else if (matchCount > 1) {
      isMatch = matchingSet !== undefined ? matchingSet.has(lane) : matchingLanes!.includes(lane);
    }

    if (isMatch) {
      if (lane === nodeLane) {
        rails.push(style ? { type: 'stopTop', lane, color: style.color, dashed: style.dashed } : { type: 'stopTop', lane });
      } else {
        rails.push(
          style
            ? { type: 'curveIn', from: lane, to: nodeLane, color: style.color, dashed: style.dashed }
            : { type: 'curveIn', from: lane, to: nodeLane }
        );
      }
      continue;
    }

    rails.push(style ? { type: 'through', lane, color: style.color, dashed: style.dashed } : { type: 'through', lane });
  }

  return rails;
}

function addExpectedLane(expectedLanesBySha: Map<string, number[]>, sha: string, lane: number): void {
  const lanes = expectedLanesBySha.get(sha);
  if (lanes === undefined) {
    expectedLanesBySha.set(sha, [lane]);
    return;
  }
  // Maintain ascending lane order so matchingLanes[0] is always the smallest lane.
  let insertAt = lanes.length;
  while (insertAt > 0 && lanes[insertAt - 1] > lane) {
    insertAt -= 1;
  }
  if (insertAt > 0 && lanes[insertAt - 1] === lane) {
    return;
  }
  lanes.splice(insertAt, 0, lane);
}

function firstFreeLane(expectedByLane: Array<string | undefined>): number {
  for (let lane = 0; lane < expectedByLane.length; lane += 1) {
    if (expectedByLane[lane] === undefined) {
      return lane;
    }
  }

  expectedByLane.push(undefined);
  return expectedByLane.length - 1;
}

function laneForParent(
  expectedByLane: Array<string | undefined>,
  expectedLanesBySha: Map<string, number[]>,
  parentSha: string,
  avoidLane: number
): number {
  const existingLanes = expectedLanesBySha.get(parentSha);
  if (existingLanes !== undefined) {
    for (let i = 0; i < existingLanes.length; i += 1) {
      if (existingLanes[i] !== avoidLane) {
        return existingLanes[i];
      }
    }
  }

  for (let lane = 0; lane < expectedByLane.length; lane += 1) {
    if (lane !== avoidLane && expectedByLane[lane] === undefined) {
      return lane;
    }
  }

  expectedByLane.push(undefined);
  return expectedByLane.length - 1;
}

function uniqueParents(parentShas: string[]): string[] {
  if (parentShas.length === 2) {
    const first = parentShas[0];
    const second = parentShas[1];
    if (first && second && first !== second) {
      return parentShas;
    }
  }
  return [...new Set(parentShas.filter(Boolean))];
}

function trimTrailingFreeLanes(
  expectedByLane: Array<string | undefined>,
  styleByLane: Array<GraphRailStyle | undefined>
): void {
  while (expectedByLane.length > 0 && expectedByLane[expectedByLane.length - 1] === undefined) {
    expectedByLane.pop();
  }

  styleByLane.length = expectedByLane.length;
}

function initials(value: string): string {
  return (
    value
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'G'
  );
}

/** Generated avatar color for an author identity (email, else name); shared by the graph and detail panels. */
export function authorColor(identity: string): string {
  return AUTHOR_COLORS[Math.abs(hashString(identity)) % AUTHOR_COLORS.length];
}

function hashString(value: string): number {
  let hash = 0;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(index);
    hash |= 0;
  }

  return hash;
}

function localDayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function relativeUnitLabel(value: number, unit: 'week' | 'month' | 'year'): string {
  return `${value} ${unit}${value === 1 ? '' : 's'} ago`;
}
