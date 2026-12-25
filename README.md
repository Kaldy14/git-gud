<div align="center">
  <img src="build/icon.png" alt="Git Gud icon" width="112" height="112">
  <h1>Git Gud</h1>
  <p><strong>A local-first desktop Git client for visual history and code review.</strong></p>
  <p>Trace a change across files, stage individual hunks, and review GitHub pull requests alongside your local work.</p>
  <p>
    <a href="https://github.com/Kaldy14/git-gud/releases/latest"><img src="https://img.shields.io/github/v/release/Kaldy14/git-gud?display_name=tag&label=release" alt="Latest Git Gud release"></a>
    <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-111827?logo=apple&amp;logoColor=white" alt="macOS on Apple Silicon">
    <img src="https://img.shields.io/badge/Windows%20x64-experimental-595959" alt="Experimental Windows x64 build">
  </p>
  <p>
    <a href="https://github.com/Kaldy14/git-gud/releases/latest">Download Git Gud</a> ·
    <a href="#review-a-pull-request">Pull request review</a> ·
    <a href="#dashboards">Dashboards</a> ·
    <a href="#run-from-source">Run from source</a> ·
    <a href="CHANGELOG.md">Changelog</a>
  </p>
</div>

![Git Gud commit graph with the hiking-time commit selected, its two changed files, and passing release tags](docs/images/git-gud-history.png)

*These screenshots show Git Gud running on Linux with a local example repository. GitHub activity, contributor identities, and AI tour text are simulated.*

## Get started

1. [Download the latest release](https://github.com/Kaldy14/git-gud/releases/latest). The supported build is signed and notarized for Apple Silicon Macs. The Windows x64 portable executable is experimental and unsigned. There are no Intel Mac or Linux release builds.
2. Make sure [Git](https://git-scm.com/) is on your `PATH`. Git Gud uses your Git configuration, SSH agent, and credential helpers. You can work locally without a hosted account.
3. Drop a repository folder onto the window, or choose **Open**, **Clone**, or **Create**. Select a commit to inspect its files, or select **WIP** to work on uncommitted changes.

For pull requests and Actions, sign in with the [GitHub CLI](https://cli.github.com/) using `gh auth login`. In **Settings → Profiles**, create or edit a profile and select the detected account. Profiles keep Git identity, signing, SSH settings, tabs, recent repositories, and dashboards separate.

## Follow a change across files

In the Atlas example above, a commit changes how a trail planner estimates hiking time. Open **Context review** from the commit details to read the calculation in `duration.ts` alongside the code that uses it in `summary.ts`. A 5 km hike still takes an hour on flat ground. Climbing 600 meters adds another hour.

![Context review groups the new climbing-time calculation with the route summary that calls it](docs/images/git-gud-context-review.png)

Context review works on a commit, a range, a branch, or your working directory. Git Gud uses Tree-sitter to find connections between TypeScript and GraphQL changes, including definitions, references, renames, and schema fields. It groups related hunks and shows definitions before their callers. This grouping runs locally without AI.

### Stage just the change you want

Select a file under **Unstaged files** to stage or discard individual hunks. Select a staged file to inspect exactly what will go into the commit or to unstage a hunk. In this example, only the test for negative elevation readings is staged. The documentation and implementation edits stay in the working directory.

![A test for negative elevation gain staged for commit while routes.md and duration.ts remain unstaged](docs/images/git-gud-diff.png)

## Review a pull request

Open **Pull requests** to see review requests and PRs you authored, grouped by what needs attention. Use <kbd>J</kbd> and <kbd>K</kbd> to move between PRs and <kbd>H</kbd> and <kbd>L</kbd> to switch tabs.

**Overview** shows checks, merge requirements, reviewers, and unresolved threads. Here all five checks passed, but the PR still needs approval. **Conversation** collects the discussion, commits, and reviews.

![Pull request overview showing five passing checks, required approval, a risk summary, and one unresolved thread](docs/images/pr-overview.png)

### Choose how to read the patch

- **Tour** is an optional AI walkthrough. Choose **Write tour** to generate a risk summary for Overview and a set of steps. Select a point to jump to the lines behind it.
- **Blocks** uses the same local grouping as Context review. Move between blocks with <kbd>[</kbd> and <kbd>]</kbd>, then press <kbd>V</kbd> to mark a block viewed.
- **Code** puts the files in one scrollable diff. Switch between unified and split views, filter the tree, or open a dimmed file to reveal it without changing your filters.

![Tour step comparing the old and new hiking times, with numbered points beside the relevant code](docs/images/pr-tour.png)

### Keep your place and draft feedback

Tour, Blocks, and Code share viewed progress, comments, and drafts. Add a line or file comment, or reply to a thread. In this example, the reviewer asks about negative elevation readings and the reply is still local.

![Code tab with one file viewed and a local draft reply attached to the elevation calculation](docs/images/pr-comment-drafts-inline.png)

Open **Review** to [check your drafts and choose a decision](docs/images/pr-review-submission.png). Send comments, approve, or request changes. **Copy review prompt** lets you take the drafts to another assistant without publishing them.

After you see at least half the changed lines included by your filters, Git Gud saves a local checkpoint. **Show → Since my last review** hides unchanged hunks you fully read and keeps changed or directly related code visible. **Whole pull request** restores the full scope. Other filters still apply. If the comparison base changes, the checkpoint hides nothing.

Checkpoints include patch text and stay on this machine. Git Gud keeps up to 20 recent PRs within a storage limit. Use **Show → Reset saved review** to start over.

### Try the code or share the review

- **Open in an editor or terminal** from the **…** menu. Git Gud checks out the reviewed revision in a separate managed worktree and preserves it if you make changes.
- **Copy Git Gud link** opens the same PR in Git Gud when the recipient follows the link. To copy the GitHub URL, press <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>C</kbd> on macOS or <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>C</kbd> on Windows.
- **Merge** offers the methods enabled by the repository. If the branch changes after you open the PR, refresh and review the new revision before merging.

## Dashboards

Add GitHub Actions tiles for the repositories you follow. Filter runs by branch or tag, or group the latest workflow attempts by PRs you authored. Open a failed run to follow job dependencies, inspect steps, and read the failure log.

![Four GitHub Actions tiles showing a failed map check, a running tile build, and recent successful runs](docs/images/git-gud-dashboard.png)

With Portainer Business Edition API access, you can also track Swarm and Compose stacks alongside Actions. Tiles show service health, replica or container counts, and deployed images.

## More repository tools

- **Navigate.** Press <kbd>⌘</kbd> <kbd>P</kbd> on macOS to search commands, commits, branches, repositories, stashes, and worktrees. Open several repositories in tabs and restore your workspace on launch.
- **Sync and recover.** Choose fetch, merge, fast-forward only, or rebase for the sync button. Stash selected files, including untracked files. If a pull is blocked by local edits, review them or stash and retry from the operation log.
- **Undo local work.** Git Gud queues operations per repository. The operation log shows progress, cancellation where available, and undo actions for supported changes. After a rejected push, a force push with lease checks the remote revision before replacing it.
- **Edit history.** Cherry-pick a selection, revert a commit, or reorder, reword, squash, fix up, and drop commits in an interactive rebase. Resolve conflicts one marker at a time or edit the result manually.
- **Branches and tags.** Push a branch without checking it out, manage remotes, and create annotated tags. **Release** fetches `origin/main`, tags that commit with the suggested version, and pushes the tag to `origin`. With GitHub connected, graph tags can show the status of their Actions runs.
- **Other machines.** Under **Settings → Machines**, add an SSH host or choose a Tailscale device. Git Gud looks for the same repository path relative to the other computer’s home directory and shows its branches and uncommitted changes read-only.

## Repository maintenance

Open **Actions → Repository maintenance…**, or search for **maintenance** in the command palette. **Simple** previews old merged local branches by default. Choose an age and opt into any additional cleanup rules. **Review cleanup…** shows the exact items before deletion.

Removing a worktree deletes its directory, including ignored files such as dependencies and build output. Recovery refs preserve commits and stash changes. They cannot restore ignored files.

<details>
<summary>Selection rules, protected branches, and recovery</summary>

Remote branches, likely integrated branches, age-only branch cleanup, stashes, and worktrees each require opting in. Valid age or comparison-branch changes refresh the preview automatically.

Switch to **Advanced** to inspect branches, stashes, and worktrees individually. Search and filter the table, use its header checkbox to select all eligible visible rows, or Shift-click a row or checkbox to select a range. Local and remote branches have separate lists. Enable **Include not merged** to review age-only branch cleanup, or **Show protected and recent** to see excluded items. Each cleanup handles up to 100 branches and 100 stashes and worktrees combined.

Equivalent patches can indicate a rebase or cherry-pick, and an unchanged merge result can indicate a squash merge. These checks cannot prove how the change landed or whether it preserved the original intent. Deleting such branches requires an extra acknowledgement. Old commit dates and missing upstream refs alone never establish integration.

**Update remote branches** fetches heads and prunes local tracking refs that disappeared from the server. It preserves local tags and local branches. Remote deletion is a separate review step that identifies the shared server branches being deleted. If the comparison branch advances while you review, cleanup checks the selection again against its newer history. Rewritten comparison history or changed selected branches stop cleanup. **Rescan and review** refreshes the selection for another review. Each server deletion carries the exact reviewed revision as a lease.

The comparison branch, main/master/trunk/develop/development/production/release branches, known remote default branches, and branches used by any worktree are protected. Set `branch.<name>.deleteMerged=false` in Git configuration to protect another branch. Remote cleanup requires a known default branch and one matching fetch/push destination.

Stash age is measured from when it was created. Worktree age uses its last checkout or commit event, falling back to the checked-out commit date when no activity record is available. Main, current, open, locked, dirty, missing, and unverifiable worktrees, plus worktrees containing submodules, cannot be removed here. Removing a worktree keeps its branch and commits.

Cleanup results include a retained recovery ref and a **Copy restore command** action for each deletion. Local branch configuration is retained for recovery. Run copied restore commands from the same repository. Remote restoration refuses to overwrite a recreated branch. Backups remain until explicitly removed. See the [research and alternatives](docs/repository-maintenance-research.md) for the tradeoffs and detection limits.

</details>

## Optional AI tools

Git Gud uses the locally installed Pi CLI for commit messages, review briefs, PR tours, and Bug finder. For PR tours, Git Gud can fall back to the Claude Code CLI if Pi is missing or signed out. You can use the graph, Context review, Blocks, and Code without either tool.

On macOS and Linux, Git Gud reads your login shell’s search path and `PI_CODING_AGENT_DIR` to find Pi and its OpenAI login. Set `PI_EXECUTABLE_PATH` to bypass shell discovery. If you also use a custom agent directory, set `PI_CODING_AGENT_DIR` in the same environment. Authentication errors show the executable and directory Git Gud used.

### PR Bug finder

Choose **Bug finder** in Overview to scan the PR. Inspect each finding with its code and evidence, then select which comments to review and post. You can also copy a prompt for another agent to investigate findings and update the local records through the bundled CLI. See [Bug finder usage and CLI](docs/bug-finder.md) for setup, evidence limits, and revision checks.

### Codex Agent Notes

Open **Settings → Codex → Install skill** to install `git-gud-agent-notes` in `~/.agents/skills`. Codex can then attach a short note to a changed line when the diff alone cannot explain a constraint or risk, even for tasks started outside Git Gud.

Notes live in the worktree’s Git metadata. Installing the skill leaves your repository’s `AGENTS.md` and any unmanaged skill of the same name untouched. See [Agent Notes](docs/agent-notes.md) for authoring rules, storage, and limitations.

You can also open selected diff lines in the [Codex desktop app](https://openai.com/codex/) as a prefilled task. You decide when to submit it.

## Run from source

Use Git, Node.js 22.22.2 or newer, and pnpm 12.30.1. The release workflow uses Node.js 22. If you manage pnpm through Corepack, run `corepack enable` first.

```bash
git clone https://github.com/Kaldy14/git-gud.git
cd git-gud
pnpm install --frozen-lockfile
pnpm dev
```

## Releases

Every pushed version tag matching `v*` runs the [release workflow](.github/workflows/release.yml). The workflow derives the packaged application version from the tag, runs the full verification suite, and then publishes a [GitHub Release](https://github.com/Kaldy14/git-gud/releases) containing:

- An Apple Silicon (`arm64`) macOS application archive
- An unsigned, portable Windows (`x64`) executable
- A SHA-256 checksum for each release artifact

Signed macOS releases download updates in the background and install them when you choose to restart. To update the portable Windows build, download the latest executable.

The macOS release archive is signed with a Developer ID Application certificate, notarized by Apple, and stapled before it is published. This allows Gatekeeper to verify the application when users install it, including when they are offline.

The release workflow requires these GitHub Actions secrets:

- `MACOS_CERTIFICATE_P12_BASE64`: a base64-encoded, password-protected `.p12` containing the Developer ID Application certificate and private key
- `MACOS_CERTIFICATE_PASSWORD`: the `.p12` export password
- `APPLE_API_KEY_P8_BASE64`: a base64-encoded App Store Connect Team API `.p8` key with App Manager access
- `APPLE_API_KEY_ID`: the App Store Connect API key ID
- `APPLE_API_ISSUER`: the App Store Connect API issuer UUID

The `.p12` performs code signing. The App Store Connect `.p8` key is separate and is used only to authenticate notarization. Configure these values under **Repository settings → Secrets and variables → Actions** before pushing a release tag.

To prepare a release, update [CHANGELOG.md](CHANGELOG.md), make sure the release commit is on `main`, and push the next version tag:

```bash
release_tag=vX.Y.Z
git tag "$release_tag"
git push origin "$release_tag"
```

## Build the macOS app locally

```bash
GIT_GUD_VERSION="$(git describe --tags --abbrev=0)" pnpm dist
open "dist/mac/Git Gud.app"
```

`pnpm dist` runs the full production build, assembles `dist/mac/Git Gud.app`, and applies an ad-hoc signature for local use. `GIT_GUD_VERSION` controls the version embedded in the application; without it, local builds use `0.0.0`. To make a local Developer ID build, install the certificate in a keychain and set its identity before running the command:

```bash
GIT_GUD_VERSION="$(git describe --tags --abbrev=0)" \
  MACOS_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
  pnpm dist
```

Set `MACOS_SIGNING_KEYCHAIN` as well when the identity is stored in a non-default keychain. Tag-driven builds import the certificate into an ephemeral CI keychain, sign with the hardened runtime enabled, notarize and staple the app, verify it with `codesign`, `stapler`, and `syspolicy_check distribution`, then package and publish it. The distribution check covers Gatekeeper and other macOS launch policies and reports specific failures before publication.

## Development

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start Electron with live reload |
| `pnpm typecheck` | Check main, preload, and renderer TypeScript |
| `pnpm lint` | Run ESLint and Stylelint |
| `pnpm test` | Run the Vitest suite |
| `pnpm benchmark:review` | Score review-chunk grouping against the benchmark datasets |
| `pnpm test:maintenance` | Build and validate branch, stash, and worktree cleanup in the real Electron app using disposable repositories and agent-browser |
| `pnpm build` | Typecheck and create production bundles |
| `pnpm dist` | Build the local macOS application bundle |
| `pnpm dist:windows` | Build the portable Windows x64 executable (on Windows) |

Before opening a pull request, run:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Architecture

```text
React renderer (sandboxed)
  ├─ TanStack Query for Git-backed reads
  ├─ Zustand for workspace state
  └─ @pierre/trees + @pierre/diffs for file review
              │
              ▼ typed window.api
Electron preload (context bridge)
              │
              ▼ validated IPC
Electron main process
  ├─ repository inspection and filesystem watchers
  ├─ per-repository mutation queue and progress events
  ├─ profile, workspace, dashboard, connection, settings, and undo persistence
  ├─ GitHub CLI-backed pull requests and Actions monitoring
  ├─ Portainer API-backed Swarm and Compose monitoring
  ├─ managed pull-request worktrees and external application launch
  ├─ optional AI tools for review, bug scans, and commit messages
  └─ system Git processes using the user's environment
```

The renderer has no Node.js access and never executes Git directly. Shared TypeScript contracts define the IPC boundary, while validation and repository-scope checks run in the main process.

See [docs/README.md](docs/README.md) for the renderer map and graph model, [docs/agent-notes.md](docs/agent-notes.md) for the Codex skill integration, [PRODUCT.md](PRODUCT.md) for product principles, and [PLAN.md](PLAN.md) for milestone history and deeper implementation notes.

## Acknowledgements

Thank you to the [GitKraken](https://www.gitkraken.com/) team for inspiring Git Gud's approach to visual history and everyday Git workflows. Git Gud is an independent project and is not affiliated with or endorsed by GitKraken.

## Contributing

Issues and focused pull requests are welcome. Please keep changes small, include tests for Git behavior or parser changes, update documentation when user-visible behavior changes, and verify the checks above before submitting.

When reporting a bug, include the Git Gud action, expected result, actual result, macOS and Git versions, and a minimal repository shape when possible. Remove credentials, remote URLs, and private paths from logs before posting them.
