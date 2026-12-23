import { execFileSync } from 'node:child_process';
import { detect, path, selectSuites, type Project, type Survey } from './contracts.ts';

export function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', maxBuffer: 16_000_000, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export const isTest = (p: string) =>
  /(^|\/)(__tests__|tests?|e2e|specs?|fixtures?|cypress|mocks|__mocks__)(\/|$)|\.(test|spec|cy|stories)\.|(^|\/)test_|Test\.(java|cs)/i.test(p);

const allowed = (name: string) => path.safeParse(name).success &&
  !/(^|\/)(dist|build|coverage|vendor|node_modules|secrets?|credentials?|generated)(\/|$)|private[-_]?key|\.min\./i.test(name);
const code = /\.(?:[cm]?[jt]sx?|vue|svelte|py|java|cs|rb|go)$/;
const manifest = /(^|\/)(package\.json|requirements[^/]*\.txt|pom\.xml|pyproject\.toml|build\.gradle(\.kts)?|[^/]+\.csproj|Gemfile|go\.mod)$/;
const helper = /page|fixture|util|helper|support|client|factory|config|driver/i;

export function survey(root: string, base: string, head: string, project: Project): Survey {
  const read = (name: string) => git(root, 'show', head + ':' + name);
  const files = git(root, 'ls-tree', '-r', '--name-only', '-z', head).split('\0').filter(allowed);
  const changedFiles = git(root, 'diff', '--name-only', '-z', '--diff-filter=AM', '--no-renames', base, head)
    .split('\0').filter(p => allowed(p) && code.test(p));
  const sources = changedFiles.filter(p => !isTest(p) && project.roots.some(dir => p.startsWith(dir + '/')));
  if (sources.length > 40) throw new Error('Split this MR or narrow the source roots (over 40 files)');
  const changed: Survey['changed'] = {};
  const examples: Survey['examples'] = Object.create(null);
  let diff = '';
  for (const file of sources) {
    const patch = git(root, 'diff', '--no-ext-diff', '--no-renames', '-U0', base, head, '--', file);
    const lines = [...patch.matchAll(/^@@ -[\d,]+ \+(\d+)(?:,(\d+))? @@/gm)]
      .flatMap(([, start, count]) => Array.from({ length: Number(count ?? 1) }, (_, i) => Number(start) + i));
    if (!lines.length) continue;
    changed[file] = lines;
    examples[file] = read(file);
    diff += patch;
  }
  const size = () => JSON.stringify(examples).length + diff.length;
  if (size() > 110_000) throw new Error('Feature exceeds the review context budget');
  const terms = new Set(sources.flatMap(p => p.toLowerCase().split(/\W/)).filter(s => s.length > 3));
  const rank = (p: string) => (changedFiles.includes(p) ? 20 : 0) + (manifest.test(p) ? 5 : 0) +
    [...terms].filter(term => p.toLowerCase().includes(term)).length * 4 + Number(helper.test(p));
  const inventory = files.filter(p => manifest.test(p) || code.test(p) && (isTest(p) || helper.test(p) || sources.includes(p)))
    .sort((a, b) => rank(b) - rank(a)).slice(0, 500);
  let manifests = '';
  for (const name of inventory.slice(0, 100)) {
    if (Object.hasOwn(examples, name)) continue;
    const content = read(name);
    if (manifest.test(name)) manifests += content.slice(0, 30000);
    if (content.length + size() <= 145_000 && content.length < 24000) examples[name] = content;
  }
  const detected = detect(files, manifests, project.browser);
  const suites = selectSuites(project, detected.selected);
  return { changed, diff, examples, inventory, detected, suites, pages: project.pages };
}
