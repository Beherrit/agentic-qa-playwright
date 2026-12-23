import { readFileSync, writeFileSync } from 'node:fs';
import { render, Report, readiness, type State } from '../src/readiness.ts';
import { customers } from '../src/customers.ts';

// A small simulated queue for exploring every filter offline. Only the checkout run is measured.
const checkout = Report.parse(JSON.parse(readFileSync('.qa/readiness.json','utf8')));
if (checkout.mode !== 'demo') throw new Error('Run npm run demo first');
function sample(iid: number, project: string, title: string, state: State, note: string): Report {
  return { iid, project, title, state, notes: [note], mode: 'illustration', sha: '', sources: [], checks: [] };
}
const blocked = sample(84, 'Billing', 'Apply the discount to annual plans', 'Blocked', 'The API test still passed with the discount removed.');
blocked.sources = ['src/discount.ts'];
blocked.graph = { scanned: 3, total: 3, unresolved: 0, links: [
  { importer: 'src/quote.ts', imported: 'src/discount.ts', line: 8 },
  { importer: 'src/discount.ts', imported: 'src/rates.ts', line: 2 },
]};
blocked.checks = [{
  id: 'G1', source: blocked.sources[0], layer: 'api', behavior: 'Annual invoice includes the discount',
  expected: 'Check the exact discounted amount.', state: 'Blocked', test: 'tests/api/invoice.spec.ts',
  line: 14, reason: 'Replace the annual discount with zero.',
  runs: [{ run: 'baseline', result: 'green' }, { run: 'fault', result: 'green' }],
}];
const sources = ['src/tools/requests/submit.ts'];
const member = readiness({
  project: 'Member portal', iid: 27, title: 'Resume and submit a saved request', mode: 'illustration', sha: '',
}, {
  sources, customers: customers('member-portal', sources),
  graph: { scanned: 3, total: 3, unresolved: 0, links: [
    { importer: 'src/tools/requests/form.tsx', imported: sources[0], line: 9 },
    { importer: sources[0], imported: 'src/api/requests.ts', line: 2 },
  ] },
  analysis: {
    covered: [], review: [], remaining: [],
    gaps: [{
      id: 'G1', layer: 'api', source: sources[0], journey: 'retry-submission',
      behavior: 'A retry must not create a second request', expected: 'History contains one request with the original reference.',
    }],
  },
});
writeFileSync('.qa/member-journeys.html', render([member]));
const reports = [
  blocked,
  member,
  sample(32, 'Checkout', 'Update the invoice summary', 'No evidence', 'New commits have no matching run yet.'),
  sample(86, 'Billing', 'Round refunds to two decimals', 'Running', 'Waiting for the current pipeline.'),
  { ...checkout, iid: 31 },
];
writeFileSync('.qa/portfolio.html', render(reports, [
  'Demo queue with simulated MRs. Checkout !31 contains results from the local React/Vite demo.',
], true));
