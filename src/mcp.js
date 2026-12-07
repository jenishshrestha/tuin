import { MCP_SERVER_NAME } from '../client/protocol.js';
import { VERSION } from './config.js';

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;

function textResult(text, isError) {
  return { content: [{ type: 'text', text }], isError };
}

export async function handleMcpMessage(msg, { tools, callTool, version = VERSION } = {}) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: INVALID_REQUEST, message: 'Invalid request' } };
  }
  if (msg.id === undefined) return null;

  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });

  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return reply({
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : SUPPORTED_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: MCP_SERVER_NAME, version },
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description ?? '',
          inputSchema: t.inputSchema ?? { type: 'object' },
        })),
      });
    case 'tools/call': {
      const name = msg.params?.name;
      if (!tools.some((t) => t.name === name)) return reply(textResult(`Unknown tool: ${name}`, true));
      // The model chose these arguments: page handlers get a plain object or nothing.
      const args = msg.params?.arguments === undefined ? {} : msg.params.arguments;
      if (args === null || typeof args !== 'object' || Array.isArray(args)) {
        return reply(textResult('Tool arguments must be a JSON object.', true));
      }
      try {
        const r = await callTool(name, args);
        if (r?.ok) {
          const text = typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? null);
          return reply(textResult(text, false));
        }
        const error = r?.error ?? 'Tool failed';
        return reply(textResult(typeof error === 'string' ? error : JSON.stringify(error), true));
      } catch (err) {
        return reply(textResult(String(err?.message ?? err), true));
      }
    }
    default:
      return { jsonrpc: '2.0', id: msg.id, error: { code: METHOD_NOT_FOUND, message: `Method not found: ${msg.method}` } };
  }
}
