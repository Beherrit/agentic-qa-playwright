import { SaxesParser } from 'saxes';
import { selectSuites, type Plan, type Project, type Sabo, type Survey } from './contracts.ts';

const forbidden = /(?:\.(?:skip|only|todo|fixme|nth|first|last|waitForTimeout|sleep|pause|retries)\s*\(|cy\.wait\(\s*\d|force\s*:\s*true|xpath=|:nth-|Math\.random\(|process\.env|node:(?:fs|child_process)|\beval\()/i;
const assertion = /(?:\.to(?:HaveText|ContainText|HaveValue|HaveAttribute|BeChecked|Equal|StrictEqual|Be|Contain|Match|HaveLength|HaveProperty|Throw|BeGreaterThan|BeLessThan)|assert\.(?:deepStrictEqual|strictEqual|equal|deepEqual|match|throws|rejects)|\.should\(\s*['"](?:have\.(?:text|value|attr|length)|contain(?:\.text)?|eq|deep\.equal|be\.checked)['"]|\.to\.(?:deep\.)?(?:equal|include))\s*(?:\(|,)/i;

export function checkFiles(plan: Plan, project: Project, survey: Survey) {
  const { analysis, tests, sabo } = plan;
  if (sabo.blockers.length) throw new Error('Sabo review blocked publication');
  const ids = analysis.gaps.map(g => g.id);
  if (!ids.length || new Set(ids).size !== ids.length ||
      [sabo.faults, tests.cases].some(items =>
        items.length !== ids.length || ids.some(id => items.filter(item => item.id === id).length !== 1)))
    throw new Error('Need exactly one test and one fault per gap');
  const files = [...tests.pages, ...tests.cases];
  if (new Set(files.map(f => f.path.toLowerCase())).size !== files.length ||
      new Set(tests.cases.map(c => c.title)).size !== ids.length) throw new Error('Duplicate files or titles');
  for (const file of files) {
    if (forbidden.test(file.content) || /(?:^|\/)(?:node_modules|package\.json|.*\.config\.[^/]+|conftest\.py|__init__\.py|setupTests\.\w+)$/.test(file.path))
      throw new Error('Unsafe file or unstable test pattern in ' + file.path);
  }
  for (const p of tests.pages) {
    if (!p.path.startsWith(project.pages + '/') || !/\.(?:[cm]?[jt]s|py|cs|java)$/.test(p.path) ||
        !tests.cases.some(t => t.page === p.path)) throw new Error('Unexpected page object');
  }
  for (const t of tests.cases) {
    const gap = analysis.gaps.find(g => g.id === t.id)!;
    const suite = selectSuites(project, survey.detected.selected)[gap.layer];
    if (!suite || !survey.suites[gap.layer] || !t.path.startsWith(suite.dir + '/') ||
        !t.path.endsWith(suite.suffix) || !t.content.includes(t.title)) throw new Error('Invalid test location or title');
    if (gap.layer === 'browser') {
      if (!t.page || !(tests.pages.some(p => p.path === t.page) || Object.hasOwn(survey.examples, t.page)) ||
          /\.(?:locator|getBy\w+|findElement|\$)\s*\(|cy\.get\(/.test(t.content))
        throw new Error('Use a page object for browser interactions');
    } else if (t.page) throw new Error('Only browser tests use pages');
    if (!assertion.test(t.content) || /(?:\.url\(\)|\.status(?:Code)?(?:\(\))?|location\.href)\s*\)*\s*\.(?:to|should)/i.test(t.content) &&
      (t.content.match(new RegExp(assertion.source, 'gi')) ?? []).length === 1)
      throw new Error('Missing business assertion in ' + t.path);
  }
  return files;
}

const pairs = [['true', 'false'], ['===', '!=='], ['==', '!='], ['<', '<='], ['>', '>='], ['&&', '||'], ['+', '-']];
const number = /^\d+(?:\.\d+)?$/;
const literal = /^(['"])[\w .%:-]{0,90}\1$/;

export function mutate(text: string, changed: number[], fault: Sabo['faults'][number]) {
  const { from, to, line } = fault;
  const lines = text.split('\n');
  const original = lines[line - 1];
  if (!changed?.includes(line) || !original || original.split(from).length !== 2 ||
      from === to || !(pairs.some(pair => pair.includes(from) && pair.includes(to)) ||
        number.test(from) && number.test(to) || literal.test(from) && literal.test(to) && from[0] === to[0]))
    throw new Error('Fault needs a unique, supported token on a changed line');
  const start = original.indexOf(from);
  const neighbors = (original[start - 1] ?? '') + (original[start + from.length] ?? '');
  if ((number.test(from) || /^(true|false)$/.test(from)) && /[\w.$]/.test(neighbors) ||
      /^[<>=!&|+-]/.test(from) && /[<>=!&|+-]/.test(neighbors))
    throw new Error('Cannot mutate a partial token');
  lines[line - 1] = original.replace(from, to);
  return lines.join('\n');
}

// A failed process alone proves nothing. Only the newly named case may fail.
export function outcome(xml: string, title: string, status: number | null): 'green' | 'assertion' | 'invalid' {
  const parser = new SaxesParser();
  let found = 0, failures = 0, current = false, invalid = false, inFailure = false, diagnostic = '';
  parser.on('doctype', () => { invalid = true; });
  parser.on('opentag', tag => {
    if (tag.name === 'testcase') {
      const name = tag.attributes.name ?? '';
      current = name === title || name.endsWith(' ' + title) || name.endsWith(' › ' + title);
      if (current) found++;
    }
    if (['error', 'skipped', 'flakyFailure', 'rerunFailure'].includes(tag.name)) invalid = true;
    if (tag.name === 'failure') {
      if (!current) invalid = true;
      failures++;
      inFailure = true;
      diagnostic += (tag.attributes.type ?? '') + ' ' + (tag.attributes.message ?? '');
    }
  });
  parser.on('closetag', tag => {
    if (tag.name === 'testcase') current = false;
    if (tag.name === 'failure') inFailure = false;
  });
  const collect = (s: string) => { if (inFailure) diagnostic += s; };
  parser.on('text', collect);
  parser.on('cdata', collect);
  try { parser.write(xml).close(); } catch { return 'invalid'; }
  if (invalid || found !== 1) return 'invalid';
  if (!failures && status === 0) return 'green';
  if (failures !== 1 || status !== 1 ||
      /(?:SyntaxError|ReferenceError|TypeError|MODULE_NOT_FOUND|TimeoutError|test timeout|navigation timeout|element\(s\) not found|ECONN|browser has been closed|worker exited)/i.test(diagnostic))
    return 'invalid';
  return /(?:AssertionError|ERR_ASSERTION|expected[\s\S]{0,1000}(received|actual|to (equal|include|have|be))|unexpected value ")/i.test(diagnostic)
    ? 'assertion' : 'invalid';
}
