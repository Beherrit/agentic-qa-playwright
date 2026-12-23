import { existsSync, readFileSync } from 'node:fs';
import { readiness, save } from './readiness.ts';

const read = (key: string) => {
  const file = '.qa/' + key + '.json';
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};
const input = read('input');
if (input?.task) {
  const review = read('review');
  const { task, survey, graph } = input;
  const plan = read('proposal');
  save(readiness({
    project: String(task.event.project), iid: task.parent.iid, title: task.parent.title,
    sha: task.event.sha, mode: task.replay ? 'replay' : review?.mode ?? 'unknown',
    url: task.parent.web_url, pipeline: process.env.CI_PIPELINE_URL,
  }, {
    sources: Object.keys(survey.changed), graph, plan, analysis: review?.analysis, customers: survey.customers,
    blockers: review?.sabo?.blockers, results: read('results'), replay: task.replay, status: review?.status,
  }));
} else console.log('No eligible MR to map.');
