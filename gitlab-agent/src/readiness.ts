import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import type { Analysis, Plan } from './contracts.ts';
import type { Graph } from './dependencies.ts';
import type { Evidence } from './verify.ts';
import { Match, type CustomerContext } from './customers.ts';

export const states = ['Blocked', 'Needs review', 'No evidence', 'Running', 'Checks passed'] as const;
export type State = typeof states[number];
const Check = z.object({
  journey: z.string().optional(),
  id: z.string(), source: z.string(), layer: z.string(), behavior: z.string(), expected: z.string(),
  test: z.string().optional(), page: z.string().nullish(), reason: z.string().optional(), line: z.number().optional(),
  state: z.enum(states), runs: z.array(z.object({ run: z.string(), result: z.string() })),
});
export const Report = z.object({
  journeys: z.array(Match.extend({
    checks: z.array(z.string()), existing: z.array(z.string()), state: z.enum(states),
  })).optional(),
  project: z.string(), iid: z.number(), title: z.string(), sha: z.string(), mode: z.string(),
  state: z.enum(states), notes: z.array(z.string()), sources: z.array(z.string()),
  checks: z.array(Check), graph: z.object({
    scanned: z.number(), total: z.number(), unresolved: z.number(),
    links: z.array(z.object({ importer: z.string(), imported: z.string(), line: z.number() })),
  }).optional(),
  url: z.string().optional(), pipeline: z.string().optional(),
});
export type Report = z.infer<typeof Report>;
type Meta = Pick<Report, 'project' | 'iid' | 'title' | 'sha' | 'mode' | 'url' | 'pipeline'>;
export type Results = { evidence: Evidence[]; passed: boolean; reason?: string };
type Input = { sources: string[]; graph?: Graph; plan?: Plan; analysis?: Analysis; results?: Results;
  blockers?: string[]; status?: string; replay?: boolean; customers?: CustomerContext };

export function readiness(meta: Meta, input: Input): Report {
  const { graph, plan, results, replay } = input;
  const analysis = input.analysis ?? plan?.analysis;
  const sources = [...new Set([...input.sources, ...(analysis?.gaps.map(g => g.source) ?? [])])];
  const blockers = input.blockers ?? plan?.sabo.blockers ?? [];
  const notes = [...blockers, ...(analysis?.review ?? []), ...(analysis?.remaining ?? [])];
  if (results?.reason) notes.unshift(results.reason);
  if (!analysis) notes.push(input.status || 'No analysis available for this revision.');
  const checks = (analysis?.gaps ?? []).map(g => {
    const test = plan?.tests.cases.find(c => c.id === g.id);
    const fault = plan?.sabo.faults.find(f => f.id === g.id);
    const runs = (results?.evidence ?? []).filter(e => e.id === g.id).map(({ run, result }) => ({ run, result }));
    const expected = replay ? [['merged','green']] : [['baseline','green'],['fault','assertion'],['restored','green']];
    const failed = runs.some((r, i) => r.run !== expected[i]?.[0] || r.result !== expected[i]?.[1]);
    const state: State = failed ? 'Blocked' : test && runs.length === expected.length ? 'Checks passed' : 'No evidence';
    return { ...g, state, runs, test: test?.path, page: test?.page, reason: fault?.reason, line: fault?.line };
  });
  const journeys = input.customers?.journeys.map(j => {
    const linked = checks.filter(c => c.journey === j.id && j.sources.includes(c.source));
    const existing = (analysis?.covered ?? []).filter(c => c.journey === j.id).map(c => c.test);
    const state: State = linked.some(c => c.state === 'Blocked') ? 'Blocked' :
      linked.length && linked.every(c => c.state === 'Checks passed') ? 'Checks passed' : 'No evidence';
    return { ...j, checks: linked.map(c => c.id), existing, state };
  });
  if (input.customers?.omitted) notes.push(`${input.customers.omitted} additional customer journeys exceeded the context budget. Review manually.`);
  const unverified = journeys?.filter(j => j.state === 'No evidence') ?? [];
  if (unverified.length) notes.push(`${unverified.length} customer ${unverified.length === 1 ? 'journey needs' : 'journeys need'} verification, including ${unverified[0].id}.`);
  const untested = sources.filter(s => !checks.some(c => c.source === s));
  if (untested.length) notes.push(`${untested.length} source file(s) have no mapped check in this run.`);
  if (!graph || graph.scanned !== graph.total) notes.push('The dependency scan is incomplete.');
  if (input.status && plan === undefined && analysis && meta.mode !== 'analysis') notes.push(input.status);
  const state: State = blockers.length || results?.reason || checks.some(c => c.state === 'Blocked') ? 'Blocked' :
    notes.length && analysis ? 'Needs review' :
    checks.length && results?.passed && checks.every(c => c.state === 'Checks passed') ? 'Checks passed' : 'No evidence';
  return Report.parse({ ...meta, sources, graph, checks, journeys, state, notes });
}

export function render(reports: Report[], warnings: string[] = [], portfolio = false) {
  const template = readFileSync(new URL('./readiness.html', import.meta.url), 'utf8');
  const value = JSON.stringify({ reports, warnings, portfolio, created: new Date().toISOString() }).replaceAll('<', '\\u003c');
  return template.replace('/*REPORT_DATA*/', () => value);
}

export function save(report: Report) {
  writeFileSync('.qa/readiness.json', JSON.stringify(report, null, 2));
  writeFileSync('.qa/readiness.html', render([report]));
}
