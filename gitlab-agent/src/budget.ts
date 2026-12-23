import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { z } from 'zod';

const roles = {
  reader: { tier: 'small', bytes: 28000, output: 700 },
  review: { tier: 'reason', bytes: 28000, output: 1200 },
  writer: { tier: 'small', bytes: 40000, output: 4000 },
  sabo: { tier: 'reason', bytes: 36000, output: 1200 },
} as const;
type Role = keyof typeof roles;
export type Ask = (role: Role, prompt: string) => string;
export type Usage = { role: Role; model: string; input: number; cached: number; output: number };
type Request = { role: Role; model: string; effort: string; prompt: string };
const Response = z.object({
  text: z.string().min(1),
  usage: z.object({
    input_tokens: z.int().positive(), output_tokens: z.int().nonnegative(), cached_input_tokens: z.int().nonnegative().default(0),
  }),
});

export function parseEvents(stream: string) {
  let text = '', usage;
  for (const line of stream.trim().split(/\r?\n/)) {
    const event = JSON.parse(line);
    if (event.type === 'item.completed' && event.item.type === 'agent_message') text = event.item.text;
    if (event.type === 'turn.completed') usage = event.usage;
    if (['turn.failed', 'error'].includes(event.type)) throw new Error('Codex turn failed');
  }
  return { text, usage };
}

function invoke({ role, prompt, model, effort }: Request): unknown {
  const cwd = mkdtempSync(join(tmpdir(), 'qa-prompt-'));
  const env = process.env;
  try {
    const custom = env.QA_AI_COMMAND;
    const cli = join(import.meta.dirname, '../node_modules/@openai/codex/bin/codex.js');
    const args = custom ? [] : [cli, 'exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only',
      '--disable', 'shell_tool', '--disable', 'multi_agent', '--json',
      '--model', model, '-c', `model_reasoning_effort="${effort}"`, '-'];
    const run = spawnSync(custom || process.execPath, args, {
      cwd, input: prompt, encoding: 'utf8', timeout: 480000, maxBuffer: 4000000,
      env: { PATH: env.PATH, SystemRoot: env.SystemRoot, HOME: cwd, CODEX_HOME: cwd,
        CODEX_API_KEY: custom ? undefined : env.CODEX_API_KEY, QA_AI_KEY: custom ? env.QA_AI_KEY : undefined,
        QA_ROLE: role, QA_MODEL: model, QA_EFFORT: effort },
    });
    if (run.status !== 0) throw new Error(`${role} failed. Check CLI, credentials and timeout (exit ${run.status})`);
    return custom ? JSON.parse(run.stdout) : parseEvents(run.stdout);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function orchestrator(ledger: Usage[], send = invoke, env = process.env): Ask {
  const limit = z.coerce.number().int().positive().parse(env.QA_TOKEN_BUDGET ?? 140000);
  return (role, input) => {
    const { tier, bytes, output } = roles[role];
    const model = tier === 'reason' ? env.QA_REASON_MODEL || 'gpt-5.4' : env.QA_SMALL_MODEL || 'gpt-5.4-mini';
    const effort = tier === 'reason' ? 'medium' : 'low';
    const prompt = `Answer concisely within ${output} output tokens.\n${input}`;
    const used = ledger.reduce((sum, u) => sum + u.input + u.output, 0);
    const size = Buffer.byteLength(prompt);
    if (ledger.some(u => u.role === role) || size > bytes || used + size + output > limit)
      throw new Error('Call or prompt budget exhausted before ' + role);
    let result;
    try { result = Response.parse(send({ role, prompt, model, effort })); }
    catch { throw new Error(`${role} failed or returned no usage. Check provider credentials and model access.`); }
    const u = result.usage;
    ledger.push({ role, model, input: u.input_tokens, cached: u.cached_input_tokens, output: u.output_tokens });
    if (used + u.input_tokens + u.output_tokens > limit) throw new Error('Provider exceeded run budget at ' + role);
    return result.text;
  };
}
