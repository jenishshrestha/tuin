// Optional ready-made pairing dialog. No Node imports. No global styles.
import { Status } from './protocol.js';

export function statusView(status) {
  switch (status) {
    case Status.READY:
      return { label: 'Connected to your local Claude Code.', showCodeInput: false, tone: 'ok' };
    case Status.NOT_RUNNING:
      return {
        label: 'Tuin is not running. Start it in a terminal: tuin start',
        showCodeInput: false,
        tone: 'error',
      };
    case Status.INCOMPATIBLE:
      return {
        label:
          'This page and Tuin are different versions. Update Tuin (npm install -g tuin-cli) or this page, then reload.',
        showCodeInput: false,
        tone: 'error',
      };
    case Status.PAIR_REQUIRED:
      return {
        label: 'Enter the 6-digit code shown in the Tuin terminal.',
        showCodeInput: true,
        tone: 'warn',
      };
    case Status.DISCONNECTED:
      return { label: 'Disconnected from Tuin.', showCodeInput: false, tone: 'muted' };
    case Status.CONNECTING:
    default:
      return { label: 'Connecting to Tuin…', showCodeInput: false, tone: 'muted' };
  }
}

export function mountPairingDialog(client, container) {
  const doc = container.ownerDocument;
  const el = (tag, cls) => {
    const e = doc.createElement(tag);
    e.className = cls;
    return e;
  };

  const root = el('div', 'lb-dialog');
  const statusLine = el('p', 'lb-status');
  const input = el('input', 'lb-code');
  input.setAttribute('inputmode', 'numeric');
  input.setAttribute('maxlength', '6');
  input.setAttribute('autocomplete', 'off');
  const button = el('button', 'lb-pair');
  button.type = 'button';
  button.textContent = 'Pair';
  const errorLine = el('p', 'lb-error');
  root.append(statusLine, input, button, errorLine);
  container.appendChild(root);

  function render(status) {
    const v = statusView(status);
    statusLine.textContent = v.label;
    root.setAttribute('data-tone', v.tone);
    input.hidden = !v.showCodeInput;
    button.hidden = !v.showCodeInput;
    // The bridge closes the socket after a wrong code: keep its message through the reconnect.
    if (status === Status.READY || status === Status.NOT_RUNNING || status === Status.DISCONNECTED) errorLine.textContent = '';
  }

  async function pair() {
    errorLine.textContent = '';
    button.disabled = true;
    try {
      await client.pair(input.value.trim());
      input.value = '';
    } catch (err) {
      errorLine.textContent = err && err.message ? err.message : 'Pairing failed.';
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener('click', pair);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') pair();
  });
  const off = client.onStatus(render);
  render(client.status);

  return function unmount() {
    off();
    root.remove();
  };
}
