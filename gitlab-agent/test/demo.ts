import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture, project } from './fixture.ts';
import { verify, type Evidence } from '../src/verify.ts';
import { detect } from '../src/contracts.ts';
import { mkdirSync, readFileSync } from 'node:fs';
import { dependencies } from '../src/dependencies.ts';
import { readiness, save } from '../src/readiness.ts';
import { customers } from '../src/customers.ts';

const work = mkdtempSync(join(tmpdir(), 'checkout-'));
const archive = join(work, 'demo.tar');
const evidence: Evidence[] = [];
const sources = ['src/price.js'];
const graph = dependencies(new Map(['src/price.js', 'src/checkout.jsx', 'vite.config.js', 'playwright.config.js']
  .map(file => [file, readFileSync('demo/' + file, 'utf8')])), sources);
let passed = false;
try {
  execFileSync('tar', ['-cf', archive, '-C', 'demo', 'src', 'index.html', 'package.json', 'package-lock.json', 'vite.config.js', 'playwright.config.js']);
  verify(archive, project, {
    changed: { 'src/price.js': [2] }, examples: { 'src/price.js': readFileSync('demo/src/price.js', 'utf8') },
    suites: project.suites, pages: project.pages, diff: '', inventory: [], detected: detect(['playwright.config.js'], ''),
  }, fixture, false, evidence);
  passed = true;
} finally {
  console.table(evidence);
  rmSync(work, { recursive: true, force: true });
  mkdirSync('.qa', { recursive: true });
  save(readiness({ project: 'Checkout', iid: 0, title: 'Free delivery on orders of $50 or more', sha: '', mode: 'demo' },
    { graph, sources, plan: fixture, customers: customers('checkout-demo', sources, graph), results: { passed, evidence } }));
  console.log('Open .qa/readiness.html');
}
