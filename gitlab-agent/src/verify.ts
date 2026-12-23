import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { selectSuites, type Plan, type Project, type Survey } from './contracts.ts';
import { checkFiles, mutate, outcome } from './gates.ts';

export type Evidence = { id: string; run: string; result: string };

export function verify(archive: string, project: Project, survey: Survey, plan: Plan,
  replay = false, evidence: Evidence[] = []) {
  const files = checkFiles(plan, project, survey);
  const work = mkdtempSync(join(tmpdir(), 'sabo-'));
  const root = join(work, 'app');
  const restricted = process.getuid?.() === 0;
  const env = {
    PATH: process.env.PATH, LOCALAPPDATA: process.env.LOCALAPPDATA, TEMP: process.env.TEMP, SystemRoot: process.env.SystemRoot, HOME: root, CI: 'true',
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
    npm_config_cache: join(work, 'cache'),
  };
  function run([bin, ...args]: string[], file = '', report = '') {
    const argv = args.map(arg => arg.replaceAll('{file}', file).replaceAll('{report}', report));
    if (bin === 'npm' && process.platform === 'win32') {
      argv.unshift(process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'));
      bin = process.execPath;
    }
    const result = spawnSync(bin, argv, {
      cwd: root, timeout: 240000, killSignal: 'SIGKILL', stdio: process.env.QA_DEBUG_LOCAL === '1' && !process.env.CI ? 'inherit' : 'ignore',
      ...(restricted ? { uid: 1000, gid: 1000 } : {}),
      env: { ...env, PLAYWRIGHT_JUNIT_OUTPUT_FILE: report },
    });
    if (result.error || result.signal) throw new Error('Runner command failed or timed out: ' + bin);
    return result.status;
  }
  try {
    for (const test of plan.tests.cases) {
      const gap = plan.analysis.gaps.find(g => g.id === test.id)!;
      const suite = selectSuites(project, survey.detected.selected)[gap.layer]!;
      const fault = plan.sabo.faults.find(f => f.id === test.id)!;
      for (const phase of replay ? ['merged'] : ['baseline', 'fault', 'restored']) {
        // Rebuild each time, including the application used by the browser.
        rmSync(root, { recursive: true, force: true });
        mkdirSync(root);
        execFileSync('tar', ['-xf', resolve(archive), '-C', root]);
        for (const file of files) {
          const name = join(root, file.path);
          mkdirSync(dirname(name), { recursive: true });
          writeFileSync(name, file.content + '\n', { flag: 'wx' });
        }
        if (phase === 'fault') {
          const name = join(root, gap.source);
          const clean = readFileSync(name, 'utf8');
          if (clean !== survey.examples[gap.source]) throw new Error('Feature source changed');
          writeFileSync(name, mutate(clean, survey.changed[gap.source], fault));
        }
        if (restricted) {
          chmodSync(work, 0o711);
          mkdirSync(env.npm_config_cache, { recursive: true });
          execFileSync('chown', ['-R', '1000:1000', root, env.npm_config_cache]);
        }
        for (const command of project.setup) {
          if (run(command) !== 0) throw new Error('Setup failed during ' + phase + ' for ' + gap.id);
        }
        const report = join(root, suite.junit);
        if (existsSync(report)) throw new Error('Expected a fresh JUnit report');
        const status = run(suite.command, test.path, suite.junit);
        const stat = existsSync(report) && lstatSync(report);
        const result = stat && stat.isFile() && stat.size < 5000000
          ? outcome(readFileSync(report, 'utf8'), test.title, status) : 'missing report';
        evidence.push({ id: test.id, run: phase, result });
        if (result !== (phase === 'fault' ? 'assertion' : 'green'))
          throw new Error(`${test.id} ${phase} yielded ${result}. Withholding tests.`);
      }
    }
    return evidence;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
