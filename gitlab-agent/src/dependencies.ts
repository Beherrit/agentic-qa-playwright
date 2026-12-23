import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import ts from 'typescript';
import { path } from './contracts.ts';
import { git } from './survey.ts';

export type Link = { importer: string; imported: string; line: number };
export type Graph = { links: Link[]; scanned: number; total: number; unresolved: number };
const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'];

export function dependencies(files: Map<string, string>, changed: string[], total = files.size): Graph {
  const focus = new Set(changed);
  const links: Link[] = [];
  const seen = new Set<string>();
  let unresolved = 0;
  for (const [importer, code] of files) {
    const source = ts.createSourceFile(importer, code, ts.ScriptTarget.Latest);
    function visit(node: ts.Node) {
      const spec = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier :
        ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          ts.isIdentifier(node.expression) && node.expression.text === 'require') ? node.arguments[0] : undefined;
      if (spec && ts.isStringLiteralLike(spec) && spec.text.startsWith('.')) {
        const name = posix.join(posix.dirname(importer), spec.text);
        const stem = name.replace(/\.[cm]?jsx?$/, '');
        const candidates = [name, ...extensions.map(e => stem + e), ...extensions.map(e => name + '/index' + e)];
        const imported = candidates.find(p => files.has(p));
        if (!imported) unresolved++;
        else if (focus.has(importer) || focus.has(imported)) {
          const key = importer + '\0' + imported;
          if (!seen.has(key)) {
            seen.add(key);
            const line = source.getLineAndCharacterOfPosition(spec.getStart(source)).line + 1;
            links.push({ importer, imported, line });
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { links, scanned: files.size, total, unresolved };
}

// Read inert Git blobs, including reverse importers. Never evaluate application code.
export function scan(root: string, revision: string, changed: string[]): Graph {
  const entries = git(root, 'ls-tree', '-rlz', revision).split('\0').flatMap(row => {
    const m = /^100(?:644|755) blob ([a-f0-9]+) +(\d+)\t(.+)$/.exec(row);
    if (!m || !path.safeParse(m[3]).success || !extensions.includes(posix.extname(m[3])) ||
        /(^|\/)(node_modules|dist|build|coverage|vendor|generated)\//.test(m[3])) return [];
    return [{ sha: m[1], size: Number(m[2]), name: m[3] }];
  });
  let bytes = 0;
  const selected = entries.sort((a,b) => Number(changed.includes(b.name)) - Number(changed.includes(a.name)))
    .filter(f => {
      if (f.size > 250000 || bytes + f.size > 12000000) return false;
      bytes += f.size;
      return true;
    }).slice(0, 2000);
  const files = new Map<string, string>();
  if (selected.length) {
    const raw = execFileSync('git', ['cat-file', '--batch'], {
      cwd: root, input: selected.map(f => f.sha + '\n').join(''), maxBuffer: 14000000, timeout: 60000,
    });
    let offset = 0;
    for (const f of selected) {
      const start = raw.indexOf(10, offset) + 1;
      if (!start || raw.toString('ascii', offset, start - 1) !== `${f.sha} blob ${f.size}`)
        throw new Error('Incomplete dependency scan');
      files.set(f.name, raw.toString('utf8', start, start + f.size));
      offset = start + f.size + 1;
    }
  }
  return dependencies(files, changed, entries.length);
}
