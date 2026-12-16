export type GitLogCommit = {
  sha: string;
  parentShas: string[];
  authorName: string;
  authorEmail: string;
  authoredAt: string;
  committedAt: string;
  refs: string[];
  subject: string;
  body: string;
};

const LOG_FIELD_COUNT = 9;

export function parseGitLog(output: string): GitLogCommit[] {
  const tokens = output.split('\0');
  const commits: GitLogCommit[] = [];

  if (tokens[tokens.length - 1] === '') {
    tokens.pop();
  }

  const limit = tokens.length - LOG_FIELD_COUNT;

  for (let index = 0; index <= limit; index += LOG_FIELD_COUNT) {
    const sha = tokens[index];

    if (!sha) {
      continue;
    }

    const parents = tokens[index + 1];
    const refs = tokens[index + 6];

    commits.push({
      sha,
      parentShas: !parents ? [] : parents.includes(' ') ? parents.split(' ').filter(Boolean) : [parents],
      authorName: tokens[index + 2],
      authorEmail: tokens[index + 3],
      authoredAt: tokens[index + 4],
      committedAt: tokens[index + 5],
      refs: refs ? refs.split(', ').filter(Boolean) : [],
      subject: tokens[index + 7],
      body: tokens[index + 8]
    });
  }

  return commits;
}
