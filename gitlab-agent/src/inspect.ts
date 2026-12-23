import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Project } from './contracts.ts';
import { git, survey } from './survey.ts';
import { customers } from './customers.ts';
import { scan } from './dependencies.ts';

const [, , checkout, baseRef, id = '12345678'] = process.argv;
if (!checkout || !baseRef) throw new Error('Usage: npm run inspect -- <checkout> <base-ref> [project-id]');
const project = Project.parse(JSON.parse(readFileSync('projects.json', 'utf8'))[id]);
const root = resolve(checkout);
const head = git(root, 'rev-parse', '--verify', 'HEAD').trim();
const target = git(root, 'rev-parse', '--verify', '--end-of-options', baseRef + '^{commit}').trim();
const base = git(root, 'merge-base', target, head).trim();
const context = survey(root, base, head, project);
const sources = Object.keys(context.changed);
console.log(JSON.stringify({
  customerImpact: project.customerProfile ? customers(project.customerProfile, sources, scan(root, head, sources)) : undefined,
  head, base, sourceFiles: Object.keys(context.changed), frameworks: context.detected,
  layers: Object.entries(context.suites).filter(([, suite]) => suite).map(([name]) => name),
  candidateExamples: Object.keys(context.examples).filter(p => !context.changed[p]),
}, null, 2));
