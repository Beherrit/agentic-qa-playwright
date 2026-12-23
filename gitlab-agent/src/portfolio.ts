import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Project } from './contracts.ts';
import { render, Report, states } from './readiness.ts';

type MR = { iid: number; title: string; source_project_id: number; source_branch: string; sha: string; web_url: string };
type Pipeline = { id: number; name: string; status: string; web_url: string };
type Get = <T>(route: string) => Promise<T>;
type Settings = Record<string, { target: string; name?: string }>;

export async function queue(settings: Settings, central: string, branch: string, get: Get) {
  const warnings: string[] = [];
  const reports: Report[] = [];
  async function pages<T>(route: string) {
    const items: T[] = [];
    for (let i = 1; i <= 10; i++) {
      const batch = await get<T[]>(route + '&per_page=100&page=' + i);
      items.push(...batch);
      if (batch.length < 100) return items;
    }
    warnings.push('Only the latest 1,000 entries were scanned for ' + route.split('/')[0] + '.');
    return items;
  }
  const pipelines = await pages<Pipeline>(central + '/pipelines?source=pipeline&ref=' + encodeURIComponent(branch));
  const latest = new Map<string, Pipeline>();
  for (const p of pipelines) if (!latest.has(p.name)) latest.set(p.name, p);
  for (const [id, config] of Object.entries(settings)) {
    if (!/^[1-9]\d*$/.test(id)) throw new Error('Invalid project id');
    const project = config.name ? config.name + ' · ' + id : id;
    let mrs;
    try {
      mrs = await pages<MR>(id + '/merge_requests?state=opened&scope=all&target_branch=' + encodeURIComponent(config.target));
    } catch {
      warnings.push('Could not read open MRs for ' + project + '. Check token access.');
      continue;
    }
    for (const mr of mrs) {
      if (mr.source_project_id !== Number(id) || mr.source_branch.startsWith('qa-agent/')) continue;
      const p = latest.get(`QA ${id} !${mr.iid} ${mr.sha}`);
      const meta = { project, title: mr.title, sha: mr.sha, iid: mr.iid, url: mr.web_url, pipeline: p?.web_url };
      const running = p && ['created','pending','preparing','running','waiting_for_resource','scheduled'].includes(p.status);
      let note = 'No matching run found for this SHA. Check the trigger or pipeline history.';
      if (running) note = 'Waiting for the latest pipeline.';
      else if (p) {
        try {
          const jobs = await get<{ id: number; name: string; status: string }[]>(`${central}/pipelines/${p.id}/jobs?per_page=100`);
          const job = jobs.find(j => j.name === 'readiness' && j.status === 'success');
          if (job) {
            const result = Report.parse(await get(`${central}/jobs/${job.id}/artifacts/.qa/readiness.json`));
            if (result.sha === mr.sha && result.iid === mr.iid && result.project === id) {
              if (p.status !== 'success') {
                result.notes.unshift('Check the downstream pipeline. Its status is ' + p.status + '.');
                if (result.state === 'Checks passed') result.state = 'Needs review';
              }
              reports.push({ ...result, ...meta });
              continue;
            }
          }
          note = 'No current map. Inspect the downstream pipeline.';
        } catch { note = 'Report unavailable, expired or invalid. Check the downstream pipeline.'; }
      }
      reports.push({ ...meta, state: running ? 'Running' : 'No evidence', notes: [note], sources: [], checks: [], mode: 'unknown' });
    }
  }
  reports.sort((a,b) => states.indexOf(a.state) - states.indexOf(b.state) || a.project.localeCompare(b.project));
  return { reports, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { QA_PORTFOLIO_TOKEN: token, CI_PROJECT_ID: central, CI_DEFAULT_BRANCH: branch } = process.env;
  if (!token || !central || !branch) throw new Error('Missing scheduled report settings');
  const settings = JSON.parse(readFileSync('projects.json','utf8'));
  for (const item of Object.values(settings)) Project.parse(item);
  const { reports, warnings } = await queue(settings, central, branch, async route => {
    const url = 'https://gitlab.com/api/v4/projects/' + route;
    const response = await fetch(url, { headers: { 'PRIVATE-TOKEN': token }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (response.status === 302 && route.endsWith('/readiness.json')) {
      const location = new URL(response.headers.get('location')!, url);
      if (location.protocol !== 'https:') throw new Error('Unexpected artifact URL');
      const artifact = await fetch(location, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!artifact.ok) throw new Error('Artifact unavailable');
      return artifact.json();
    }
    if (!response.ok) throw new Error('GitLab read failed ' + response.status);
    return response.json();
  });
  mkdirSync('.qa', { recursive: true });
  writeFileSync('.qa/portfolio.html', render(reports, warnings, true));
  if (warnings.length) process.exitCode = 1;
}
