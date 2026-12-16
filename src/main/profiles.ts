import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readdir, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, posix, win32 } from 'node:path';

import Store from 'electron-store';

import type { GitHubCliAccount, GitIdentity, GitProfile, RepoProfileState, WorkspaceState } from '@shared/types';

import { createCachedStore } from './cachedStore';
import { gitExecutor } from './git/exec';

type ProfileStoreShape = {
  profiles: GitProfile[];
  assignmentsByRepo: Record<string, StoredProfileAssignment>;
};

type StoredProfileAssignment = {
  profileId: string;
  baseline: LocalProfileConfig;
  applied: LocalProfileConfig;
  repositoryIdentity?: string;
};

const profileStore = createCachedStore(
  new Store<ProfileStoreShape>({
    name: 'git-gud-profiles',
    ...testStoreDirectory('profiles'),
    clearInvalidConfig: true,
    defaults: {
      profiles: [],
      assignmentsByRepo: {}
    }
  })
);

let cachedProfilesRevision = -1;
let cachedProfiles: GitProfile[] | undefined;

export function listProfiles(): GitProfile[] {
  const storedProfiles: unknown = profileStore.get('profiles', []);
  if (cachedProfiles && cachedProfilesRevision === profileStore.revision) {
    return [...cachedProfiles];
  }

  cachedProfiles = normalizeStoredProfiles(storedProfiles);
  cachedProfilesRevision = profileStore.revision;
  return [...cachedProfiles];
}

export async function listGitHubAccounts(): Promise<GitHubCliAccount[]> {
  const [configDirs, ghExecutable] = await Promise.all([findGitHubCliConfigDirs(), findGhExecutable()]);
  const accounts = (
    await Promise.all(
      configDirs.map(async (configDir) => {
        try {
          const output = await runGitHubAuthStatus(ghExecutable, configDir);
          return parseGitHubAuthStatus(output, configDir);
        } catch {
          return [];
        }
      })
    )
  ).flat();
  const uniqueAccounts = new Map<string, GitHubCliAccount>();

  for (const account of accounts) {
    const key = `${account.host}\0${account.login}`;

    if (!uniqueAccounts.has(key)) {
      uniqueAccounts.set(key, account);
    }
  }

  return [...uniqueAccounts.values()].sort((first, second) => first.login.localeCompare(second.login));
}

export function parseGitHubAuthStatus(output: string, configDir: string): GitHubCliAccount[] {
  let parsed: unknown;

  try {
    parsed = JSON.parse(output) as unknown;
  } catch {
    return [];
  }

  if (!isRecord(parsed) || !isRecord(parsed.hosts)) {
    return [];
  }

  return Object.entries(parsed.hosts).flatMap(([host, value]) => {
    if (!Array.isArray(value)) {
      return [];
    }

    return value.flatMap((account) => {
      if (
        !isRecord(account) ||
        account.active !== true ||
        account.state !== 'success' ||
        typeof account.login !== 'string' ||
        typeof account.gitProtocol !== 'string'
      ) {
        return [];
      }

      return [{ login: account.login, host, configDir, gitProtocol: account.gitProtocol }];
    });
  });
}

type GitHubCliDiscoveryOptions = {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDirectory?: string;
  isExecutable?: (candidate: string) => Promise<boolean>;
  readDirectoryNames?: (directory: string) => Promise<{ isDirectory: boolean; name: string }[]>;
};

export async function findGitHubCliConfigDirs(options: GitHubCliDiscoveryOptions = {}): Promise<string[]> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const pathApi = platform === 'win32' ? win32 : posix;
  const xdgConfigHome = environmentValue(env, 'XDG_CONFIG_HOME', platform);
  const appData = environmentValue(env, 'APPDATA', platform);
  const configRoot =
    xdgConfigHome ||
    (platform === 'win32' && appData ? appData : pathApi.join(options.homeDirectory ?? homedir(), '.config'));
  const defaultDirectoryName = platform === 'win32' && !xdgConfigHome ? 'GitHub CLI' : 'gh';
  const configDirs = new Set<string>();

  try {
    const entries = options.readDirectoryNames
      ? await options.readDirectoryNames(configRoot)
      : (await readdir(configRoot, { withFileTypes: true })).map((entry) => ({
          isDirectory: entry.isDirectory(),
          name: entry.name
        }));
    const scopedProfiles = entries.filter((entry) => entry.isDirectory && entry.name.startsWith('gh-'));

    for (const entry of scopedProfiles) {
      configDirs.add(pathApi.join(configRoot, entry.name));
    }

    if (entries.some((entry) => entry.isDirectory && entry.name === defaultDirectoryName)) {
      configDirs.add(pathApi.join(configRoot, defaultDirectoryName));
    }
  } catch {
    // A missing config root simply means there are no local GitHub CLI profiles.
  }

  const configuredDirectory = environmentValue(env, 'GH_CONFIG_DIR', platform);

  if (configuredDirectory) {
    configDirs.add(configuredDirectory);
  }

  return [...configDirs];
}

export async function findGhExecutable(options: GitHubCliDiscoveryOptions = {}): Promise<string> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const pathApi = platform === 'win32' ? win32 : posix;
  const configuredPath = environmentValue(env, 'GH_PATH', platform)?.trim();
  const pathDelimiter = platform === 'win32' ? ';' : delimiter;
  const executableName = platform === 'win32' ? 'gh.exe' : 'gh';
  const pathCandidates = (environmentValue(env, 'PATH', platform) ?? '')
    .split(pathDelimiter)
    .map((directory) => directory.trim())
    .filter(Boolean)
    .map((directory) => pathApi.join(directory, executableName));
  const candidates = configuredPath
    ? [configuredPath]
    : platform === 'win32'
      ? [...pathCandidates, ...knownWindowsGhPaths(env)]
      : knownMacGhPaths;

  for (const candidate of new Set(candidates)) {
    const executable = options.isExecutable
      ? await options.isExecutable(candidate)
      : await canExecute(candidate);

    if (executable) {
      return candidate;
    }
  }

  if (configuredPath) {
    throw new Error(`The configured GitHub CLI executable is unavailable: ${configuredPath}`);
  }

  throw new Error('GitHub CLI was not found. Install gh or configure GH_PATH to connect an account.');
}

const knownMacGhPaths = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'];

function knownWindowsGhPaths(env: NodeJS.ProcessEnv): string[] {
  const localAppData = environmentValue(env, 'LOCALAPPDATA', 'win32');
  const programFiles = environmentValue(env, 'ProgramFiles', 'win32');
  const programFilesX86 = environmentValue(env, 'ProgramFiles(x86)', 'win32');
  const userProfile = environmentValue(env, 'USERPROFILE', 'win32');
  const chocolateyInstall = environmentValue(env, 'ChocolateyInstall', 'win32');

  return [
    localAppData && win32.join(localAppData, 'Programs', 'GitHub CLI', 'gh.exe'),
    programFiles && win32.join(programFiles, 'GitHub CLI', 'gh.exe'),
    programFilesX86 && win32.join(programFilesX86, 'GitHub CLI', 'gh.exe'),
    userProfile && win32.join(userProfile, 'scoop', 'shims', 'gh.exe'),
    chocolateyInstall && win32.join(chocolateyInstall, 'bin', 'gh.exe')
  ].filter((candidate): candidate is string => Boolean(candidate));
}

async function canExecute(candidate: string): Promise<boolean> {
  try {
    await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function environmentValue(env: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== 'win32') {
    return env[name];
  }

  const matchingKey = Object.keys(env).find((key) => key.toLowerCase() === name.toLowerCase());
  return matchingKey ? env[matchingKey] : undefined;
}

function runGitHubAuthStatus(executable: string, configDir: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      ['auth', 'status', '--json', 'hosts'],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          GH_CONFIG_DIR: configDir
        },
        maxBuffer: 1024 * 1024,
        timeout: 8_000,
        windowsHide: true
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(stdout);
      }
    );
  });
}

export function normalizeStoredProfiles(storedProfiles: unknown): GitProfile[] {
  if (!Array.isArray(storedProfiles)) {
    return [];
  }

  return storedProfiles.filter(isGitProfile).map(normalizeProfile);
}

export function saveProfile(profile: GitProfile): GitProfile[] {
  const normalizedProfile = normalizeProfile(profile);
  const profiles = listProfiles();
  const existingIndex = profiles.findIndex((candidate) => candidate.id === normalizedProfile.id);
  const nextProfiles =
    existingIndex === -1
      ? [...profiles, normalizedProfile]
      : profiles.map((candidate) => (candidate.id === normalizedProfile.id ? normalizedProfile : candidate));

  profileStore.set('profiles', nextProfiles);
  return nextProfiles;
}

export async function assignProfileToRepository(
  repoPath: string,
  profileId: string | undefined,
  previouslyAssignedProfileId?: string
): Promise<WorkspaceState> {
  const { assignWorkspaceProfile } = await import('./store');

  return gitExecutor.transaction(repoPath, async () => {
    if (!profileId) {
      await clearAssignedProfileFromRepository(repoPath, previouslyAssignedProfileId);
      return assignWorkspaceProfile(repoPath, undefined);
    }

    const profile = listProfiles().find((candidate) => candidate.id === profileId);

    if (!profile) {
      throw new Error(`Profile ${profileId} does not exist.`);
    }

    await applyProfileToRepository(repoPath, profile);
    return assignWorkspaceProfile(repoPath, profile.id);
  });
}

export async function getRepoProfileState(
  repoPath: string,
  assignedProfileId: string | undefined,
  remoteUrls: readonly string[] | Promise<readonly string[]> = []
): Promise<RepoProfileState> {
  const profiles = listProfiles();
  const activeProfile = assignedProfileId ? profiles.find((profile) => profile.id === assignedProfileId) : undefined;
  const [configuredIdentity, resolvedRemoteUrls] = await Promise.all([
    readEffectiveIdentity(repoPath),
    remoteUrls
  ]);
  const identityMatchesActiveProfile = activeProfile
    ? configuredIdentity.name === activeProfile.name && configuredIdentity.email === activeProfile.email
    : undefined;
  const effectiveIdentity = identityMatchesActiveProfile
    ? {
        ...configuredIdentity,
        source: 'profile' as const
      }
    : configuredIdentity;
  const suggestedProfile = activeProfile
    ? undefined
    : suggestProfileForRepository(profiles, repoPath, resolvedRemoteUrls);

  return {
    profiles,
    activeProfile,
    suggestedProfile,
    effectiveIdentity,
    identityMatchesActiveProfile
  };
}

function suggestProfileForRepository(
  profiles: readonly GitProfile[],
  repoPath: string,
  remoteUrls: readonly string[]
): GitProfile | undefined {
  return profiles.find((profile) => {
    const patterns = profile.remoteUrlPatterns ?? [];
    return patterns.some((pattern) => repoPath.includes(pattern) || remoteUrls.some((url) => url.includes(pattern)));
  });
}

export function createProfileCommandEnv(assignedProfileId: string | undefined): NodeJS.ProcessEnv | undefined {
  if (!assignedProfileId) {
    return undefined;
  }

  const profile = listProfiles().find((candidate) => candidate.id === assignedProfileId);

  if (!profile) {
    return undefined;
  }

  return {
    GIT_AUTHOR_NAME: profile.name,
    GIT_AUTHOR_EMAIL: profile.email,
    GIT_COMMITTER_NAME: profile.name,
    GIT_COMMITTER_EMAIL: profile.email,
    ...(profile.ghConfigDir ? { GH_CONFIG_DIR: profile.ghConfigDir } : {})
  };
}

async function applyProfileToRepository(repoPath: string, profile: GitProfile): Promise<void> {
  const snapshot = await readLocalProfileConfig(repoPath);
  const existingAssignment = readStoredProfileAssignment(repoPath);
  const repositoryIdentity = await readRepositoryIdentity(repoPath);
  const canReuseBaseline = existingAssignment
    ? existingAssignment.repositoryIdentity
      ? existingAssignment.repositoryIdentity === repositoryIdentity
      : sameLocalProfileConfig(snapshot, existingAssignment.applied)
    : false;
  const baseline =
    existingAssignment && canReuseBaseline
      ? mergeProfileBaseline(snapshot, existingAssignment)
      : snapshot;

  try {
    await setLocalConfig(repoPath, 'user.name', profile.name);
    await setLocalConfig(repoPath, 'user.email', profile.email);
    await synchronizeOptionalLocalConfig(repoPath, 'user.signingkey', profile.signingKey);
    await synchronizeOptionalLocalConfig(
      repoPath,
      'core.sshCommand',
      profile.sshKeyPath ? createSshCommand(profile.sshKeyPath) : undefined
    );
    storeProfileAssignment(repoPath, {
      profileId: profile.id,
      baseline,
      applied: localConfigForProfile(profile),
      repositoryIdentity
    });
  } catch (error) {
    await restoreLocalProfileConfig(repoPath, snapshot);
    throw error;
  }
}

async function clearAssignedProfileFromRepository(
  repoPath: string,
  previouslyAssignedProfileId: string | undefined
): Promise<void> {
  const storedAssignment = readStoredProfileAssignment(repoPath);

  if (storedAssignment) {
    if (
      storedAssignment.repositoryIdentity &&
      storedAssignment.repositoryIdentity !== (await readRepositoryIdentity(repoPath))
    ) {
      deleteStoredProfileAssignment(repoPath);
      return;
    }

    await restoreProfileBaselineWhenUnchanged(repoPath, storedAssignment);
    deleteStoredProfileAssignment(repoPath);
    return;
  }

  const profile = previouslyAssignedProfileId
    ? listProfiles().find((candidate) => candidate.id === previouslyAssignedProfileId)
    : undefined;

  if (!profile) {
    return;
  }

  await unsetLocalConfigIfProfileValue(repoPath, 'user.name', profile.name);
  await unsetLocalConfigIfProfileValue(repoPath, 'user.email', profile.email);

  if (profile.signingKey) {
    await unsetLocalConfigIfProfileValue(repoPath, 'user.signingkey', profile.signingKey);
  }

  if (profile.sshKeyPath) {
    await unsetLocalConfigIfProfileValue(repoPath, 'core.sshCommand', createSshCommand(profile.sshKeyPath));
  }
}

type ScopedConfigValue = {
  scope: string;
  value: string;
};

type ScopedIdentityConfig = {
  userName?: ScopedConfigValue;
  userEmail?: ScopedConfigValue;
  hasAuthorOverride: boolean;
};

async function readEffectiveIdentity(repoPath: string): Promise<GitIdentity> {
  const hasAuthorEnvOverride = Boolean(
    process.env.GIT_AUTHOR_NAME || process.env.GIT_AUTHOR_EMAIL || process.env.EMAIL
  );
  const config = await readScopedIdentityConfig(repoPath);
  const name = config.userName;
  const email = config.userEmail;

  if (
    !hasAuthorEnvOverride &&
    !config.hasAuthorOverride &&
    name &&
    email &&
    isDirectIdentValue(name.value) &&
    isDirectIdentValue(email.value)
  ) {
    return {
      name: name.value,
      email: email.value,
      source: selectIdentitySource(name.scope ?? email.scope)
    };
  }

  const authorIdent = await readAuthorIdentity(repoPath);

  if (authorIdent || name || email) {
    return {
      name: authorIdent?.name ?? name?.value.trim(),
      email: authorIdent?.email ?? email?.value.trim(),
      source: selectIdentitySource(name?.scope ?? email?.scope)
    };
  }

  return {
    source: 'unknown'
  };
}

async function readScopedIdentityConfig(repoPath: string): Promise<ScopedIdentityConfig> {
  try {
    const result = await gitExecutor.run(['config', '--show-scope', '--null', '--list'], {
      cwd: repoPath,
      allowedExitCodes: [0, 1]
    });
    return parseScopedIdentityConfig(result.stdout);
  } catch {
    return { hasAuthorOverride: false };
  }
}

function parseScopedIdentityConfig(output: string): ScopedIdentityConfig {
  const result: ScopedIdentityConfig = { hasAuthorOverride: false };

  if (!output) {
    return result;
  }

  const fields = output.split('\0');

  for (let index = 0; index + 1 < fields.length; index += 2) {
    const scope = fields[index];
    const entry = fields[index + 1];

    if (!scope || !entry) {
      continue;
    }

    const newlineIndex = entry.indexOf('\n');
    const key = (newlineIndex === -1 ? entry : entry.slice(0, newlineIndex)).toLowerCase();

    if (key === 'author.name' || key === 'author.email') {
      result.hasAuthorOverride = true;
      continue;
    }

    if (key !== 'user.name' && key !== 'user.email') {
      continue;
    }

    const rawValue = newlineIndex === -1 ? '' : entry.slice(newlineIndex + 1);
    const nextValue = rawValue.trim() ? { scope, value: rawValue } : undefined;

    if (key === 'user.name') {
      result.userName = nextValue;
    } else {
      result.userEmail = nextValue;
    }
  }

  return result;
}

function isDirectIdentValue(value: string): boolean {
  return value.length > 0 && value === value.trim() && !/[<>\r\n]/.test(value);
}

async function readLocalConfig(repoPath: string, key: string): Promise<string | undefined> {
  try {
    const result = await gitExecutor.run(['config', '--local', '--get', key], { cwd: repoPath });
    return result.stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

type LocalProfileConfig = Record<(typeof profileConfigKeys)[number], string[]>;

const profileConfigKeys = ['user.name', 'user.email', 'user.signingkey', 'core.sshCommand'] as const;

async function readLocalProfileConfig(repoPath: string): Promise<LocalProfileConfig> {
  const entries = await Promise.all(
    profileConfigKeys.map(async (key) => {
      try {
        const result = await gitExecutor.run(['config', '--local', '--null', '--get-all', key], {
          cwd: repoPath,
          allowedExitCodes: [1]
        });
        const values = parseNulConfigValues(result.stdout);
        return [key, values] as const;
      } catch {
        return [key, []] as const;
      }
    })
  );

  return Object.fromEntries(entries) as LocalProfileConfig;
}

async function restoreLocalProfileConfig(repoPath: string, snapshot: LocalProfileConfig): Promise<void> {
  for (const key of profileConfigKeys) {
    await unsetLocalConfig(repoPath, key);

    for (const value of snapshot[key]) {
      await gitExecutor.run(['config', '--local', '--add', key, value], { cwd: repoPath, kind: 'mutation' });
    }
  }
}

async function restoreProfileBaselineWhenUnchanged(
  repoPath: string,
  assignment: StoredProfileAssignment
): Promise<void> {
  const current = await readLocalProfileConfig(repoPath);

  for (const key of profileConfigKeys) {
    if (!sameValues(current[key], assignment.applied[key])) {
      continue;
    }

    await unsetLocalConfig(repoPath, key);

    for (const value of assignment.baseline[key]) {
      await gitExecutor.run(['config', '--local', '--add', key, value], {
        cwd: repoPath,
        kind: 'mutation'
      });
    }
  }
}

function localConfigForProfile(profile: GitProfile): LocalProfileConfig {
  return {
    'user.name': [profile.name],
    'user.email': [profile.email],
    'user.signingkey': profile.signingKey ? [profile.signingKey] : [],
    'core.sshCommand': profile.sshKeyPath ? [createSshCommand(profile.sshKeyPath)] : []
  };
}

function readStoredProfileAssignment(repoPath: string): StoredProfileAssignment | undefined {
  const assignments: unknown = profileStore.get('assignmentsByRepo', {});

  if (!isRecord(assignments)) {
    return undefined;
  }

  const assignment = assignments[repoPath];
  return isStoredProfileAssignment(assignment) ? assignment : undefined;
}

function storeProfileAssignment(repoPath: string, assignment: StoredProfileAssignment): void {
  const assignments = profileStore.get('assignmentsByRepo', {});
  profileStore.set('assignmentsByRepo', {
    ...assignments,
    [repoPath]: assignment
  });
}

function deleteStoredProfileAssignment(repoPath: string): void {
  const assignments = profileStore.get('assignmentsByRepo', {});
  const nextAssignments = { ...assignments };
  delete nextAssignments[repoPath];
  profileStore.set('assignmentsByRepo', nextAssignments);
}

function isStoredProfileAssignment(value: unknown): value is StoredProfileAssignment {
  if (!isRecord(value) || typeof value.profileId !== 'string') {
    return false;
  }

  return (
    isLocalProfileConfig(value.baseline) &&
    isLocalProfileConfig(value.applied) &&
    isOptionalString(value.repositoryIdentity)
  );
}

function isLocalProfileConfig(value: unknown): value is LocalProfileConfig {
  return (
    isRecord(value) &&
    profileConfigKeys.every(
      (key) => Array.isArray(value[key]) && value[key].every((entry) => typeof entry === 'string')
    )
  );
}

function sameValues(first: string[], second: string[]): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

function sameLocalProfileConfig(first: LocalProfileConfig, second: LocalProfileConfig): boolean {
  return profileConfigKeys.every((key) => sameValues(first[key], second[key]));
}

function mergeProfileBaseline(
  snapshot: LocalProfileConfig,
  assignment: StoredProfileAssignment
): LocalProfileConfig {
  return Object.fromEntries(
    profileConfigKeys.map((key) => [
      key,
      sameValues(snapshot[key], assignment.applied[key]) ? assignment.baseline[key] : snapshot[key]
    ])
  ) as LocalProfileConfig;
}

async function readRepositoryIdentity(repoPath: string): Promise<string> {
  const result = await gitExecutor.run(['rev-parse', '--absolute-git-dir'], { cwd: repoPath });
  const gitDir = result.stdout.replace(/\r?\n$/, '');
  const metadata = await stat(gitDir);
  return `${metadata.dev}:${metadata.ino}:${metadata.birthtimeMs}`;
}

function parseNulConfigValues(output: string): string[] {
  if (!output) {
    return [];
  }

  const values = output.split('\0');

  if (values.at(-1) === '') {
    values.pop();
  }

  return values;
}

async function setLocalConfig(repoPath: string, key: string, value: string): Promise<void> {
  await gitExecutor.run(['config', '--local', '--replace-all', key, value], { cwd: repoPath, kind: 'mutation' });
}

async function synchronizeOptionalLocalConfig(repoPath: string, key: string, value: string | undefined): Promise<void> {
  if (value) {
    await setLocalConfig(repoPath, key, value);
    return;
  }

  await unsetLocalConfig(repoPath, key);
}

async function unsetLocalConfig(repoPath: string, key: string): Promise<void> {
  await gitExecutor.run(['config', '--local', '--unset-all', key], {
    cwd: repoPath,
    kind: 'mutation',
    allowedExitCodes: [5]
  });
}

async function readAuthorIdentity(repoPath: string): Promise<{ name: string; email: string } | undefined> {
  try {
    const result = await gitExecutor.run(['var', 'GIT_AUTHOR_IDENT'], { cwd: repoPath });
    const match = /^(.*) <([^<>]*)> \d+ [+-]\d{4}$/.exec(result.stdout.trim());

    if (!match?.[1] || match[2] === undefined) {
      return undefined;
    }

    return {
      name: match[1],
      email: match[2]
    };
  } catch {
    return undefined;
  }
}

async function unsetLocalConfigIfProfileValue(repoPath: string, key: string, profileValue: string): Promise<void> {
  const currentValue = await readLocalConfig(repoPath, key);

  if (currentValue !== profileValue) {
    return;
  }

  await gitExecutor.run(['config', '--local', '--unset-all', key], {
    cwd: repoPath,
    kind: 'mutation',
    allowedExitCodes: [5]
  });
}

function selectIdentitySource(scope: string | undefined): GitIdentity['source'] {
  return scope === 'local' || scope === 'worktree' || scope === 'command' ? 'repo-config' : 'global-config';
}

function normalizeProfile(profile: GitProfile): GitProfile {
  const id = profile.id.trim();
  const name = profile.name.trim();
  const email = profile.email.trim();

  if (!id) {
    throw new Error('Profile id is required.');
  }

  if (!name || !email) {
    throw new Error('Profile name and email are required.');
  }

  return {
    ...profile,
    id,
    name,
    email,
    avatarColor: profile.avatarColor || '#5fd6c3',
    sshKeyPath: normalizeOptionalValue(profile.sshKeyPath),
    ghConfigDir: normalizeOptionalValue(profile.ghConfigDir),
    githubLogin: normalizeOptionalValue(profile.githubLogin),
    githubHost: normalizeOptionalValue(profile.githubHost),
    signingKey: normalizeOptionalValue(profile.signingKey),
    remoteUrlPatterns: profile.remoteUrlPatterns
      ?.map((pattern) => pattern.trim())
      .filter((pattern) => pattern.length > 0)
  };
}

function quoteShellArg(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function createSshCommand(sshKeyPath: string): string {
  return `ssh -o IdentitiesOnly=yes -i ${quoteShellArg(sshKeyPath)}`;
}

function normalizeOptionalValue(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized || undefined;
}

function isGitProfile(value: unknown): value is GitProfile {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === 'string' &&
    value.id.trim().length > 0 &&
    typeof value.name === 'string' &&
    value.name.trim().length > 0 &&
    typeof value.email === 'string' &&
    value.email.trim().length > 0 &&
    typeof value.avatarColor === 'string' &&
    isOptionalString(value.sshKeyPath) &&
    isOptionalString(value.ghConfigDir) &&
    isOptionalString(value.githubLogin) &&
    isOptionalString(value.githubHost) &&
    isOptionalString(value.signingKey) &&
    (value.remoteUrlPatterns === undefined ||
      (Array.isArray(value.remoteUrlPatterns) &&
        value.remoteUrlPatterns.every((pattern) => typeof pattern === 'string')))
  );
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function testStoreDirectory(name: string): { cwd: string } | Record<string, never> {
  if (process.env.NODE_ENV !== 'test') {
    return {};
  }

  return {
    cwd: join(tmpdir(), 'git-gud-vitest-store', name)
  };
}
