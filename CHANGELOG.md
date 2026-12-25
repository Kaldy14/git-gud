# Changelog

All notable changes to Git Gud are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The commit graph shows open pull requests as labels beside their branch, whoever wrote them. Hover a label for the title, author and base branch; double-click it to open the pull request.

### Changed

- Repositories with thousands of changed files stay quick. Staging, typing a commit message, scrolling and switching tabs no longer slow down with the number of changes, and reviewing them takes seconds instead of up to a minute.
- Large file diffs open at once. A diff over about 400 lines appears as plain text first and gets its syntax colours a moment later.
- The app no longer freezes while it prepares a large review or pull request, or looks up a type in a review.
- The pull request inbox and pull requests open sooner. Recently pushed branches, and images stored in the repository, appear once they have loaded.
- Git Gud starts faster and uses less memory.

## [2026.12.2] - 2026-12-11

### Added

- Copy the open pull request's GitHub URL with Command+Shift+C on macOS or Ctrl+Shift+C on Windows and Linux.

## [2026.12.1] - 2026-12-06

### Fixed

- Release and "Create vX tag and push" stay available when a one-off local tag (a hotfix, a backup, `wip`) sorts above the release tags. Such a tag used to stop the next tag name from being worked out, which disabled Release and hid the menu item.

## [2026.11.11] - 2026-11-27

### Added

- A Blocks tab between Tour and Code walks the pull request in its review plan's blocks, one at a time, as pull requests did before 2026.11.10. `[` and `]` move between blocks and V marks a block viewed; viewed state, comments and drafts are the same ones Tour and Code use.

### Changed

- The Tour is made for scanning. Each step shows what changed as a Before / Now pair, the one decision to make in a single line, the step's files as bars with its points placed on them, and a short headline per point. A point's full sentence now sits only beside its lines in the diff.
- A step that crosses several parts of the system draws a small diagram of how data moves through them. Each box jumps to its point or opens its file, and boxes appear only for code the step really changes.
- The tour's progress strip is sized by how much each step changes and marks steps with medium or high risk or a decision to make. Map, beside the strip, lists every step with its size, risk and reviewed state.
- Tours are written by each harness's most capable model, with shorter fields and a worked example in the prompt. "Questions to consider" is gone. Tours written before this version need to be written again.

## [2026.11.10] - 2026-11-26

### Changed

- Pull requests open in a review workspace modelled on Greptile's: the pull request list stays beside the open pull request, J/K switch pull requests and H/L switch tabs, and a row of keyboard hints sits at the bottom. The tabs are now Overview, Conversation, Tour and Code.
- Overview is a decision page: the merge verdict with the checks grouped by outcome and what blocks merging, a risk level with a plain summary of the change, open and resolved review threads, and the behaviour changes.
- The Tour walks the change on the real diff: each step shows its points beside the step's files, a point jumps to its lines and the lines select the point, and comments and Viewed work there as in Code. One AI run now writes the tour and Overview's risk summary. Guides written before this version need to be written again.
- Code shows every changed file in one scroll with a file tree, a Viewed checkbox per file and a "File 3 of 48" strip, instead of Blocks. Large pull requests open faster because diffs render only near the viewport.
- Leaving a pull request with an unsaved comment asks first, and merging is rejected if the branch changed since you opened it.
- Pull request statuses each have their own icon (merge conflict, draft, changes requested, failing checks, awaiting review and so on) in the inbox, the pull request list and the header, and tour and bug scan icons show a dot only when there is something to open.
- The pull request view is calmer: the list and side panels share the content's background, everything lines up on one left edge, Overview reads as a page with the merge verdict in one tinted band, and Merge is the highlighted button only when the pull request is ready.
- Moving around a pull request is easier to follow: the tab underline and the list selection slide to where you went, tour steps arrive from the side you came from, the lines a jump lands on are highlighted for a moment, and the shortcut bar lights the key you just used. Reduce motion turns it off.
- A pull request keeps its layout while it loads: the header and tabs stay in place, placeholders match the tab that will open, and the content fades in once. The inbox shows placeholder rows on its first load.
- Workflow run graphs show failed jobs in red and running jobs in blue while passed jobs recede. The header counts jobs by status and jumps to each failure, the job list puts failed and running first, and opening a run scrolls to what failed.
- Workflow run graphs keep jobs in sorted columns and draw dependency lines on demand. A failed job shows what it was waiting for and what it held up, and pointing at any job draws everything it depends on and everything waiting for it. Lines run between job cards and skip dependencies a longer chain already implies.
- The workflow run graph is denser: shorter cards, columns sized to their job names, and a run header that stays in place while the graph scrolls.
- The status bar shortens your home folder to `~`, keeps a gap before the branch, and leaves out repository details on Dashboards.
- Discard all sits at the end of the uncommitted-changes header and only turns red under the pointer or focus.
- Every CSS font size and corner radius now uses the shared type and radius tokens, and `pnpm lint` checks that they stay that way.
- Repository tabs show more of a long name: it runs into the space the hidden close button used to hold and fades out instead of ending in an ellipsis.

### Fixed

- The previous and next conflict buttons have accessible names, and the remaining 10.5px helper text is 11px.
- Release builds retry Apple's online stapler and Gatekeeper checks instead of failing on a dropped connection.

## [2026.11.7] - 2026-11-06

### Added

- A Code font setting under Diffs sets the monospace font for diffs, hashes and code; empty keeps the system font.

### Changed

- Selection follows the macOS list rule: the list you are working in (history, sidebar, PR inbox) shows a teal selection and other lists a neutral one, replacing the bright grey history row.
- The profile menu is now a switcher with a one-line identity warning; creating and editing profiles moved to Settings › Profiles.
- The launcher lists Open, Clone and Create as compact rows with shortcuts, giving recent repositories the width.
- The PR inbox nav matches the repository sidebar and drops the status filters that repeated the list's groups; each group heading has Show only instead.
- Remove the coloured side bars from selected sidebar, palette, file and review rows, diff line highlights and callouts; selection now shows through the row highlight alone.
- Raise dashboard, Portainer, agent-note, profile-menu and operation-log text that was 7.5–10px to at least 11px, and give dashboard dialogs the standard label and field sizes.
- Show running workflow runs, the tile "Running" pill and guide writing with a static icon instead of a spinner that loops for minutes; loading skeletons no longer shimmer.
- The launcher headings use the 17px title size instead of 24px.
- Remove about 500 lines of CSS that no component used.

### Fixed

- Make code readable in diffs with both syntax themes: token and comment colours that fell to 1.1–3:1 (Tokyo Night comments, keywords on word highlights) now reach 4.5:1, word highlights are calmer, and a removed line paired with an unrelated added line (code replaced by a comment) is no longer covered in highlights.
- Make search fields, selects and inputs in the PR inbox, review search, repository inspector, workflow jobs and dashboard dialogs visible at rest and give them a full-strength focus ring.
- Show main-process errors without Electron's "Error invoking remote method" prefix, and stop the profile menu from also saying "No authenticated GitHub CLI accounts found" when the account lookup failed.
- Keep expanded graph references stable while hovering the overflow count, so tags do not flicker open and closed.
- When a pull is blocked by local changes, the operation log offers Review changes, Stash and retry pull, or resetting the local branch to its upstream instead of only showing the Git error.

## [2026.11.5] - 2026-11-05

### Changed

- Inbox rows show review guide and bug-scan state as compact icons with status dots again; the word labels made the columns wide and uneven. Starting either job still asks first.

## [2026.11.4] - 2026-11-05

### Fixed

- Restore compact dashboard workflow rows with consistently aligned status and time, keeping more runs visible across multiple tiles.
- Let repository tabs show their full project names when the strip has room instead of imposing a fixed width cap.
- Keep author avatars and initials visible on commit graph nodes without requiring hover or selection.
- Remove decorative cyan stripes from active repository tabs and selected commit rows; use the tab surface and row highlight to show selection.
- Increase selected commit-row contrast with a neutral highlight, brighter metadata and dark branch pills with light labels.
- Count only unfinished checks as pending, list merge conflicts under Needs action, and show them ahead of the Draft label.
- Escape no longer closes a pull request; closing a comment returns focus to the review. The Code tab opens with the header folded and keeps the checks status beside the tabs.
- Raise small pull request text to 11px, show running jobs in blue instead of amber, and stop deleted branches from raising the inbox warning.

### Added

- Summary lists what blocks a merge (conflicts, failing or running checks, draft, behind base), each with its fix: conflicting files and Resolve on GitHub, View checks, or Ready for review.
- Comment on pull request lines from the keyboard: arrow keys move a line cursor, Shift extends it, C opens the composer and Escape clears it.
- Files hidden by review filters stay in the Code tree, dimmed; open one to reveal it. The footer shows file coverage, one Show menu holds scope and filters, and blocks take Guide stop titles.
- Starting a review guide or bug scan from the inbox asks first. J/K move between inbox rows, and GitHub alert blocks (`[!NOTE]`, `[!WARNING]`…) render as callouts.
- Pull request line counts are split into code, tests, docs, config, and generated files. Hover or focus the line totals in the inbox or a pull request for a table of files and lines per kind.

## [2026.11.3] - 2026-11-05

### Changed

- Refresh the desktop workspace with native typography, a graphite frame, clearer selection and quieter commit graph nodes. Author avatars appear on hover or selection, and hollow rings distinguish merges.
- Adapt compact windows with a navigation rail and floating sidebar while preserving saved panel widths. Group settings into aligned rows and make workflow runs easier to compare in a compact ledger.
- Give code more room through a compact pull request header, readable diff changes, and clearer file and review navigation.

### Fixed

- Preserve comment drafts, focus and caret position while full-file context loads, and keep review navigation disabled while composing.
- Keep footer controls reachable by keyboard at 200% zoom, reveal active repository tabs after resizing, and retain graph width preferences when the window narrows.
- Explain clone failures and stash eligibility, avoid false inbox counts, and disable unavailable branch actions for empty repositories and unfinished operations.
- Render the full dependency graph for workflow jobs with matrix-expanded names.

## [2026.11.2] - 2026-11-04

### Added

- Pull requests open with Summary, Guide, Activity, and Code tabs. Summary shows author, branches, reviewers, a checks breakdown, merge readiness, and the description; Activity lists comments and reviews newest first, collapses runs of commits, and can hide bot comments; Code keeps the existing review sections.
- The review guide's stop list is a lane like the commit graph, showing read stops, the current stop, and what is ahead; note keys jump between code lines and their notes; merged pull requests show a merge mark instead of a green check.
- Review guide notes also appear inline in the Code tab with a link back to their stop, and the inbox guide button opens and writes the same guide; the separate AI brief is no longer offered for pull requests.
- File names in the review guide's prose are links with file icons that open the file in Code; inline code in comments uses a softer, lighter style.
- Write an AI review guide for a pull request: a tour of numbered stops in reading order with code excerpts, lettered notes, the calls a maintainer should judge, and questions to consider. Step with J/K, track read stops, and jump from any excerpt to its exact lines in Code and back.
- Open the current repository in a detected editor, terminal, or Finder from the toolbar or the command palette; Git Gud remembers the last application you chose.
- Show how many commits are waiting to be pulled and pushed beside Fetch and Push.
- Discard a single unstaged hunk from the file diff after a confirmation step.
- Use standard tab shortcuts from the new File and Window menus: ⌘T new tab, ⌘W close tab, ⇧⌘T reopen closed tab, ⌘1–⌘9 switch tab, ⌃Tab and ⌃⇧Tab for next and previous tab, ⌘O open repository, and ⌘, for Settings.
- Drag repository folders onto the window to open them in new tabs.
- Remember the window's size, position, and maximized or full-screen state between launches.
- Right-click a repository tab to close it, close other tabs, close tabs to the right, copy its path, or open it in your chosen application.
- Apply, pop, or drop a stash from its details header.
- Show when the repository was last fetched in the status bar.
- Explain why Commit is unavailable, show the ⌘↩ shortcut, and count the summary line against 72 characters.

### Changed

- Pull request views use one type scale: comment bodies, thread headers, sidebar meta, and guide notes are no longer rendered at 8–10.5px, and markdown headings stay at least as large as their text.
- Pending checks and running work are blue rather than amber; amber now means something needs attention. Drafts, closed pull requests, and unknown checks are shown in a muted tone. Focus rings and selected rows meet 3:1 contrast, and the guide rail uses the same selection style as other lists.
- The pull request detail follows T3 Code's layout: a crumb row with the title, status, author, and branches that folds away as you scroll, a segmented tab bar, and a centered column for Summary and Activity. Timeline threads sit flush in their review card, and the inbox header matches the pull request header.

### Fixed

- Write review guides even when Pi is not signed in, using the Claude Code CLI if it is installed.
- Diffs from other machines no longer break when that machine's Git uses mnemonic or no diff prefixes.
- Open pull requests in repositories where you lack write access; GitHub hides their merge settings, which previously failed the whole view.
- Returning from a pull request restores the inbox search, filters, expanded groups, and scroll position. Scope and repository filters now combine.
- The pull request inbox no longer suggests clearing filters when there are no pull requests, shows skipped checks separately, and keeps long status labels inside their column.
- Render buttons and fields with their intended sizes, colours, borders, and radii; a CSS cascade conflict was overriding their styles, which flattened button hierarchy, hid the start page action cards, and hid the syntax theme cards' selected state.
- Show destructive confirmations such as Delete branch, Discard all, Drop stash, and Force push as red danger buttons, and mark the Discard all changes icon as destructive.
- Focus a dialog's first field when it opens so you can type a branch or tag name immediately, return focus to the control that opened the dialog, and drop the focus ring around whole dialogs.
- Keep the command palette at a stable width while typing, align result categories in a column, and remove the clipped focus box around its search field.
- Give each command dialog an icon that matches its action instead of a success checkmark, and show informational dialogs with a single acknowledgement button.
- Use the same avatar colour and round shape for an author in the graph and in commit details, make graph initials legible, and format commit dates like the rest of the app.
- Show where commit identities come from in plain language (Repository config, Global config, or Git Gud profile).
- Explain in plain language when a chosen or dropped folder is not a Git repository, or is a file.
- Show Git's error text for failed operations without Electron's “Error invoking remote method …” prefix.
- Disable Fetch and Push in repositories without remotes and explain how to add one.
- Show sidebar ahead/behind counts as ↑ and ↓ with a tooltip, and pluralize the stash count in the status bar.
- Keep branch names and change counts readable in narrow windows, label the default diff layout setting, group the new profile name and email fields, and avoid single-word last lines in descriptions.

## [2026.10.16] - 2026-10-21

### Changed

- Collapse skipped jobs in workflow run summaries by default, folding them into one expandable card per dependency level and a single sidebar row. Search matches and a selected skipped job stay visible.
- Fit the workflow run header on one line and show run status, trigger, duration, and commit inline beside the workflow name.

## [2026.10.15] - 2026-10-20

### Added

- View other computers' local branches, unpushed commits, and uncommitted changes in the repository graph over read-only SSH.
- Add computers from Tailscale in Settings, test their connection, and inspect staged, unstaged, and untracked file diffs without changing the remote checkout. Remote inspection requires Git 2.45 or newer.
- Keep the last machine snapshot visible when a computer goes offline, and hide individual machines from the graph.
- Group working changes by directory and stage a folder's files together.
- Show added and deleted line counts in pull request lists and review headers.

## [2026.10.13] - 2026-10-14

### Added

- Show an orange count of running GitHub Actions workflows on the Dashboards tab, counting shared runs once across dashboards and preserving unread failure alerts.

### Fixed

- Keep commit history responsive while linked worktrees load slowly.

## [2026.10.12] - 2026-10-08

### Fixed

- Keep HTML screenshots inside GitHub-style pull request table cells.
- Close image previews when clicking the backdrop while keeping image and gallery navigation clicks inside the preview.
- Resolve Pi through the login shell on macOS and Linux so AI brief and Bug finder can use the terminal's installation and agent directory. Preserve explicit overrides and reread configuration on retry.
- Identify the Pi executable and agent directory when OpenAI token refresh fails instead of assuming the login has expired.

## [2026.10.10] - 2026-10-08

### Fixed

- Explain how to renew an expired OpenAI login when AI guide or Bug finder fails.
- Allow Pi to recover from interrupted responses before reporting a failed investigation.
- Align the AI guide and Bug finder status dots in the review sidebar and use consistent status colors.

## [2026.10.8] - 2026-10-06

### Fixed

- Allow repository cleanup after the comparison branch advances, rechecking selected branches against its newer history while preserving protections and revision checks.
- Refresh a failed cleanup review directly while retaining unchanged selected branches, stashes, and worktrees.

## [2026.10.7] - 2026-10-06

### Changed

- Disable Intel macOS builds in GitHub Actions. Releases continue to include Apple Silicon macOS and Windows x64 artifacts.

## [2026.10.6] - 2026-10-06

### Added

- Clean up old branches, stashes, and worktrees with a Simple view for age-based rules and an Advanced view for individual review, search, and filtering.
- Select all eligible visible table rows or use Shift-click to select a range.
- Retain recovery refs and provide restore commands for deleted stashes and removed worktrees. Protect current, open, locked, and dirty worktrees.

### Fixed

- Refresh maintenance results automatically after valid age or comparison-branch changes so selection becomes available without a manual rescan.

## [2026.10.3] - 2026-10-03

### Fixed

- Validate macOS releases with the current distribution readiness check, preserving signature, signing identity, bundle identity, and notarization validation.

## [2026.10.2] - 2026-10-03

### Changed

- Fetch open repositories in the background, including while Git Gud is minimized, and let user Git actions interrupt automatic fetches.
- Share filesystem watchers across tabs and linked worktrees to reduce overhead in large repositories.
- Skip status and history reloads when an automatic fetch leaves repository references unchanged.

### Fixed

- Keep repository reads and staging responsive during slow automatic fetches.
- Keep remote history current when a fetch finishes during an existing history load.
- Preserve working-file notifications during automatic fetches and continuous or overflowing filesystem event batches.
- Back off after failed automatic fetches and avoid reloads caused by transient Git lock files.

## [2026.9.12] - 2026-09-18

### Added

- Render Mermaid diagrams in pull-request discussions and filter diagram source blocks out of the image gallery.
- Expand or resize the AI brief sidebar while reviewing a pull request.
- Dismiss pull-request suggestions from the inbox.

### Changed

- Show full-size dashboard tile previews while rearranging the dashboard.
- Limit pull-request suggestions to activity from the last 12 hours.

### Fixed

- Allow draft review comments to be reopened and edited.
- Stream Bug finder events without retaining the full process output in memory.

## [2026.9.9] - 2026-09-11

### Added

- Copy a diagnostic and repair prompt when repository corruption prevents the overview or commit graph from loading. The prompt asks an AI agent to preserve local work before attempting repairs.
- Write general pull-request comments in a collapsible composer.
- Open images from pull-request discussions and review threads in the image gallery.

### Fixed

- Load supported images from private repositories in pull-request descriptions, comments, and reviews using the selected GitHub profile.

## [2026.9.8] - 2026-09-09

### Added

- Run Bug finder from the pull-request inbox or review view, inspect evidence-backed findings, and select which findings to post as review comments.
- Copy a self-contained investigation prompt for an AI agent. The local Git Gud CLI can add, update, dismiss, restore, or remove findings with revision and version checks.
- Open evidence file references in the selected code editor at the reviewed revision, including supporting files outside the diff. Cursor and VS Code jump to the referenced line.

### Changed

- Render Bug finder explanations and evidence as readable messages with file chips, headings, lists, tables, and highlighted code blocks with copy and wrap controls.
- Reuse PR syntax themes and expandable surrounding context for finding code snippets.
- Clarify AI review mode and move AI brief controls into the PR header.
- Smooth the AI guide status ring animation.

### Fixed

- Keep inline comment typing responsive in large diffs.
- Preserve code wrapping when findings refresh, and center file chips within message text.

## [2026.9.7] - 2026-09-09

### Fixed

- Fixed AI brief failures caused by valid links to unchanged context lines. Summary ranges can include context while still covering a change within one diff hunk.
- Give AI brief generation explicit diff line coordinates and one correction attempt for invalid output, preserving explanations instead of silently dropping them.
- Keep context-line links visible and navigable in the AI brief.

### Changed

- Made failed AI brief indicators more visible with a stronger red book icon and a larger status dot.

## [2026.9.6] - 2026-09-08

### Changed

- Replaced bouncing AI guide status dots with fixed dots and synchronized progress rings, including guides that start later. Respects reduced motion preferences.
- Added hover and keyboard-focus tooltips explaining AI guide status and available actions.

## [2026.9.5] - 2026-09-08

### Added

- Added AI guide status indicators to the pull-request inbox, with direct access to a pull request's guide.

### Changed

- Organized AI briefs into review layers with summaries linked to changed code ranges and ranked by complexity. Review progress stays attached to the original code chunks.
- Aligned comment counts in the pull-request inbox for easier scanning.

### Fixed

- Return to the pull-request dashboard immediately after a successful merge while the inbox refreshes in the background.

## [2026.9.3] - 2026-09-08

### Changed

- Shortened copy in the repository start page, settings, Codex dialog, and AI review guide. Simplified settings controls and the Codex dialog styling.

### Fixed

- Made AI review-guide links distinguish files with the same name by including enough parent folders. Tooltips now show the full path and line number when available.

## [2026.9.2] - 2026-09-07

### Changed

- Reworked the AI guide into a whole-PR walkthrough with Back and Next block, short context that stays visible, and links to relevant code. Inline explanations appear where useful without filling every block with commentary.
- Added independent Focus, Review, and Skim rankings for blocks and files. Apply AI order when ready; guide navigation leaves viewed progress unchanged.
- Switched AI guide and commit-message generation to GPT-6 Astra with medium thinking.
- Made review sidebars expandable and added all-files navigation, including access to files hidden by review filters. Removed search from the review file tree.

### Fixed

- Kept the current guide, selection, and applied order available during rebuilding. Updated ordering waits for explicit application, and source changes invalidate stale guidance.
- Kept guide links within visible added lines and canceled old code jumps and highlights when navigating to another block or opening search.

## [2026.9.1] - 2026-09-07

### Changed

- Reworked the pull-request inbox into a compact queue with search, review-request and author scopes, repository filters, and groups ordered by the next action.
- Gave pull-request reviews more vertical code space with a 40px command bar and a shared sidebar for review blocks, file structure, and progress. The selected file follows code scrolling, and Viewed & next keeps the review moving.
- Moved pull-request details, comments, review submission, and merge confirmation into hideable side panels. Panels preserve drafts when closed and overlay the code on smaller windows.
- Reduced repository tab favicons to 16px.

### Added

- Added a pull-request image gallery for attachments in descriptions, comments, and review summaries.
- Added a reviewer picker to request or remove reviewers, with an Add reviewer action when nobody is assigned.
- Added a branch context-menu action that pushes the branch, creates the suggested version tag, and then pushes that tag in order.

### Fixed

- Added explicit Retry actions for repository and commit-detail loading errors, separate from dismissing operation errors.
- Clarified staged and unstaged empty states and added Stage all when changes are available to include in the next commit.

## [2026.8.18] - 2026-08-31

### Added

- Added repository favicons to tabs, with local icon discovery for standard project and monorepo layouts and a folder fallback when no icon exists.

## [2026.8.17] - 2026-08-30

### Added

- Added the optional Codex Agent Notes workflow: install its managed skill from Settings, attach validated reviewer context to added lines, and show matching notes inline with hide and reopen controls.
- Added Command/Ctrl+Enter submission for inline review comments.
- Added a one-time, version-specific changelog popup after Git Gud installs a new release.

### Changed

- Hardened copied review prompts so finding text, file paths, and code excerpts remain untrusted input and only verified current issues are fixed.
- Reworked the README around whole-change review, refreshed its screenshots, and documented the Agent Notes workflow.

### Fixed

- Made the pull-request sidebar entry close the active inbox or review when selected again.

## [0.4.22] - 2026-07-28

### Changed

- Consolidated pull-request identity, status, overview, and actions into a compact header so the file review remains taller.
- Reduced review loading and selected-unit chrome while preserving responsive access to pull-request context and discussion.

### Added

- Added persistent, profile-scoped dashboards with configurable GitHub Actions tiles for multiple projects.
- Added automatic live refresh, explicit running/failure/success states, and browser links for individual workflow runs.

### Fixed

- Made detected GitHub CLI account rows save and activate the selected profile immediately, so dashboards no longer require a second confirmation click.
- Tightened GitHub Actions dashboard rows, removed redundant tile metadata, and reduced the dashboard header to its name and compact icon actions.

## [0.4.10] - 2026-07-24

### Added

- Expanded pull-request review with the PR description, general discussion, local draft line comments and replies, review submission, and repository-aware merge controls.
- Added the asynchronous AI walkthrough to pull-request reviews, using the exact GitHub patch plan to summarize intent and rank the existing review groups without blocking the diff.

### Changed

- Made the review file tree resizable by pointer or keyboard and remembered its width per repository.
- Reduced relationship-scoring work for large generated snapshots by normalizing each changed chunk once.

## [0.4.9] - 2026-07-23

### Added

- Added a toggleable Pierre file tree to the right side of reviews, with changed-file statuses, search, and file selection that navigates to the matching review group and diff.

### Changed

- Let review mode use the commit-detail panel space so diffs remain readable with the file tree open, restoring commit details when review closes.
- Remembered file-tree visibility per repository and kept review keyboard navigation from intercepting tree interactions.

## [0.4.8] - 2026-07-23

### Added

- Added whole-branch reviews with context-based grouping, fast navigation, and expandable nearby diff blocks.
- Added a focused pull-request inbox and pull-request review flow backed by live GitHub data.
- Added an optional asynchronous AI walkthrough that ranks existing review groups, summarizes intent, explains changes, and reports only evidence-backed issues while the diff remains usable.

### Changed

- Simplified the review header around the selected commit, branch, working directory, or pull request, with consolidated filters, progress, diff layout, and AI controls.
- Improved review grouping for related symbol extensions and matching references.

### Fixed

- Restored live pull-request inbox data and clearer return navigation from pull-request review states.
- Kept generated AI walkthrough copy harness agnostic.
- Resumed AI guide cache pruning after long-running jobs complete.

## [0.4.6] - 2026-07-21

### Fixed

- Kept truncated branch and tag labels contained within their graph column instead of expanding over commit lanes on hover or focus.
- Scoped working-directory WIP rows to the currently opened worktree so dirty linked worktrees no longer appear in a clean repository graph.

## [0.4.5] - 2026-07-21

### Added

- Added an editable conflict resolver with ours/theirs previews, per-marker choices, manual output editing, deletion support, and save-and-stage navigation across unresolved files.
- Added a guarded reset-to-remote flow for same-named or diverged local branches, including undo metadata when the branch tip moves.
- Added linked-worktree working-directory rows and worktree reference chips to the commit graph.
- Added automatic and manual update checks for packaged macOS builds, with background downloads and a restart-to-install prompt.
- Added automatic signed macOS updates with background downloads, restart prompts, and a manual update check.

### Changed

- Refined commit-graph sizing, lanes, references, side-panel layout, and diff highlighting to better match the target graph design.

### Fixed

- Preserved structured conflict state across merge, rebase, cherry-pick, revert, and stash operations so conflicted files open directly in the resolver.
- Showed branch-chip loading feedback while the checked-out branch fast-forwards from its remote.
- Stabilized graph switching and repository queries when activating linked worktrees.

## [0.4.4] - 2026-07-20

### Fixed

- Resolved remote branch activation by exact local tracking-branch identity when several local branches share the same upstream.
- Preserved renamed tracking-branch activation while requiring an explicit checkout when multiple renamed candidates are ambiguous.

## [0.4.2] - 2026-07-16

### Added

- Added GraphQL-aware, syntax-backed review relationships and story clustering powered by Tree-sitter.
- Added inline tag creation from a commit's context menu, contained within the branch/tag column.

### Changed

- Improved review grouping, contextual rendering, generated-file filtering, and syntax cache invalidation.

## [0.3.2] - 2026-07-15

### Changed

- Bounded the Gravatar URL cache and deferred commit-search indexing until search is opened.
- Reduced large-sidebar rendering work and made stageable patch parsing scale linearly with hunk count.
- Capped sparse multi-commit detail pipelines to lower peak Git subprocess and memory pressure.

## [0.3.1] - 2026-07-15

### Changed

- Bounded per-repository Git read concurrency, prioritized queued mutations, and added cancellation deadlines with bounded progress and error buffering.
- Reduced checkout, conflict inspection, and working-tree mutation subprocess work while batching and capping bulk cherry-pick preflight.
- Replaced recursive Git metadata watching with targeted native watchers and mutation-aware refresh coalescing.

### Fixed

- Prevented stale commit and file selection responses from overriding newer renderer selections.
- Preserved working-directory rename metadata without reloading immutable history and flushed deferred selection persistence on quit.
- Scoped busy state per repository and blocked file or hunk actions while a mutation is active.

## [0.3.0] - 2026-07-14

### Added

- Multi-commit inspection with aggregate metadata, combined file changes, and contiguous or per-commit diff previews.
- Shift-range selection in the commit graph with synchronized selection details.
- A diff context-menu handoff that opens a prefilled Codex task for the active repository, selected code, revision, and follow-up question.

### Fixed

- Preserved rename and copy paths while combining file changes across selected commits.
- Rejected invalid, duplicate, or oversized commit selections before invoking Git.

## [0.2.1] - 2026-07-14

### Fixed

- Display the packaged application version in the status bar instead of a placeholder version.

## [0.2.0] - 2026-07-14

### Added

- Multi-select commit workflows for ordered cherry-picks and contiguous commit squashing.
- Commit-history search and expanded branch lifecycle actions.
- Per-profile workspace state for open tabs, recent repositories, and GitHub CLI identities.

### Changed

- Improved commit ordering, date presentation, branch-label display, and commit-detail layout.
- Polished repository navigation, graph interactions, and operation feedback.

### Fixed

- Prevented commit-detail content from overflowing or losing access to file changes.
- Hardened bulk Git operation validation and undo behavior.

## [0.1.0] - 2026-07-14

### Added

- Local-first repository tabs with restored workspaces and per-repository Git profiles.
- Virtualized commit history with branch, remote, tag, worktree, stash, and working-directory context.
- Commit details, file trees, syntax-highlighted unified and split diffs, and precise staging workflows.
- Everyday Git operations, interactive rebase, conflict recovery, progress reporting, and safe local undo.
- Keyboard navigation, command palette, repository inspection, and responsive panels.
- Pull-request and `main` branch CI for linting, tests, type checking, and production builds.
- Tag-driven GitHub Releases with Apple Silicon and Intel macOS application archives and SHA-256 checksums.

### Changed

- Clarified that macOS is the currently supported release platform rather than an architectural limitation of the project.
