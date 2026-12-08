// Shared contract between tuin (Node) and project pages (browser).
// No Node imports: this file is served to browsers unchanged.
//
// Page -> bridge frames (JSON, field `t`):
//   hello  { t, v, project: { name, tools: [{ name, description, inputSchema }] }, token?, end? }
//     end: true asks Tuin to end this page's pairing; Tuin answers unpaired and closes.
//   pair   { t, code }
//   chat   { t, id, text }
//   cancel { t, id }
//   new-conversation { t }
//   tool-result { t, id, ok, data? , error? }
// Bridge -> page frames:
//   pair-required { t, projectId }
//   paired  { t, projectId, token }
//   ready   { t, projectId, agent }
//   delta   { t, id, text }                 (text = the new chunk only; the client adds chunks up)
//   step    { t, id, stepId, tool, phase: 'start' | 'end', ok? }
//   done    { t, id, ok, text?, error?: { code, message, hint? } }
//   tool-call { t, id, tool, args }
//   error   { t, error: { code, message, hint? } }
//   unpaired { t, projectId }

export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 21197;
export const WS_PATH = '/ws';
export const MCP_SERVER_NAME = 'tuin';

export const FromPage = Object.freeze({
  HELLO: 'hello',
  PAIR: 'pair',
  CHAT: 'chat',
  CANCEL: 'cancel',
  NEW_CONVERSATION: 'new-conversation',
  TOOL_RESULT: 'tool-result',
});

export const FromBridge = Object.freeze({
  PAIR_REQUIRED: 'pair-required',
  PAIRED: 'paired',
  READY: 'ready',
  DELTA: 'delta',
  STEP: 'step',
  DONE: 'done',
  TOOL_CALL: 'tool-call',
  ERROR: 'error',
  UNPAIRED: 'unpaired',
});

export const ErrorCode = Object.freeze({
  BAD_MESSAGE: 'bad-message',
  BAD_CODE: 'bad-code',
  NOT_PAIRED: 'not-paired',
  BUSY: 'busy',
  CANCELLED: 'cancelled',
  TIMED_OUT: 'timed-out',
  AGENT_MISSING: 'agent-missing',
  NOT_SIGNED_IN: 'not-signed-in',
  USAGE_LIMIT: 'usage-limit',
  AGENT_FAILED: 'agent-failed',
  UNSUPPORTED_VERSION: 'unsupported-version',
});

export const Status = Object.freeze({
  CONNECTING: 'connecting',
  NOT_RUNNING: 'not-running',
  PAIR_REQUIRED: 'pair-required',
  READY: 'ready',
  DISCONNECTED: 'disconnected',
  INCOMPATIBLE: 'incompatible', // the bridge speaks another protocol version; no automatic retry
});

export const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
export const PROJECT_NAME_MAX = 80;
