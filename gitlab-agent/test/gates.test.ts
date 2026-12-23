import { test } from 'node:test';
import { customers } from '../src/customers.ts';
import assert from 'node:assert/strict';
import { detect, selectSuites, path, type Survey } from '../src/contracts.ts';
import { checkFiles, mutate, outcome } from '../src/gates.ts';
import { project, fixture } from './fixture.ts';
import { analyze, generate } from '../src/ai.ts';
import { orchestrator, parseEvents, type Usage } from '../src/budget.ts';

function context(): Survey {
  return {
    suites: project.suites, pages: project.pages, changed: { 'src/price.js': [2] },
    examples: { 'src/price.js': 'function price(x) {\nreturn x >= 50 ? 0 : 5;\n}', 'tests/old.spec.js': 'prior test' },
    diff: '+return x >= 50 ? 0 : 5;', inventory: [], detected: detect(['playwright.config.js'], ''),
  };
}

test('framework and stack detection, including ambiguity and override', () => {
  assert.equal(detect(['playwright.config.ts'], '').selected, 'playwright');
  assert.equal(detect(['ui/cart.cy.js'], '').selected, 'cypress');
  assert.equal(detect(['requirements.txt'], 'selenium>=4').selected, 'selenium');
  assert.deepEqual(detect(['foo.csproj', 'pom.xml'], '').stacks, ['java', 'dotnet']);
  assert.equal(detect([], '"cypress" "@playwright/test"').selected, null);
  assert.equal(detect([], '"cypress" "@playwright/test"', 'cypress').selected, 'cypress');
  assert.equal(detect(['package.json'], 'vitest').selected, null);
  assert.equal(selectSuites(project, 'cypress').browser?.suffix, '.cy.js');
  assert.equal(selectSuites(project, 'selenium').browser?.suffix, '.test.js');
  assert.equal(selectSuites(project, null).browser, undefined);
});

test('only reviewed new tests and pages under configured roots', () => {
  assert.equal(checkFiles(fixture, project, context()).length, 4);
  for (const name of ['../src/x', '/abs', 'tests/../src', 'tests/.git/hooks', 'C:/x', 'tests\\x', 'a//b'])
    assert.equal(path.safeParse(name).success, false);
  for (const content of [
    'expect(page.url()).toBe("checkout")', 'expect(response.status()).toBe(200)',
    'await page.waitForTimeout(1000); assert.equal(a,b)', 'assert.ok(true)', 'test.only("x"); assert.equal(a,b)',
  ]) {
    const plan = structuredClone(fixture);
    plan.tests.cases[0].content = 'free delivery starts at fifty\n' + content;
    assert.throws(() => checkFiles(plan, project, context()));
  }
  const noPage = structuredClone(fixture);
  noPage.tests.cases[2].page = null;
  assert.throws(() => checkFiles(noPage, project, context()));
  const missing = structuredClone(fixture);
  missing.sabo.faults.pop();
  assert.throws(() => checkFiles(missing, project, context()));
  const badPath = structuredClone(fixture);
  badPath.tests.cases[0].path = 'src/feature.test.js';
  assert.throws(() => checkFiles(badPath, project, context()));
});

test('fault replacement is limited to one changed token', () => {
  const f = fixture.sabo.faults[0];
  const source = context().examples['src/price.js'];
  assert.equal(mutate(source, [2], f), source.replace('>=', '>'));
  assert.throws(() => mutate(source, [3], f));
  assert.throws(() => mutate(source, [2], { ...f, to: 'throw Error()' }));
  assert.throws(() => mutate(source, [2], { ...f, from: '5', to: '3' }));
  assert.throws(() => mutate(source.replace('50', '50 >= 0'), [2], f));
});

test('JUnit verdict requires the intended assertion and a matching exit status', () => {
  const xml = (message = '', title = 'total') => `<testsuite><testcase name="${title}">${message}</testcase></testsuite>`;
  const failure = '<failure>AssertionError: Expected 5, received 0</failure>';
  assert.equal(outcome(xml(), 'total', 0), 'green');
  assert.equal(outcome(xml(failure), 'total', 1), 'assertion');
  for (const raw of [xml(), xml('<error/>'), xml('<skipped/>'), xml(failure, 'another'), xml('<failure>expect(locator).toHaveText expected A received element(s) not found</failure>'), '',
    xml('<failure>TimeoutError: expect(x).toEqual(3)</failure>'), xml('<failure>SyntaxError</failure>'),
    '<testsuites>' + xml(failure) + xml() + '</testsuites>', xml('<failure>unrelated</failure>')])
    assert.equal(outcome(raw, 'total', 1), 'invalid');
  assert.equal(outcome(xml(failure), 'total', 0), 'invalid');
  assert.equal(outcome(xml(failure), 'total', null), 'invalid');
});

const usage = { input_tokens: 200, output_tokens: 70, cached_input_tokens: 80 };

test('low cost roles read and write, reasoning roles review and design mutations', () => {
  const ledger: Usage[] = [];
  const answers = { reader: { summary: 'existing test', relevant: ['tests/old.spec.js'] }, review: fixture.analysis,
    writer: fixture.tests, sabo: fixture.sabo };
  const ask = orchestrator(ledger, req => ({ text: JSON.stringify(answers[req.role]), usage }),
    { QA_SMALL_MODEL: 'reader-model', QA_REASON_MODEL: 'thinking-model' });
  const ctx = context();
  ctx.customers = customers('checkout-demo', ['src/price.js'], {
    scanned: 2, total: 2, unresolved: 0,
    links: [{ importer: 'src/checkout.jsx', imported: 'src/price.js', line: 3 }],
  });
  const analysis = analyze(ctx, { title: 'Delivery', description: '' }, ask);
  assert.deepEqual(generate(ctx, analysis, ask), fixture);
  assert.deepEqual(ledger.map(u => [u.role, u.model]), [
    ['reader', 'reader-model'], ['review', 'thinking-model'], ['writer', 'reader-model'], ['sabo', 'thinking-model'],
  ]);
  assert.throws(() => ask('writer', 'retry'), /budget/);
});

test('usage is mandatory and budget stops additional calls', () => {
  const stream = [{ type: 'item.completed', item: { type: 'agent_message', text: 'answer' } },
    { type: 'turn.completed', usage }].map(e => JSON.stringify(e)).join('\n');
  assert.deepEqual(parseEvents(stream), { text: 'answer', usage });
  let calls = 0;
  const ask = orchestrator([], () => { calls++; return { text: 'ok', usage }; }, { QA_TOKEN_BUDGET: '1350' });
  ask('reader', 'go');
  assert.throws(() => ask('review', 'go'), /budget/);
  assert.equal(calls, 1);
  assert.throws(() => orchestrator([], () => ({}))('reader', 'go'), /usage/);
  assert.throws(() => orchestrator([], () => ({}))('reader', 'a'.repeat(30000)), /budget/);
});
