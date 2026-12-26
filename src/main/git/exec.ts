import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

import { repositoryUnavailableErrorMessage } from '@shared/repositoryAvailability';

export type GitCommandKind = 'read' | 'mutation' | 'fetch';

export type GitCommandOptions = {
  cwd: string;
  kind?: GitCommandKind;
  env?: NodeJS.ProcessEnv;
  input?: string;
  allowedExitCodes?: readonly number[];
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
  timeoutMs?: number;
  deadlineAt?: number;
  /** Stops a command that printed nothing for this long, however long it has run. */
  idleTimeoutMs?: number;
  cancellable?: boolean;
  reportStdoutProgress?: boolean;
  includeStdoutBuffer?: boolean;
  /** Runs synchronously after the start. The ID is also the process group, except on Windows. */
  onSpawn?: (processId: number) => void;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
};

export type GitCommandResult = {
  args: string[];
  cwd: string;
  stdout: string;
  stdoutBuffer?: Buffer;
  stderr: string;
  exitCode: number;
};

type LockKind = 'read' | 'write';

type LockWaiter = {
  kind: LockKind;
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  operationContext?: OperationContext;
  cancellable: boolean;
  timeoutTimer?: NodeJS.Timeout;
};

type LockWaitOptions = {
  cancellable?: boolean;
  deadlineAt?: number;
  timeoutError?: () => Error;
};

type RepoLockState = {
  activeReaders: number;
  writerActive: boolean;
  queue: LockWaiter[];
};

type ActiveCommand = {
  child: ChildProcessWithoutNullStreams;
  cancellable: boolean;
  ownsProcessGroup: boolean;
};

type OperationContext = {
  operationId: string;
  cancelRequested: boolean;
  /** Running `finishBeforeCancelling` tasks, and whether a cancellation waits for them. */
  protectedTasks: number;
  cancelDeferred: boolean;
  activeCommands: Set<ActiveCommand>;
};

export type GitProgressEvent =
  | {
      type: 'start';
      cwd: string;
      kind: GitCommandKind;
      processId?: number;
      operationId?: string;
    }
  | {
      type: 'output';
      cwd: string;
      kind: GitCommandKind;
      processId?: number;
      operationId?: string;
      stream: 'stdout' | 'stderr';
      chunk: string;
    }
  | {
      type: 'close';
      cwd: string;
      kind: GitCommandKind;
      processId?: number;
      operationId?: string;
      exitCode: number;
    };

export type GitProgressListener = (event: GitProgressEvent) => void;

export class GitCommandError extends Error {
  readonly args: string[];
  readonly cwd: string;
  readonly stderr: string;
  readonly stdout: string;
  readonly exitCode: number;
  readonly kind: GitCommandKind;

  constructor(message: string, result: GitCommandResult, kind: GitCommandKind) {
    super(message);
    this.name = 'GitCommandError';
    this.args = result.args;
    this.cwd = result.cwd;
    this.stderr = result.stderr;
    this.stdout = result.stdout;
    this.exitCode = result.exitCode;
    this.kind = kind;
  }
}

export class GitOutputLimitError extends Error {
  readonly args: string[];
  readonly cwd: string;
  readonly maxStdoutBytes: number;

  constructor(args: string[], cwd: string, maxStdoutBytes: number) {
    super(`git ${args.join(' ')} exceeded the ${maxStdoutBytes}-byte output limit.`);
    this.name = 'GitOutputLimitError';
    this.args = args;
    this.cwd = cwd;
    this.maxStdoutBytes = maxStdoutBytes;
  }
}

export class GitCommandTimeoutError extends Error {
  readonly args: string[];
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly deadlineAt?: number;

  constructor(
    args: string[],
    cwd: string,
    options: Pick<GitCommandOptions, 'timeoutMs' | 'deadlineAt'>,
    stalledAfterMs?: number
  ) {
    const detail = stalledAfterMs !== undefined
      ? `made no progress for ${stalledAfterMs}ms`
      : options.timeoutMs !== undefined
        ? `timed out after ${Math.max(0, Math.floor(options.timeoutMs))}ms`
        : 'exceeded its deadline';
    super(`Git command ${detail}.`);
    this.name = 'GitCommandTimeoutError';
    this.args = args;
    this.cwd = cwd;
    this.timeoutMs = options.timeoutMs;
    this.deadlineAt = options.deadlineAt;
  }
}

export class GitOperationCancelledError extends Error {
  readonly operationId: string;

  constructor(operationId: string) {
    super('Git operation was cancelled.');
    this.name = 'GitOperationCancelledError';
    this.operationId = operationId;
  }
}

export class GitWorkingDirectoryUnavailableError extends Error {
  readonly cwd: string;

  constructor(cwd: string) {
    super(repositoryUnavailableErrorMessage(cwd));
    this.name = 'GitWorkingDirectoryUnavailableError';
    this.cwd = cwd;
  }
}

export class GitExecutor {
  private readonly locks = new Map<string, RepoLockState>();
  private readonly transactionContext = new AsyncLocalStorage<ReadonlySet<string>>();
  private readonly progressContext = new AsyncLocalStorage<OperationContext>();
  private readonly operationContexts = new Map<string, OperationContext>();
  private readonly mutationGenerations = new Map<string, number>();
  private readonly activeCommands = new Set<ActiveCommand>();
  private readonly idleWaiters = new Set<() => void>();
  private readonly progressListeners = new Set<GitProgressListener>();
  private readonly resolvedGitExecutables = new Map<string, string>();

  getMutationGeneration(cwd: string): number {
    return this.mutationGenerations.get(cwd) ?? 0;
  }

  isInTransaction(cwd: string): boolean {
    return this.transactionContext.getStore()?.has(cwd) ?? false;
  }

  async run(args: string[], options: GitCommandOptions): Promise<GitCommandResult> {
    const kind = options.kind ?? 'read';
    const effectiveOptions = withAbsoluteTimeoutDeadline(withDefaultReadTimeout(options, kind));
    this.throwIfCurrentOperationCancelled();

    if (this.isInTransaction(options.cwd)) {
      return this.spawnGit(args, effectiveOptions, kind);
    }

    if (kind === 'mutation') {
      return this.transaction(options.cwd, () => this.spawnGit(args, effectiveOptions, kind));
    }

    if (kind === 'fetch') {
      // The caller serializes ref mutations through the common-directory
      // transaction. Fetch writes objects/refs, so worktree reads can continue.
      this.advanceMutationGeneration(options.cwd);
      try {
        return await this.spawnGit(args, effectiveOptions, kind);
      } finally {
        this.advanceMutationGeneration(options.cwd);
      }
    }

    const release = await this.acquire(options.cwd, 'read', {
      cancellable: effectiveOptions.cancellable ?? true,
      deadlineAt: effectiveOptions.deadlineAt,
      timeoutError: () => new GitCommandTimeoutError(args, options.cwd, effectiveOptions)
    });

    try {
      this.throwIfCurrentOperationCancelled();
      return await this.spawnGit(args, effectiveOptions, kind);
    } finally {
      release();
    }
  }

  async transaction<T>(cwd: string, task: () => Promise<T>): Promise<T> {
    this.throwIfCurrentOperationCancelled();

    if (this.isInTransaction(cwd)) {
      return task();
    }

    const release = await this.acquire(cwd, 'write');
    let transactionStarted = false;

    try {
      this.throwIfCurrentOperationCancelled();
      const currentContext = this.transactionContext.getStore() ?? new Set<string>();
      const nextContext = new Set(currentContext);
      nextContext.add(cwd);
      transactionStarted = true;
      this.advanceMutationGeneration(cwd);
      return await this.transactionContext.run(nextContext, task);
    } finally {
      if (transactionStarted) {
        this.advanceMutationGeneration(cwd);
      }
      release();
    }
  }

  waitForIdle(): Promise<void> {
    if (this.isIdle()) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.idleWaiters.add(resolve);
    });
  }

  onProgress(listener: GitProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  async withProgressContext<T>(operationId: string, task: () => Promise<T>): Promise<T> {
    if (this.operationContexts.has(operationId)) {
      throw new Error(`Git operation ${operationId} is already registered.`);
    }

    const context: OperationContext = {
      operationId,
      cancelRequested: false,
      protectedTasks: 0,
      cancelDeferred: false,
      activeCommands: new Set()
    };
    this.operationContexts.set(operationId, context);

    try {
      return await this.progressContext.run(context, async () => {
        this.throwIfOperationCancelled(context);
        const result = await task();
        this.throwIfOperationCancelled(context);
        return result;
      });
    } finally {
      if (this.operationContexts.get(operationId) === context) {
        this.operationContexts.delete(operationId);
      }
      this.notifyIdleIfNeeded();
    }
  }

  /**
   * Runs a short step that must not stop halfway. A cancellation that arrives meanwhile
   * takes effect when the step ends, whether it succeeded or failed.
   */
  async finishBeforeCancelling<T>(task: () => Promise<T>): Promise<T> {
    const context = this.progressContext.getStore();
    if (!context) return task();
    this.throwIfOperationCancelled(context);
    context.protectedTasks += 1;
    try {
      return await task();
    } finally {
      context.protectedTasks -= 1;
      if (context.protectedTasks === 0 && context.cancelDeferred) context.cancelRequested = true;
    }
  }

  terminateActiveProcesses(signal: NodeJS.Signals = 'SIGTERM'): void {
    for (const command of this.activeCommands) {
      this.signalCommand(command, signal);
    }
  }

  cancelOperation(operationId: string): boolean {
    const context = this.operationContexts.get(operationId);

    if (!context) {
      return false;
    }

    if (context.protectedTasks > 0) {
      context.cancelDeferred = true;
      return true;
    }

    const commands = [...context.activeCommands];

    if (commands.some((command) => !command.cancellable) || this.hasNonCancellableQueuedWaiter(context)) {
      return false;
    }

    context.cancelRequested = true;
    this.rejectQueuedWaiters(context);

    for (const command of commands) {
      this.signalCommand(command, 'SIGTERM');
    }

    if (commands.length > 0) {
      this.forceTerminateAfter(commands, 750);
    }

    return true;
  }

  async shutdown(graceMs = 1500): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      this.waitForIdle().then(() => false),
      new Promise<true>((resolve) => {
        timer = setTimeout(() => resolve(true), graceMs);
        timer.unref();
      })
    ]);

    if (timer) {
      clearTimeout(timer);
    }

    if (!timedOut) {
      return;
    }

    for (const context of this.operationContexts.values()) {
      context.cancelRequested = true;
    }

    const commands = [...this.activeCommands];
    for (const command of commands) {
      this.signalCommand(command, 'SIGTERM');
    }

    await this.waitForIdleWithin(Math.min(100, Math.max(20, Math.floor(graceMs / 4))));

    for (const command of commands) {
      if (this.activeCommands.has(command)) {
        this.signalCommand(command, 'SIGKILL');
      }
    }
    await this.waitForIdleWithin(100);
  }

  private acquire(cwd: string, kind: LockKind, options: LockWaitOptions = {}): Promise<() => void> {
    const state = this.locks.get(cwd) ?? {
      activeReaders: 0,
      writerActive: false,
      queue: []
    };
    this.locks.set(cwd, state);

    if (
      kind === 'read' &&
      !state.writerActive &&
      state.queue.length === 0 &&
      state.activeReaders < maxConcurrentReadsPerRepository
    ) {
      state.activeReaders += 1;
      return Promise.resolve(this.createRelease(cwd, kind));
    }

    if (kind === 'write' && !state.writerActive && state.activeReaders === 0 && state.queue.length === 0) {
      state.writerActive = true;
      return Promise.resolve(this.createRelease(cwd, kind));
    }

    if (options.deadlineAt !== undefined && options.deadlineAt <= Date.now()) {
      return Promise.reject(options.timeoutError?.() ?? new Error('Repository lock wait exceeded its deadline.'));
    }

    return new Promise((resolve, reject) => {
      const waiter: LockWaiter = {
        kind,
        resolve,
        reject,
        operationContext: this.progressContext.getStore(),
        cancellable: options.cancellable ?? true
      };
      state.queue.push(waiter);

      if (options.deadlineAt !== undefined) {
        waiter.timeoutTimer = setTimeout(() => {
          const waiterIndex = state.queue.indexOf(waiter);

          if (waiterIndex === -1) {
            return;
          }

          state.queue.splice(waiterIndex, 1);
          reject(options.timeoutError?.() ?? new Error('Repository lock wait exceeded its deadline.'));
          this.drainLock(cwd, state);
          this.notifyIdleIfNeeded();
        }, Math.max(0, options.deadlineAt - Date.now()));
        waiter.timeoutTimer.unref();
      }
    });
  }

  private createRelease(cwd: string, kind: LockKind): () => void {
    let released = false;

    return () => {
      if (released) {
        return;
      }

      released = true;
      const state = this.locks.get(cwd);

      if (!state) {
        return;
      }

      if (kind === 'read') {
        state.activeReaders -= 1;
      } else {
        state.writerActive = false;
      }

      this.drainLock(cwd, state);
      this.notifyIdleIfNeeded();
    };
  }

  private drainLock(cwd: string, state: RepoLockState): void {
    if (state.writerActive) {
      return;
    }

    const first = state.queue[0];

    if (!first) {
      if (state.activeReaders === 0) {
        this.locks.delete(cwd);
      }
      return;
    }

    if (first.kind === 'write') {
      if (state.activeReaders > 0) {
        return;
      }

      state.queue.shift();
      state.writerActive = true;
      clearWaiterTimeout(first);
      first.resolve(this.createRelease(cwd, 'write'));
      return;
    }

    while (
      state.activeReaders < maxConcurrentReadsPerRepository &&
      state.queue[0]?.kind === 'read'
    ) {
      const reader = state.queue.shift();

      if (!reader) {
        break;
      }

      if (reader.operationContext?.cancelRequested && reader.cancellable) {
        clearWaiterTimeout(reader);
        reader.reject(new GitOperationCancelledError(reader.operationContext.operationId));
        continue;
      }

      state.activeReaders += 1;
      clearWaiterTimeout(reader);
      reader.resolve(this.createRelease(cwd, 'read'));
    }

    if (state.activeReaders === 0 && state.queue.length === 0) {
      this.locks.delete(cwd);
    }
  }

  private spawnGit(args: string[], options: GitCommandOptions, kind: GitCommandKind): Promise<GitCommandResult> {
    const operationContext = this.progressContext.getStore();
    this.throwIfOperationCancelled(operationContext);
    const timeoutDeadlineAt = commandTimeoutDeadlineAt(options);

    if (timeoutDeadlineAt !== undefined && timeoutDeadlineAt <= Date.now()) {
      return Promise.reject(new GitCommandTimeoutError(args, options.cwd, options));
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...options.env
    };
    addKnownMacExecutableDirectoriesToPath(env);
    const resolutionKey = gitResolutionKey(env);
    const cachedExecutable = resolutionKey
      ? this.resolvedGitExecutables.get(resolutionKey)
      : undefined;
    const executable = cachedExecutable ?? resolveGitExecutable(env);

    if (cachedExecutable) {
      addGitDirectoryToPath(env, dirname(cachedExecutable));
    } else if (resolutionKey) {
      this.resolvedGitExecutables.set(resolutionKey, executable);
    }

    if (kind === 'read') {
      env.GIT_OPTIONAL_LOCKS = '0';
    }

    return new Promise((resolve, reject) => {
      const child = spawn(executable, args, {
        cwd: options.cwd,
        env,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
      if (child.pid !== undefined) options.onSpawn?.(child.pid);
      const activeCommand: ActiveCommand = {
        child,
        cancellable: options.cancellable ?? kind === 'read',
        ownsProcessGroup: process.platform !== 'win32'
      };
      const operationId = operationContext?.operationId;
      const stdoutChunks: Buffer[] = [];
      const stderrTail = new BoundedBufferTail(stderrByteLimit(options.maxStderrBytes));
      const pendingProgress = new Map<GitProgressEventOutputStream, string>();
      let stdoutBytes = 0;
      let outputLimitError: GitOutputLimitError | undefined;
      let timeoutError: GitCommandTimeoutError | undefined;
      let spawnError: Error | undefined;
      let timeoutTimer: NodeJS.Timeout | undefined;
      let idleTimer: NodeJS.Timeout | undefined;
      let progressTimer: NodeJS.Timeout | undefined;

      const flushProgress = (): void => {
        if (progressTimer) {
          clearTimeout(progressTimer);
          progressTimer = undefined;
        }

        for (const stream of progressStreamOrder) {
          const chunk = pendingProgress.get(stream);

          if (!chunk) {
            continue;
          }

          pendingProgress.delete(stream);
          this.emitProgress({
            type: 'output',
            cwd: options.cwd,
            kind,
            processId: child.pid,
            operationId,
            stream,
            chunk
          });
        }
      };

      const queueProgress = (stream: GitProgressEventOutputStream, text: string): void => {
        const sanitized = sanitizeProgressChunk(text);

        if (!sanitized) {
          return;
        }

        pendingProgress.set(
          stream,
          appendStringTail(pendingProgress.get(stream) ?? '', sanitized, maxProgressChunkCharacters)
        );

        if (progressTimer) {
          return;
        }

        progressTimer = setTimeout(flushProgress, progressFlushIntervalMs);
        progressTimer.unref();
      };

      this.activeCommands.add(activeCommand);
      operationContext?.activeCommands.add(activeCommand);
      this.emitProgress({
        type: 'start',
        cwd: options.cwd,
        kind,
        processId: child.pid,
        operationId
      });

      const stopAfterTimeout = (stalledAfterMs?: number): void => {
        timeoutError ??= new GitCommandTimeoutError(args, options.cwd, options, stalledAfterMs);
        this.signalCommand(activeCommand, 'SIGTERM');
        this.forceTerminateAfter([activeCommand], forceTerminationDelayMs);
      };

      if (timeoutDeadlineAt !== undefined) {
        timeoutTimer = setTimeout(() => stopAfterTimeout(), Math.max(0, timeoutDeadlineAt - Date.now()));
        timeoutTimer.unref();
      }

      if (options.idleTimeoutMs !== undefined) {
        // Any output below restarts this timer.
        idleTimer = setTimeout(() => stopAfterTimeout(options.idleTimeoutMs), options.idleTimeoutMs);
        idleTimer.unref();
      }

      const reportStdoutProgress = options.reportStdoutProgress ?? kind === 'mutation';

      child.stdout.on('data', (chunk: Buffer) => {
        idleTimer?.refresh();
        stdoutBytes += chunk.byteLength;

        if (options.maxStdoutBytes !== undefined && stdoutBytes > options.maxStdoutBytes) {
          if (!outputLimitError) {
            outputLimitError = new GitOutputLimitError(args, options.cwd, options.maxStdoutBytes);
            this.signalCommand(activeCommand, 'SIGTERM');
            this.forceTerminateAfter([activeCommand], forceTerminationDelayMs);
          }
          return;
        }

        stdoutChunks.push(chunk);
        const wantsProgress = reportStdoutProgress && this.progressListeners.size > 0;

        if (options.onStdout || wantsProgress) {
          const text = chunk.toString('utf8');
          options.onStdout?.(text);
          if (wantsProgress) {
            queueProgress('stdout', text);
          }
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        idleTimer?.refresh();
        stderrTail.append(chunk);
        const wantsProgress = this.progressListeners.size > 0;

        if (options.onStderr || wantsProgress) {
          const text = chunk.toString('utf8');
          options.onStderr?.(text);
          if (wantsProgress) {
            queueProgress('stderr', text);
          }
        }
      });
      child.stdin.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE' && error.code !== 'EOF') {
          spawnError = error;
        }
      });
      child.on('error', (error) => {
        if (resolutionKey) {
          this.resolvedGitExecutables.delete(resolutionKey);
        }
        spawnError = normalizeGitSpawnError(error, options.cwd);
      });
      child.on('close', (exitCode) => {
        if (timeoutTimer) {
          clearTimeout(timeoutTimer);
          timeoutTimer = undefined;
        }
        clearTimeout(idleTimer);
        flushProgress();
        this.activeCommands.delete(activeCommand);
        operationContext?.activeCommands.delete(activeCommand);
        this.emitProgress({
          type: 'close',
          cwd: options.cwd,
          kind,
          processId: child.pid,
          operationId,
          exitCode: exitCode ?? 1
        });
        this.notifyIdleIfNeeded();

        if (outputLimitError) {
          reject(outputLimitError);
          return;
        }

        if (timeoutError) {
          reject(timeoutError);
          return;
        }

        if (spawnError) {
          reject(spawnError);
          return;
        }

        const combinedStdoutBuffer = options.includeStdoutBuffer
          ? (stdoutChunks.length === 1 ? stdoutChunks[0] : Buffer.concat(stdoutChunks, stdoutBytes))
          : undefined;
        const result: GitCommandResult = {
          args,
          cwd: options.cwd,
          stdout: options.includeStdoutBuffer
            ? ''
            : stdoutChunks.length === 1
              ? stdoutChunks[0].toString('utf8')
              : Buffer.concat(stdoutChunks, stdoutBytes).toString('utf8'),
          ...(combinedStdoutBuffer ? { stdoutBuffer: combinedStdoutBuffer } : {}),
          stderr: stderrTail.toString(),
          exitCode: exitCode ?? 1
        };

        if (result.exitCode === 0 || options.allowedExitCodes?.includes(result.exitCode)) {
          resolve(result);
          return;
        }

        reject(new GitCommandError(createGitErrorMessage(args, result), result, kind));
      });

      if (options.input !== undefined) {
        child.stdin.end(options.input);
        return;
      }

      child.stdin.end();
    });
  }

  private advanceMutationGeneration(cwd: string): void {
    this.mutationGenerations.set(cwd, this.getMutationGeneration(cwd) + 1);
  }

  private rejectQueuedWaiters(context: OperationContext): void {
    for (const [cwd, state] of this.locks) {
      for (let index = state.queue.length - 1; index >= 0; index -= 1) {
        const waiter = state.queue[index];

        if (waiter?.operationContext !== context || !waiter.cancellable) {
          continue;
        }

        state.queue.splice(index, 1);
        clearWaiterTimeout(waiter);
        waiter.reject(new GitOperationCancelledError(context.operationId));
      }

      this.drainLock(cwd, state);
    }

    this.notifyIdleIfNeeded();
  }

  private hasNonCancellableQueuedWaiter(context: OperationContext): boolean {
    return [...this.locks.values()].some((state) =>
      state.queue.some((waiter) => waiter.operationContext === context && !waiter.cancellable)
    );
  }

  private isIdle(): boolean {
    return this.activeCommands.size === 0 && this.locks.size === 0 && this.operationContexts.size === 0;
  }

  throwIfCurrentOperationCancelled(): void {
    this.throwIfOperationCancelled(this.progressContext.getStore());
  }

  private throwIfOperationCancelled(context: OperationContext | undefined): void {
    if (context?.cancelRequested) {
      throw new GitOperationCancelledError(context.operationId);
    }
  }

  private notifyIdleIfNeeded(): void {
    if (!this.isIdle()) {
      return;
    }

    for (const resolve of this.idleWaiters) {
      resolve();
    }

    this.idleWaiters.clear();
  }

  private emitProgress(event: GitProgressEvent): void {
    for (const listener of this.progressListeners) {
      listener(event);
    }
  }

  private signalCommand(command: ActiveCommand, signal: NodeJS.Signals): void {
    if (process.platform === 'win32' && command.child.pid !== undefined) {
      try {
        const terminator = spawn(
          'taskkill.exe',
          ['/PID', String(command.child.pid), '/T', '/F'],
          { stdio: 'ignore', windowsHide: true }
        );
        terminator.once('error', () => command.child.kill(signal));
        return;
      } catch {
        // Fall back to terminating only the immediate process below.
      }
    }

    if (command.ownsProcessGroup && command.child.pid !== undefined) {
      try {
        process.kill(-command.child.pid, signal);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
          return;
        }
      }
    }

    command.child.kill(signal);
  }

  private async waitForIdleWithin(delayMs: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const becameIdle = await Promise.race([
      this.waitForIdle().then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), delayMs);
        timer.unref();
      })
    ]);

    if (timer) {
      clearTimeout(timer);
    }

    return becameIdle;
  }

  private forceTerminateAfter(commands: ActiveCommand[], delayMs: number): void {
    const timer = setTimeout(() => {
      for (const command of commands) {
        if (this.activeCommands.has(command)) {
          this.signalCommand(command, 'SIGKILL');
        }
      }
    }, delayMs);
    timer.unref();
  }
}

export const gitExecutor = new GitExecutor();

const maxConcurrentReadsPerRepository = 6;
const defaultMaxStderrBytes = 256 * 1024;
const hardMaxStderrBytes = 1024 * 1024;
const maxProgressChunkCharacters = 16 * 1024;
const progressFlushIntervalMs = 50;
const forceTerminationDelayMs = 750;
const defaultReadTimeoutMs = 120_000;
type GitProgressEventOutputStream = Extract<GitProgressEvent, { type: 'output' }>['stream'];
const progressStreamOrder: readonly GitProgressEventOutputStream[] = ['stdout', 'stderr'];
const knownMacExecutableDirectories = ['/opt/homebrew/bin', '/usr/local/bin'];
const knownMacGitPaths = [
  ...knownMacExecutableDirectories.map((directory) => join(directory, 'git')),
  '/usr/bin/git'
];

function addKnownMacExecutableDirectoriesToPath(env: NodeJS.ProcessEnv): void {
  if (process.platform !== 'darwin') {
    return;
  }

  const directories = (env.PATH ?? '').split(delimiter).filter(Boolean);
  env.PATH = [...new Set([...directories, ...knownMacExecutableDirectories])].join(delimiter);
}

function gitResolutionKey(env: NodeJS.ProcessEnv): string | undefined {
  if (process.platform === 'darwin') {
    return `${env.GIT_EXECUTABLE_PATH?.trim() ?? ''}\0${env.PATH ?? ''}`;
  }

  if (process.platform === 'win32') {
    return [
      environmentValue(env, 'GIT_EXECUTABLE_PATH', 'win32')?.trim() ?? '',
      environmentValue(env, 'PATH', 'win32') ?? '',
      environmentValue(env, 'LOCALAPPDATA', 'win32') ?? '',
      environmentValue(env, 'ProgramFiles', 'win32') ?? '',
      environmentValue(env, 'ProgramFiles(x86)', 'win32') ?? '',
      environmentValue(env, 'ProgramW6432', 'win32') ?? '',
      environmentValue(env, 'USERPROFILE', 'win32') ?? '',
      environmentValue(env, 'ChocolateyInstall', 'win32') ?? ''
    ].join('\0');
  }

  return undefined;
}

export function resolveGitExecutable(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform !== 'darwin' && platform !== 'win32') {
    return 'git';
  }

  const configuredPath = environmentValue(env, 'GIT_EXECUTABLE_PATH', platform)?.trim();
  const pathDirectories = (environmentValue(env, 'PATH', platform) ?? '')
    .split(delimiter)
    .map((directory) => directory.trim())
    .filter(Boolean);
  const executableName = platform === 'win32' ? 'git.exe' : 'git';
  const pathCandidates = pathDirectories.map((directory) => join(directory, executableName));
  const knownPaths = platform === 'win32' ? knownWindowsGitPaths(env) : knownMacGitPaths;
  const candidates = configuredPath
    ? [configuredPath]
    : [...pathCandidates, ...knownPaths];

  for (const candidate of new Set(candidates)) {
    if (isExecutable(candidate)) {
      addGitDirectoryToPath(env, dirname(candidate), platform);
      return candidate;
    }
  }

  if (configuredPath) {
    throw new Error(`The configured Git executable is unavailable: ${configuredPath}`);
  }

  throw new Error('Git was not found. Install Git or configure GIT_EXECUTABLE_PATH.');
}

function knownWindowsGitPaths(env: NodeJS.ProcessEnv): string[] {
  const localAppData = environmentValue(env, 'LOCALAPPDATA', 'win32');
  const programFiles = environmentValue(env, 'ProgramFiles', 'win32');
  const programFilesX86 = environmentValue(env, 'ProgramFiles(x86)', 'win32');
  const programW6432 = environmentValue(env, 'ProgramW6432', 'win32');
  const userProfile = environmentValue(env, 'USERPROFILE', 'win32');
  const chocolateyInstall = environmentValue(env, 'ChocolateyInstall', 'win32');

  return [
    localAppData && join(localAppData, 'Programs', 'Git', 'cmd', 'git.exe'),
    programFiles && join(programFiles, 'Git', 'cmd', 'git.exe'),
    programFilesX86 && join(programFilesX86, 'Git', 'cmd', 'git.exe'),
    programW6432 && join(programW6432, 'Git', 'cmd', 'git.exe'),
    userProfile && join(userProfile, 'AppData', 'Local', 'Programs', 'Git', 'cmd', 'git.exe'),
    userProfile && join(userProfile, 'scoop', 'apps', 'git', 'current', 'cmd', 'git.exe'),
    chocolateyInstall && join(chocolateyInstall, 'bin', 'git.exe')
  ].filter((candidate): candidate is string => Boolean(candidate));
}

function environmentValue(
  env: NodeJS.ProcessEnv,
  name: string,
  platform: NodeJS.Platform
): string | undefined {
  if (platform !== 'win32') {
    return env[name];
  }

  if (env[name] !== undefined) {
    return env[name];
  }

  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
}

function addGitDirectoryToPath(
  env: NodeJS.ProcessEnv,
  gitDirectory: string,
  platform: NodeJS.Platform = process.platform
): void {
  const pathKey = platform === 'win32'
    ? env.PATH !== undefined
      ? 'PATH'
      : Object.keys(env).find((candidate) => candidate.toLowerCase() === 'path') ?? 'PATH'
    : 'PATH';
  const directories = (env[pathKey] ?? '').split(delimiter).filter(Boolean);
  env[pathKey] = [...new Set([gitDirectory, ...directories])].join(delimiter);
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function normalizeGitSpawnError(error: NodeJS.ErrnoException, cwd: string): Error {
  if (error.code !== 'ENOENT') {
    return error;
  }

  try {
    if (statSync(cwd).isDirectory()) {
      return error;
    }
  } catch {
    // The repository may have been removed or its parent volume may be unavailable.
  }

  return new GitWorkingDirectoryUnavailableError(cwd);
}

function createGitErrorMessage(args: string[], result: GitCommandResult): string {
  // A carriage return means the text before it was a progress line that got overwritten.
  // Split instead of one regex, which is quadratic on a long line sent by a remote.
  const message = result.stderr.split(/\r?\n/)
    .map((line) => line.slice(line.lastIndexOf('\r') + 1))
    .join('\n').trim();
  return message || `git ${args.join(' ')} failed with exit code ${result.exitCode}`;
}

// eslint-disable-next-line no-control-regex
const DISALLOWED_PROGRESS_CHARACTERS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

function sanitizeProgressChunk(chunk: string): string {
  const sanitized = chunk.replace(DISALLOWED_PROGRESS_CHARACTERS, '');

  return sanitized.length <= maxProgressChunkCharacters
    ? sanitized
    : sanitized.slice(-maxProgressChunkCharacters);
}

function appendStringTail(current: string, next: string, maxCharacters: number): string {
  const combined = `${current}${next}`;
  return combined.length <= maxCharacters ? combined : combined.slice(-maxCharacters);
}

function commandTimeoutDeadlineAt(options: Pick<GitCommandOptions, 'timeoutMs' | 'deadlineAt'>): number | undefined {
  const candidates: number[] = [];

  if (options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs)) {
    candidates.push(Date.now() + Math.max(0, Math.floor(options.timeoutMs)));
  }

  if (options.deadlineAt !== undefined && Number.isFinite(options.deadlineAt)) {
    candidates.push(Math.floor(options.deadlineAt));
  }

  return candidates.length > 0 ? Math.min(...candidates) : undefined;
}

function withDefaultReadTimeout(options: GitCommandOptions, kind: GitCommandKind): GitCommandOptions {
  if (kind !== 'read' || options.timeoutMs !== undefined || options.deadlineAt !== undefined) {
    return options;
  }

  return { ...options, timeoutMs: defaultReadTimeoutMs };
}

function withAbsoluteTimeoutDeadline(options: GitCommandOptions): GitCommandOptions {
  if (options.timeoutMs === undefined || !Number.isFinite(options.timeoutMs)) {
    return options;
  }

  const timeoutDeadlineAt = Date.now() + Math.max(0, Math.floor(options.timeoutMs));
  return {
    ...options,
    deadlineAt:
      options.deadlineAt === undefined
        ? timeoutDeadlineAt
        : Math.min(options.deadlineAt, timeoutDeadlineAt)
  };
}

function clearWaiterTimeout(waiter: LockWaiter): void {
  if (waiter.timeoutTimer) {
    clearTimeout(waiter.timeoutTimer);
    waiter.timeoutTimer = undefined;
  }
}

function stderrByteLimit(requestedLimit: number | undefined): number {
  if (requestedLimit === undefined || !Number.isFinite(requestedLimit)) {
    return defaultMaxStderrBytes;
  }

  return Math.min(hardMaxStderrBytes, Math.max(0, Math.floor(requestedLimit)));
}

class BoundedBufferTail {
  private chunks: Buffer[] = [];
  private byteLength = 0;

  constructor(private readonly maxBytes: number) {}

  append(chunk: Buffer): void {
    if (this.maxBytes === 0 || chunk.byteLength === 0) {
      return;
    }

    if (chunk.byteLength >= this.maxBytes) {
      this.chunks = [Buffer.from(chunk.subarray(chunk.byteLength - this.maxBytes))];
      this.byteLength = this.maxBytes;
      return;
    }

    this.chunks.push(chunk);
    this.byteLength += chunk.byteLength;
    let overflow = this.byteLength - this.maxBytes;

    while (overflow > 0) {
      const first = this.chunks[0];

      if (!first) {
        this.byteLength = 0;
        return;
      }

      if (first.byteLength <= overflow) {
        this.chunks.shift();
        this.byteLength -= first.byteLength;
        overflow -= first.byteLength;
        continue;
      }

      this.chunks[0] = Buffer.from(first.subarray(overflow));
      this.byteLength -= overflow;
      overflow = 0;
    }
  }

  toString(): string {
    return Buffer.concat(this.chunks, this.byteLength).toString('utf8');
  }
}
