#!/usr/bin/env node
// Stand-in for `claude` in tests: prints stream-json for the prompt it reads on stdin.
let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { prompt += chunk; });
process.stdin.on('end', async () => {
  const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  out({ type: 'system', subtype: 'init', session_id: 'fake-session' });
  out({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: `echo: ${prompt}` } },
  });
  // `resumed?` reports whether Tuin asked to resume an earlier conversation.
  if (prompt === 'resumed?') {
    out({ type: 'result', is_error: false, result: `resumed: ${process.argv.includes('--resume')}` });
    return;
  }
  const wait = /^wait:(\d+)/.exec(prompt);
  if (wait) await new Promise((resolve) => setTimeout(resolve, Number(wait[1])));
  out({ type: 'result', is_error: false, result: `echo: ${prompt}` });
});
