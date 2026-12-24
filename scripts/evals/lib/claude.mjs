import os from 'node:os';
import { query } from '@anthropic-ai/claude-agent-sdk';

export const ISOLATED_ENV = { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };

export async function judge({ system, prompt, schema, model = 'opus' }) {
  let result = null;
  for await (const m of query({
    prompt,
    options: {
      model,
      systemPrompt: system,
      tools: [],
      settingSources: [],
      mcpServers: {},
      strictMcpConfig: true,
      persistSession: false,
      cwd: os.tmpdir(),
      env: { ...process.env, ...ISOLATED_ENV },
      maxTurns: 4,
      outputFormat: { type: 'json_schema', schema },
    },
  })) {
    if (m.type === 'result') result = m;
  }
  if (!result || result.subtype !== 'success' || result.structured_output === undefined) {
    throw new Error(`judge failed: ${result?.subtype || 'no result'}`);
  }
  return { output: result.structured_output, cost_usd: result.total_cost_usd || 0 };
}
