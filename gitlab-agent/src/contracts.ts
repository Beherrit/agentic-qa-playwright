import { z } from 'zod';
import type { CustomerContext } from './customers.ts';

export const path = z.string().max(240).regex(/^[a-zA-Z0-9_][\w.@+/-]*$/)
  .refine(p => p.split('/').every(part => part && !part.startsWith('.')), 'Unsafe path');
const command = z.array(z.string().min(1)).min(1);
const layer = z.enum(['unit', 'api', 'browser']);
const browser = z.enum(['playwright', 'cypress', 'selenium']);
const Suite = z.strictObject({
  dir: path,
  suffix: z.string().regex(/^[.\w-]+$/),
  command,
  junit: path.default('qa-junit.xml'),
});
export const Project = z.strictObject({
  customerProfile: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  mode: z.enum(['analysis', 'verify', 'publish']).default('analysis'),
  target: z.string().regex(/^[\w./-]+$/),
  browser: browser.optional(),
  setup: z.array(command).default([]),
  roots: z.array(path).min(1).default(['src']),
  pages: path.default('tests/pages'),
  suites: z.partialRecord(layer, Suite),
  browsers: z.partialRecord(browser, Suite).default({}),
});
export type Project = z.infer<typeof Project>;
export function selectSuites(project: Project, selected: string | null) {
  const suites = { ...project.suites };
  if (!selected) delete suites.browser;
  else suites.browser = project.browsers[browser.parse(selected)] ?? suites.browser;
  return suites;
}
export const File = z.strictObject({ path, content: z.string().trim().min(1).max(20000) });
const description = z.string().trim().min(5).max(800);
const journey = z.string().regex(/^[A-Za-z][\w-]{0,49}$/).optional();
export const Analysis = z.strictObject({
  review: z.array(description).max(15),
  covered: z.array(z.strictObject({ test: path, behavior: description, journey })).max(30),
  gaps: z.array(z.strictObject({
    id: z.string().regex(/^G[1-9]\d?$/), layer, source: path,
    behavior: description, expected: description, journey,
  })).max(8),
  remaining: z.array(description).max(20),
});
export type Analysis = z.infer<typeof Analysis>;
export const Tests = z.strictObject({
  cases: z.array(File.extend({
    id: z.string(), title: z.string().trim().min(5).max(150).regex(/^[^\r\n]+$/),
    page: path.nullable(),
  })).max(8),
  pages: z.array(File).max(5),
});
export type Tests = z.infer<typeof Tests>;
export const Sabo = z.strictObject({
  blockers: z.array(description).max(15),
  faults: z.array(z.strictObject({
    id: z.string(), line: z.number().int().positive(),
    from: z.string().min(1).max(100), to: z.string().min(1).max(100),
    reason: description,
  })).max(8),
});
export type Sabo = z.infer<typeof Sabo>;
export type Plan = { analysis: Analysis; tests: Tests; sabo: Sabo };
export type Survey = {
  customers?: CustomerContext;
  changed: Record<string, number[]>;
  diff: string;
  examples: Record<string, string>;
  inventory: string[];
  detected: ReturnType<typeof detect>;
  suites: Project['suites'];
  pages: string;
};

export function detect(files: string[], manifests: string, override?: Project['browser']) {
  const names = files.join('\n');
  const evidence = names + '\n' + manifests;
  const candidates = browser.options.filter(name => ({
    playwright: /playwright\.config\.|@playwright\/test|["']playwright["']|com\.microsoft\.playwright|Microsoft\.Playwright/i,
    cypress: /cypress\.config\.|cypress\/e2e\/|["']cypress["']|\.cy\.[jt]s/i,
    selenium: /selenium(-java|-webdriver|\.WebDriver)?\b/i,
  })[name].test(evidence));
  return {
    candidates,
    selected: override ?? (candidates.length === 1 ? candidates[0] : null),
    stacks: Object.entries({
      node: /package\.json/, python: /pyproject\.toml|requirements.*\.txt|\.py$/m,
      java: /pom\.xml|build\.gradle|\.java$/m, dotnet: /\.csproj|\.sln$/m,
      go: /go\.mod/, ruby: /Gemfile/,
    }).filter(([, re]) => re.test(names)).map(([name]) => name),
    libraries: ['node:test', 'jest', 'vitest', 'mocha', 'supertest', 'axios', 'pytest', 'junit', 'nunit']
      .filter(name => evidence.toLowerCase().includes(name)),
  };
}
