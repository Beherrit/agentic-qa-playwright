import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, generate } from '../src/ai.ts';
import { type Survey, detect } from '../src/contracts.ts';
import { Profile, customers, matchJourneys } from '../src/customers.ts';
import { readiness } from '../src/readiness.ts';
import { fixture, project } from './fixture.ts';

const source = 'src/price.js';
const graph = { scanned: 2, total: 2, unresolved: 0, links: [
  { importer: 'src/checkout.jsx', imported: source, line: 3 },
] };
const checkout = customers('checkout-demo', [source], graph)!;
const survey: Survey = {
  customers: checkout, changed: { [source]: [2] }, diff: '+return subtotal >= 50 ? 0 : 5;',
  examples: { [source]: 'export function fee() {}' }, inventory: [], detected: detect(['playwright.config.ts'], ''),
  pages: project.pages, suites: project.suites,
};
const mr = { title: 'Free delivery', description: '' };

test('customer scope is opt-in, path bounded and includes direct callers', () => {
  assert.equal(customers(undefined, [source]), undefined);
  assert.throws(() => customers('../member-portal', [source]));
  assert.equal(checkout.journeys[0].id, 'delivery-threshold');
  assert.deepEqual(customers('member-portal', ['src/tools/requests-old/a.ts'])?.journeys, []);
  const draft = customers('member-portal', ['src/api/drafts.ts'])!;
  assert.deepEqual(draft.journeys.map(j => j.id), ['resume-draft']);
  assert.match(draft.journeys[0].name, /Returning member/);
});

test('prioritizes critical journeys, bounds prompt size and rejects undefined personas', () => {
  const personas = [{ id: 'member', name: 'Member', goal: 'Submit once' }];
  const journeys = Array.from({ length: 10 }, (_,i) => ({
    id: 'flow-' + i, priority: i === 9 ? 'critical' : 'standard', persona: 'member', reference: 'QA-1',
    paths: ['src'], given: 'Signed in', when: 'Click submit', then: 'Request saved',
  }));
  const result = matchJourneys(Profile.parse({ personas, journeys }), [source]);
  assert.equal(result.journeys[0].id, 'flow-9');
  assert.equal(result.omitted, 4);
  assert.ok(Buffer.byteLength(JSON.stringify(result.journeys)) <= 3600);
  assert.throws(() => Profile.parse({ personas: [{ ...personas[0], id: 'other' }], journeys }));
  assert.throws(() => Profile.parse({ personas, journeys: [journeys[0], journeys[0]] }));
});

test('review, author and Sabo use the same approved journey without another request', () => {
  const calls: string[] = [];
  const ask = (role: string, prompt: string) => {
    calls.push(role);
    assert.ok(prompt.includes(checkout.journeys[0].goal));
    return JSON.stringify(role === 'review' ? fixture.analysis : role === 'writer' ? fixture.tests : fixture.sabo);
  };
  const analysis = analyze(survey, mr, ask);
  generate(survey, analysis, ask);
  assert.deepEqual(calls, ['review', 'writer', 'sabo']);
  const bad = structuredClone(analysis);
  bad.gaps[2].journey = 'invented';
  assert.throws(() => analyze(survey, mr, () => JSON.stringify(bad)), /Unknown customer journey/);
  assert.throws(() => analyze({ ...survey, customers: undefined }, mr, () => JSON.stringify(analysis)), /Unknown customer journey/);
});

test('an unrelated green test or a referenced test cannot clear a member journey', () => {
  const plan = structuredClone(fixture);
  const meta = { project: 'demo', iid: 1, title: 'test', mode: 'verify', sha: 'test' };
  const evidence = plan.tests.cases.flatMap(c => ['baseline','fault','restored']
    .map(run => ({ id: c.id, run, result: run === 'fault' ? 'assertion' : 'green' })));
  const input = { plan, graph, sources: [source], customers: checkout, results: { evidence, passed: true } };
  assert.equal(readiness(meta, input).journeys?.[0].state, 'Checks passed');
  delete plan.analysis.gaps[2].journey;
  plan.analysis.covered.push({ test: 'tests/old.spec.ts', behavior: 'Delivery fee', journey: 'delivery-threshold' });
  const report = readiness(meta, input);
  assert.equal(report.state, 'Needs review');
  assert.equal(report.journeys?.[0].state, 'No evidence');
  assert.deepEqual(report.journeys?.[0].existing, ['tests/old.spec.ts']);
});
