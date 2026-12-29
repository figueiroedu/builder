import { stableJson } from './case.mjs';

export const STUB_TOOLS = {
  linear: ['get_issue', 'list_issues', 'list_comments', 'get_project', 'list_projects'],
  atlassian: ['getJiraIssue', 'searchJiraIssuesUsingJql', 'listJiraIssueComments', 'getConfluenceContent', 'searchConfluence', 'getAccessibleAtlassianResources'],
};

const FIELDS = ['id', 'issueId', 'issueIdOrKey', 'cloudId', 'query', 'jql', 'cql', 'pageId', 'projectId', 'project', 'team', 'limit', 'first', 'includeArchived', 'fields', 'expand', 'maxResults', 'nextPageToken', 'spaceId', 'includeRelations'];
export const NO_RECORD = 'No record for this request in the evaluation case.';

const clean = (input) => Object.fromEntries(Object.entries(input || {}).filter(([, v]) => v !== undefined));

export function matchCall(calls, tool, input) {
  const same = calls.filter((c) => c.tool === tool);
  const wanted = stableJson(clean(input));
  const exact = same.find((c) => stableJson(clean(c.input)) === wanted);
  if (exact) return exact.output;
  const values = Object.values(clean(input)).filter((v) => typeof v === 'string').map((v) => v.toLowerCase());
  const byValue = same.find((c) => Object.values(c.input || {}).some((v) => typeof v === 'string' && values.includes(v.toLowerCase())));
  if (byValue) return byValue.output;
  return same[0]?.output ?? NO_RECORD;
}

export async function stubServers(calls) {
  const { createSdkMcpServer, tool } = await import('@anthropic-ai/claude-agent-sdk');
  const { z } = await import('zod');
  const shape = Object.fromEntries(FIELDS.map((f) => [f, z.any().optional()]));
  const log = [];
  const servers = {};
  for (const [server, names] of Object.entries(STUB_TOOLS)) {
    const recorded = calls.filter((c) => c.tool.startsWith(`mcp__${server}__`)).map((c) => c.tool.slice(`mcp__${server}__`.length));
    servers[server] = createSdkMcpServer({
      name: server,
      version: '0.0.0',
      tools: [...new Set([...names, ...recorded])].map((name) =>
        tool(name, `Recorded ${server} ${name}`, shape, async (input) => {
          const output = matchCall(calls, `mcp__${server}__${name}`, input);
          log.push({ tool: `${server}.${name}`, input: clean(input), found: output !== NO_RECORD });
          return { content: [{ type: 'text', text: output }] };
        }),
      ),
    });
  }
  return { servers, log };
}
