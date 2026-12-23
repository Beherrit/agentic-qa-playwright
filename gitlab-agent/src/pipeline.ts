import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { analyze, generate } from './ai.ts';
import { orchestrator, type Usage } from './budget.ts';
import { Analysis, Project, Sabo, Tests, type Survey } from './contracts.ts';
import { checkFiles } from './gates.ts';
import { client, resolveTask, withRepository, archive, commitTests, companion, sha, type Task } from './gitlab.ts';
import { manifest, replayPlan } from './replay.ts';
import { survey } from './survey.ts';
import { verify, type Evidence } from './verify.ts';
import { scan } from './dependencies.ts';
import { customers, contextId } from './customers.ts';

const env = process.env;
const event = {
  project: z.coerce.number().int().positive().parse(env.UPSTREAM_ID),
  iid: z.coerce.number().int().nonnegative().parse(env.UPSTREAM_MR),
  sha: sha(env.UPSTREAM_SHA ?? ''),
};
const project = Project.parse(JSON.parse(readFileSync('projects.json', 'utf8'))[event.project]);
const archivePath = resolve('.qa/source.tar');
const read = (name: string) => JSON.parse(readFileSync(`.qa/${name}.json`, 'utf8'));
const write = (name: string, data: unknown) => writeFileSync(`.qa/${name}.json`, JSON.stringify(data, null, 2));
const loadPlan = () => z.strictObject({ analysis: Analysis, tests: Tests, sabo: Sabo }).parse(read('proposal'));
const data = (): { task: Task; survey: Survey } => read('input');

async function collect() {
  const token = env['QA_READ_TOKEN_' + event.project] || env.QA_READ_TOKEN!;
  const api = client(event.project, token);
  const task = await resolveTask(api, event, project);
  if (!task || task.replay && project.mode !== 'publish') return write('input', { skip: true });
  await withRepository(api, token, task, root => {
    function graph(sources: string[]) {
      try { return scan(root, event.sha, sources); }
      catch { console.warn('Dependency map unavailable. Continuing QA.'); }
    }
    if (task.replay) {
      const result = replayPlan(root, task, project);
      const sources = result.customerSources ?? [...new Set(result.plan.analysis.gaps.map(g => g.source))];
      const links = graph(sources);
      result.survey.customers = customers(project.customerProfile, sources, links);
      if (result.customerId !== contextId(result.survey.customers))
        throw new Error('Customer context changed since the draft. Review the affected journeys.');
      write('input', { task, survey: result.survey, replayPlan: result.plan, graph: links });
    } else {
      const context = survey(root, sha(task.parent.diff_refs!.base_sha), event.sha, project);
      const sources = Object.keys(context.changed);
      const links = graph(sources);
      context.customers = customers(project.customerProfile, sources, links);
      write('input', { task, survey: context, graph: links });
    }
    if (project.mode !== 'analysis') archive(root, event.sha, archivePath);
  });
}

function suggest() {
  const ledger: Usage[] = [];
  const input = read('input');
  write('proposal', null);
  const report: Record<string, unknown> = { mode: project.mode, event, ledger };
  try {
    if (input.skip) { report.status = 'No eligible MR or previously processed revision'; return; }
    const { task, survey } = data();
    if (task.replay) {
      report.status = 'Rechecking previously verified tests on the merged target';
      write('proposal', input.replayPlan);
      return;
    }
    report.detected = survey.detected;
    report.customers = survey.customers;
    report.scope = { sources: Object.keys(survey.changed), candidates: survey.inventory.length, samples: Object.keys(survey.examples).length };
    if (!Object.keys(survey.changed).length) { report.status = 'No mutable source changes in scope'; return; }
    const ask = orchestrator(ledger);
    const analysis = analyze(survey, {
      title: task.parent.title.slice(0, 250), description: (task.parent.description || '').slice(0, 2200),
    }, ask);
    report.analysis = analysis;
    if (project.mode === 'analysis' || !analysis.gaps.length) {
      report.status = project.mode === 'analysis' ? 'Analysis only' : 'No actionable gaps';
      return;
    }
    const plan = generate(survey, analysis, ask);
    report.sabo = plan.sabo;
    checkFiles(plan, project, survey);
    write('proposal', plan);
    report.status = 'Awaiting execution';
  } catch (error) {
    report.status = String(error);
    throw error;
  } finally {
    write('review', report);
  }
}

function execute() {
  const evidence: Evidence[] = [];
  if (!read('proposal')) return write('results', { passed: false, evidence });
  const { task, survey } = data();
  try {
    verify(archivePath, project, survey, loadPlan(), task.replay, evidence);
    write('results', { passed: true, evidence });
  } catch (error) {
    write('results', { passed: false, evidence, reason: String(error) });
    throw error;
  }
}

async function publish() {
  if (project.mode !== 'publish' || !read('results').passed) return;
  const { task, survey } = data();
  const plan = loadPlan();
  checkFiles(plan, project, survey);
  const token = env['QA_WRITE_TOKEN_' + event.project] || env.QA_WRITE_TOKEN!;
  const api = client(event.project, token);
  const live = await resolveTask(api, event, project);
  if (!live || live.parent.sha !== task.parent.sha || live.previous?.sha !== task.previous?.sha ||
      live.parent.source_branch !== task.parent.source_branch) throw new Error('Stale task');
  const commit = await withRepository(api, token, live, (root, push) => {
    const next = commitTests(root, event.sha, live, plan.tests, manifest(plan, survey.detected.selected, survey));
    push(next);
    return next;
  });
  await companion(api, live, commit, env.CI_PIPELINE_URL!);
  console.log('Published companion for !' + live.parent.iid);
}

mkdirSync('.qa', { recursive: true });
const stages = { collect, suggest, execute, publish };
const stage = z.enum(['collect', 'suggest', 'execute', 'publish']).parse(process.argv[2]);
try { await stages[stage](); }
catch (error) {
  // Git stderr and model output can contain private code.
  console.error(error instanceof Error && !('stderr' in error) && !(error instanceof z.ZodError) ?
    error.message.split('\n')[0].slice(0, 300) : 'Stage failed. Check configuration, permissions and refs.');
  process.exitCode = 1;
}
