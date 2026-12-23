import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, survey } from '../src/survey.ts';
import { archive, commitTests, companion, resolveTask, type API, type MR, type Task } from '../src/gitlab.ts';
import { manifest, replayPlan } from '../src/replay.ts';
import { verify, type Evidence } from '../src/verify.ts';
import { scan } from '../src/dependencies.ts';
import { fixture, project } from './fixture.ts';

const feature = '1'.repeat(40);
const merged = '2'.repeat(40);
const draft = '3'.repeat(40);
const parent: MR = {
  iid: 12, source_project_id: 4, target_project_id: 4, state: 'opened', source_branch: 'feature',
  target_branch: 'main', title: 'Free shipping', description: '', draft: false, sha: feature,
  diff_refs: { base_sha: '0'.repeat(40), head_sha: feature },
};
const previous = {
  ...parent, iid: 13, draft: true, sha: draft, source_branch: 'qa-agent/mr-12', target_branch: 'feature',
  description: `<!-- qa-agent 12 ${draft} -->`,
};
const event = { project: 4, iid: 12, sha: feature };
const task: Task = { parent, event, branch: 'qa-agent/mr-12', replay: false, previous: null };

function mock(mr: MR, existing: MR[] = []): API {
  return async <T>(path: string) => {
    if (path.startsWith('repository/commits/')) return [mr] as T;
    if (path.startsWith('merge_requests?')) return existing as T;
    assert.equal(path, 'merge_requests/12');
    return mr as T;
  };
}

test('ignore stale, forked, recursive, wrong-target and duplicate events', async () => {
  assert.deepEqual(await resolveTask(mock(parent), event, project), task);
  for (const override of [{ source_project_id: 99 }, { sha: draft }, { state: 'closed' },
    { target_branch: 'release' }, { source_branch: 'qa-agent/mr-11' }]) {
    assert.equal(await resolveTask(mock({ ...parent, ...override }), event, project), null);
  }
  const duplicate = { ...previous, description: previous.description + ' at ' + feature + '.' };
  assert.equal(await resolveTask(mock(parent, [duplicate]), event, project), null);
  await assert.rejects(resolveTask(mock(parent, [{ ...previous, sha: merged }]), event, project), /edited/);
});

test('draft targets feature first, then the same companion targets main', async () => {
  const calls: [string, string, object][] = [];
  const record: API = async <T>(path: string, method?: string, body?: object) => {
    calls.push([path, method!, body!]);
    return {} as T;
  };
  await companion(record, task, draft, 'pipeline');
  const after = { ...parent, state: 'merged', squash_commit_sha: merged };
  const replay = await resolveTask(mock(after, [previous]), { ...event, iid: 0, sha: merged }, project);
  assert.ok(replay);
  await companion(record, replay, '4'.repeat(40), 'pipeline');
  assert.deepEqual(calls.map(([p, m]) => [p, m]), [['merge_requests', 'POST'], ['merge_requests/13', 'PUT']]);
  assert.match(JSON.stringify(calls[0][2]), /Draft:.*"target_branch":"feature"/);
  assert.match(JSON.stringify(calls[1][2]), /"target_branch":"main"/);
  assert.doesNotMatch(JSON.stringify(calls[1][2]), /Draft:/);
});

function repository(work: string) {
  const repo = join(work, 'pilot');
  mkdirSync(repo);
  const run = (...args: string[]) => git(repo, ...args).trim();
  run('init', '-q', '-b', 'main');
  run('config', 'user.name', 'Demo');
  run('config', 'user.email', 'demo@example.invalid');
  run('config', 'commit.gpgsign', 'false');
  run('config', 'core.autocrlf', 'false');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'package.json'), '{"type":"module","devDependencies":{"@playwright/test":"*"}}\n');
  writeFileSync(join(repo, 'src/price.js'), 'export function deliveryFee(subtotal) {\n  return 5;\n}\n');
  run('add', '.');
  run('commit', '-qm', 'before');
  const base = run('rev-parse', 'HEAD');
  run('switch', '-q', '-c', 'feature');
  writeFileSync(join(repo, 'src/price.js'), 'export function deliveryFee(subtotal) {\n  return subtotal >= 50 ? 0 : 5;\n}\n');
  run('commit', '-qam', 'feature');
  const head = run('rev-parse', 'HEAD');
  run('switch', '-q', 'main');
  run('merge', '--squash', 'feature');
  writeFileSync(join(repo, 'other.txt'), 'unrelated change\n');
  run('add', '.');
  run('commit', '-qm', 'squashed');
  const target = run('rev-parse', 'HEAD');
  const bare = join(work, 'bare.git');
  run('clone', '--bare', repo, bare);
  return { bare, base, head, target };
}

test('squash replay uses only new files and preserves other target changes', t => {
  const work = mkdtempSync(join(tmpdir(), 'qa-squash-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const { bare, head, target } = repository(work);
  const commit = commitTests(bare, head, task, fixture.tests, manifest(fixture, 'playwright'));
  const live = { ...task, replay: true, parent: { ...parent, sha: head }, previous: { ...previous, sha: commit },
    event: { ...event, iid: 0, sha: target } };
  const { plan } = replayPlan(bare, live, project);
  assert.deepEqual(plan.tests, fixture.tests);
  const next = commitTests(bare, target, live, plan.tests, manifest(plan));
  assert.equal(git(bare, 'rev-parse', next + '^').trim(), target);
  assert.deepEqual(git(bare, 'diff', '--name-only', target, next).trim().split('\n'),
    [...fixture.tests.cases, ...fixture.tests.pages].map(f => f.path).sort());
  assert.throws(() => commitTests(bare, next, live, plan.tests, manifest(plan)), /collision/);
  assert.throws(() => replayPlan(bare, { ...live, parent }, project), /different feature/);
});

test('real Node assertion catches the regression and weak test survives, blocking publication', t => {
  const work = mkdtempSync(join(tmpdir(), 'qa-test-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const { bare, base, head } = repository(work);
  const context = survey(bare, base, head, project);
  assert.equal(scan(bare, head, Object.keys(context.changed)).scanned, 1);
  assert.deepEqual(context.changed, { 'src/price.js': [2] });
  assert.equal(context.detected.selected, 'playwright');
  const tar = join(work, 'pilot.tar');
  archive(bare, head, tar);
  const plan = structuredClone(fixture);
  plan.tests.pages = [];
  plan.tests.cases.length = plan.sabo.faults.length = plan.analysis.gaps.length = 1;
  const config = { ...project, setup: [] };
  assert.deepEqual(verify(tar, config, context, plan).map(e => e.result), ['green', 'assertion', 'green']);
  assert.deepEqual(verify(tar, config, context, plan, true).map(e => e.run), ['merged']);
  const weak = plan.tests.cases[0];
  weak.content = weak.content.replace('deliveryFee(50)', 'deliveryFee(51)');
  const evidence: Evidence[] = [];
  assert.throws(() => verify(tar, config, context, plan, false, evidence), /fault yielded green/);
  assert.equal(evidence.length, 2);
});
