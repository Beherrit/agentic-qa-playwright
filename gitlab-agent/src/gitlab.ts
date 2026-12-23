import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Project, Tests } from './contracts.ts';
import { git } from './survey.ts';

export type MR = {
  iid: number; source_project_id: number; target_project_id: number;
  state: string; sha: string; source_branch: string; target_branch: string;
  title: string; description: string | null; draft: boolean;
  diff_refs?: { base_sha: string; head_sha: string };
  merge_commit_sha?: string; squash_commit_sha?: string;
};
export type Event = { project: number; iid: number; sha: string };
export type Task = {
  event: Event; parent: MR; branch: string; previous: MR | null; replay: boolean;
};
export type API = <T>(path: string, method?: string, body?: object) => Promise<T>;
export const sha = (value: string) => {
  if (!/^[a-f0-9]{40}$/.test(value)) throw new Error('Expected a full Git SHA');
  return value;
};

export function client(id: number, token: string): API {
  if (!token || !Number.isSafeInteger(id) || id < 1) throw new Error('Missing project or credentials');
  return async (path, method = 'GET', body) => {
    const response = await fetch(`https://gitlab.com/api/v4/projects/${id}${path ? "/" + path : ""}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'PRIVATE-TOKEN': token, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GitLab ${method} ${path} failed (${response.status})`);
    return response.json();
  };
}

export async function resolveTask(api: API, event: Event, project: Project): Promise<Task | null> {
  const replay = !event.iid;
  const head = sha(event.sha);
  let iid = event.iid;
  if (replay) {
    const parents = await api<MR[]>(`repository/commits/${head}/merge_requests?per_page=100`);
    const matching = parents.filter(m => m.state === 'merged' && m.target_branch === project.target &&
      [m.merge_commit_sha, m.squash_commit_sha, m.sha].includes(head) && !m.source_branch.startsWith('qa-agent/'));
    if (matching.length !== 1) return null;
    iid = matching[0].iid;
  }
  const parent = await api<MR>('merge_requests/' + iid);
  if (parent.source_project_id !== event.project || parent.target_project_id !== event.project ||
      parent.target_branch !== project.target || parent.source_branch.startsWith('qa-agent/') ||
      parent.state !== (replay ? 'merged' : 'opened')) return null;
  if (!replay && (parent.sha !== head || parent.diff_refs?.head_sha !== head)) return null;
  if (replay && ![parent.merge_commit_sha, parent.squash_commit_sha, parent.sha].includes(head)) return null;
  const branch = 'qa-agent/mr-' + iid;
  const existing = await api<MR[]>(`merge_requests?scope=all&state=all&source_branch=${encodeURIComponent(branch)}`);
  const previous = existing.find(m => m.source_project_id === event.project) ?? null;
  if (previous) {
    if (previous.state !== 'opened' || !previous.draft ||
        !previous.description?.includes(`<!-- qa-agent ${iid} ${sha(previous.sha)} -->`) ||
        ![parent.source_branch, project.target].includes(previous.target_branch))
      throw new Error('Companion was edited, closed or already published. Review it manually.');
  }
  if (replay && !previous) return null;
  if (!replay && previous?.description?.includes('at ' + head + '.')) return null;
  return { event, parent, branch, previous, replay };
}

export async function withRepository<T>(api: API, token: string, task: Task, fn: (root: string, push: (commit: string) => void) => T) {
  const { http_url_to_repo: url } = await api<{ http_url_to_repo: string }>('');
  if (!/^https:\/\/gitlab\.com\/[\w./-]+\.git$/.test(url)) throw new Error('Unexpected GitLab host');
  const root = mkdtempSync(join(tmpdir(), 'qa-repo-'));
  const auth = Buffer.from('oauth2:' + token).toString('base64');
  const remote = (...args: string[]) => execFileSync('git', args, {
    cwd: root, stdio: 'pipe', timeout: 240000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + auth,
      GIT_CONFIG_KEY_1: 'http.followRedirects', GIT_CONFIG_VALUE_1: 'false' },
  });
  try {
    git(root, 'init', '--bare', '-q');
    const { parent, branch, previous, replay, event } = task;
    const ref = replay ? 'refs/heads/' + parent.target_branch : `refs/merge-requests/${parent.iid}/head`;
    remote('fetch', '--no-tags', '--quiet', url, ref + ':refs/heads/input',
      ...(previous ? [`refs/heads/${branch}:refs/heads/previous`] : []));
    if (git(root, 'rev-parse', 'refs/heads/input').trim() !== event.sha ||
        previous && git(root, 'rev-parse', 'refs/heads/previous').trim() !== previous.sha)
      throw new Error('Branch advanced. Discarding stale pipeline.');
    return fn(root, (commit: string) => {
      const dest = 'refs/heads/' + branch;
      remote('push', `--force-with-lease=${dest}:${previous?.sha ?? ''}`, url, sha(commit) + ':' + dest);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function archive(root: string, head: string, dest: string) {
  const tree = git(root, 'ls-tree', '-r', '-z', sha(head)).split('\0').filter(Boolean);
  if (tree.some(item => !/^100(?:644|755) blob /.test(item))) throw new Error('Links and submodules need a custom checkout');
  git(root, '-c', 'core.autocrlf=false', 'archive', '--format=tar', '--output=' + dest, head);
}

export function commitTests(root: string, base: string, task: Task, tests: Tests, metadata: string) {
  git(root, 'read-tree', sha(base));
  for (const file of [...tests.cases, ...tests.pages]) {
    if (git(root, 'ls-tree', base, '--', file.path)) throw new Error('Path collision on base: ' + file.path);
    const hash = execFileSync('git', ['hash-object', '-w', '--stdin'], {
      cwd: root, input: file.content + '\n', encoding: 'utf8',
    }).trim();
    git(root, 'update-index', '--add', '--cacheinfo', '100644', hash, file.path);
  }
  const tree = git(root, 'write-tree').trim();
  const changed = git(root, 'diff', '--name-only', '-z', base, tree).split('\0').filter(Boolean);
  if (changed.length !== tests.pages.length + tests.cases.length ||
      git(root, 'diff', '--name-only', '--diff-filter=a', base, tree)) throw new Error('Expected additions only');
  const subject = `Test the feature in !${task.parent.iid}`;
  return git(root, '-c', 'user.name=QA Agent', '-c', 'user.email=qa-agent@users.noreply.gitlab.com',
    'commit-tree', tree, '-p', base, '-m', subject, '-m', 'QA-Plan: ' + metadata).trim();
}

export async function companion(api: API, task: Task, commit: string, link: string) {
  const { previous, parent, replay, branch } = task;
  const body = {
    title: `${replay ? '' : 'Draft: '}Tests for !${parent.iid}`,
    target_branch: replay ? parent.target_branch : parent.source_branch,
    description: [
      `Tests for !${parent.iid} at ${sha(parent.sha)}. [QA evidence](${link})`,
      replay ? 'Replayed on the merged target and checked again. Review before merging.' :
        'Wait for the developer MR to merge and the target pipeline to replay these tests.',
      `<!-- qa-agent ${parent.iid} ${sha(commit)} -->`,
    ].join('\n\n'),
  };
  if (previous) return api('merge_requests/' + previous.iid, 'PUT', body);
  return api('merge_requests', 'POST', { ...body, source_branch: branch, remove_source_branch: true });
}
