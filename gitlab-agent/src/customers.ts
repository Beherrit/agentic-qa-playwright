import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { path } from './contracts.ts';
import type { Graph } from './dependencies.ts';

const id = z.string().regex(/^[A-Za-z][\w-]{0,49}$/);
const detail = z.string().trim().min(3).max(240);
const Persona = z.strictObject({ id, name: detail, goal: detail });
const UseCase = z.strictObject({
  id, persona: id, priority: z.enum(['critical','standard']),
  paths: z.array(path).min(1).max(15), given: detail, when: detail, then: detail,
  reference: detail,
});
export const Profile = z.strictObject({
  personas: z.array(Persona).min(1).max(50),
  journeys: z.array(UseCase).min(1).max(200),
}).refine(p => {
  const people = new Set(p.personas.map(v => v.id));
  return people.size === p.personas.length && new Set(p.journeys.map(j => j.id)).size === p.journeys.length &&
    p.journeys.every(j => people.has(j.persona));
}, 'Use unique IDs and reference a known persona');

export const Match = UseCase.omit({ paths: true }).extend({
  name: detail, goal: detail, sources: z.array(path),
});
export type CustomerContext = { journeys: z.infer<typeof Match>[]; omitted: number };

// A changed file or one of its direct importers can affect a mapped workflow.
export function matchJourneys(profile: z.infer<typeof Profile>, sources: string[], graph?: Graph): CustomerContext {
  const context: CustomerContext = { journeys: [], omitted: 0 };
  const ordered = [...profile.journeys].sort((a,b) => a.priority.localeCompare(b.priority));
  for (const { paths, ...journey } of ordered) {
    const relevant = (file: string) => paths.some(p => file === p || file.startsWith(p + '/'));
    const hits = sources.filter(file => relevant(file) || graph?.links.some(l => l.imported === file && relevant(l.importer)));
    if (!hits.length) continue;
    const { name, goal } = profile.personas.find(p => p.id === journey.persona)!;
    const next = { ...journey, name, goal, sources: hits };
    if (context.journeys.length >= 6 || Buffer.byteLength(JSON.stringify([...context.journeys, next])) > 3600) {
      context.omitted++;
    } else context.journeys.push(next);
  }
  return context;
}

export function customers(profile: string | undefined, sources: string[], graph?: Graph) {
  if (!profile) return undefined;
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(profile)) throw new Error('Invalid customer profile');
  const raw = readFileSync(new URL(`../customers/${profile}.json`, import.meta.url), 'utf8');
  return matchJourneys(Profile.parse(JSON.parse(raw)), sources, graph);
}

export function contextId(context?: CustomerContext) {
  return context && createHash('sha256').update(JSON.stringify(context)).digest('hex');
}
