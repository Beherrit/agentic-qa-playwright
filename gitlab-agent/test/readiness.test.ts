import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dependencies } from '../src/dependencies.ts';
import { queue } from '../src/portfolio.ts';
import { readiness, render } from '../src/readiness.ts';
import { fixture } from './fixture.ts';

const meta = { project: '1', iid: 5, sha: 'a'.repeat(40), title: 'Checkout', mode: 'verify' };
const sources = ['src/price.js'];
const graph = dependencies(new Map([
  ['src/price.js', 'import {fee} from "./fees";'],
  ['src/fees/index.ts', 'export const fee = 5;'],
  ['src/cart.tsx', '// import "./wrong" \nimport { price } from "./price";'],
  ['src/other.js', 'const x = require("./missing");'],
]), sources);
const evidence = fixture.tests.cases.flatMap(c => ['baseline','fault','restored']
  .map(run => ({ id: c.id, run, result: run === 'fault' ? 'assertion' : 'green' })));
const input = { sources, graph, plan: fixture, results: { passed: true, evidence } };

test('resolves imports and direct consumers with line numbers, ignoring comments', () => {
  assert.deepEqual(graph.links, [
    { importer: 'src/price.js', imported: 'src/fees/index.ts', line: 1 },
    { importer: 'src/cart.tsx', imported: 'src/price.js', line: 2 },
  ]);
  assert.equal(graph.unresolved, 1);
});

test('green requires complete named evidence, with no unresolved review work', () => {
  assert.equal(readiness(meta, input).state, 'Checks passed');
  assert.equal(readiness(meta, { ...input, sources: [...sources, 'src/new.ts'] }).state, 'Needs review');
  assert.equal(readiness(meta, { ...input, results: undefined }).state, 'No evidence');
  assert.equal(readiness(meta, { ...input, results: { passed: true, evidence: evidence.slice(1,3) }}).state, 'Blocked');
  assert.equal(readiness(meta, { ...input, blockers: ['Weak assertion'] }).state, 'Blocked');
  assert.equal(readiness(meta, { ...input, graph: undefined }).state, 'Needs review');
  const html = render([readiness({ ...meta, title: '</script><script>alert(1)</script>' }, input)]);
  assert.ok(!html.includes('<script>alert'));
  assert.ok(!html.includes(fixture.tests.cases[0].content));
});

test('22 project queue excludes forks and bot MRs, reports denied access and rejects stale evidence', async () => {
  const settings = Object.fromEntries(Array.from({length:22}, (_, i) => [String(i+1), {target:'main'}]));
  const get = async <T>(route: string) => {
    const id = Number(route.split('/')[0]);
    if (route.startsWith('99/pipelines?')) return [1,2,3,4].map(n => ({
      id: n, name: `QA ${n} !5 ${n===3?'old-sha':meta.sha}`, status: n===4?'running':'success',
    })) as T;
    if (route.includes('/jobs?')) return [{id:6, name:'readiness', status:'success'}] as T;
    if (route.endsWith('/readiness.json')) return readiness(meta,input) as T;
    if (id === 22) throw new Error('denied');
    const mr = { ...meta, source_project_id:id, source_branch:'feature' };
    return [mr,{...mr,source_branch:'qa-agent/mr-5'},{...mr,source_project_id:100}] as T;
  };
  const { reports, warnings } = await queue(settings,'99','main',get);
  assert.equal(reports.length,21);
  assert.equal(warnings.length,1);
  assert.match(warnings[0], /22/);
  assert.equal(reports.filter(r=>r.state==='Checks passed').length,1);
  assert.equal(reports.find(r=>r.project==='2')?.state,'No evidence');
  assert.equal(reports.find(r=>r.project==='3')?.state,'No evidence');
  assert.equal(reports.find(r=>r.project==='4')?.state,'Running');
});
