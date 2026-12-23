import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { Analysis, Sabo, Tests, type Plan, type Project, type Survey, detect, selectSuites, path } from './contracts.ts';
import { git } from './survey.ts';
import type { Task } from './gitlab.ts';
import { contextId } from './customers.ts';
import { z } from 'zod';

// Only the manifest travels with the commit. The test bodies come from Git blobs.
export function manifest(plan: Plan, browser: Survey["detected"]["selected"] = null, survey?: Survey) {
  const metadata = {
    customerId: contextId(survey?.customers),
    customerSources: survey?.customers ? Object.keys(survey.changed) : undefined,
    browser, gaps: plan.analysis.gaps, faults: plan.sabo.faults,
    cases: plan.tests.cases.map(({ path, id, title, page }) => ({ path, id, title, page })),
    pages: plan.tests.pages.map(p => p.path),
  };
  return deflateRawSync(JSON.stringify(metadata)).toString('base64url');
}

export function replayPlan(root: string, task: Task, project: Project): {
  plan: Plan; survey: Survey; customerId?: string; customerSources?: string[];
} {
  const prior = task.previous!.sha;
  if (git(root, 'show', '-s', '--format=%P', prior).trim() !== task.parent.sha)
    throw new Error('Draft tests are for a different feature revision');
  const marker = git(root, 'show', '-s', '--format=%B', prior).match(/^QA-Plan: ([\w-]+)$/m);
  if (!marker) throw new Error('Missing QA manifest');
  const data = JSON.parse(inflateRawSync(Buffer.from(marker[1], 'base64url'), { maxOutputLength: 100000 }).toString());
  const analysis = Analysis.parse({ gaps: data.gaps, covered: [], review: [], remaining: [] });
  const sabo = Sabo.parse({ faults: data.faults, blockers: [] });
  const additions = git(root, 'diff', '--no-renames', '--diff-filter=A', '--name-only', '-z', task.parent.sha, prior).split('\0').filter(Boolean);
  const read = (name: string) => {
    if (!additions.includes(path.parse(name))) throw new Error('Can only replay added files');
    return git(root, 'show', prior + ':' + name);
  };
  const tests = Tests.parse({
    cases: data.cases.map((c: { path: string }) => ({ ...c, content: read(c.path) })),
    pages: data.pages.map((p: string) => ({ path: p, content: read(p) })),
  });
  const examples: Record<string, string> = Object.create(null);
  for (const t of tests.cases) {
    if (t.page && !additions.includes(t.page)) examples[t.page] = git(root, 'show', task.event.sha + ':' + t.page);
  }
  const detected = detect([], '', project.browser ?? data.browser);
  return {
    customerId: z.string().optional().parse(data.customerId),
    customerSources: z.array(path).max(40).optional().parse(data.customerSources),
    plan: { tests, analysis, sabo },
    survey: { changed: {}, diff: '', inventory: [], examples, suites: selectSuites(project, detected.selected), pages: project.pages, detected },
  };
}
