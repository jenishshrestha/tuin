// Page logic shared by the two demo pages: pairing dialog, Send, Cancel and New conversation.
// Each page declares its own tools and data, then calls mountDemo(client).
import { mountPairingDialog } from '/client/pairing-dialog.js';

const $ = (id) => document.getElementById(id);

export function mountDemo(client) {
  mountPairingDialog(client, $('dialog'));

  const clear = () => {
    $('notice').textContent = '';
    $('output').textContent = '';
    $('steps').textContent = '';
  };

  let currentId = null;
  $('send').addEventListener('click', async () => {
    const text = $('prompt').value.trim();
    if (!text) return;
    if (currentId === null) clear();
    else $('notice').textContent = '';
    const previousId = currentId;
    let turnId;
    let result;
    try {
      const turn = client.send(text, {
        // onDelta gets the whole answer so far: replace the text, never append.
        onDelta: (soFar) => { $('output').textContent = soFar; },
        onStep: (s) => {
          const li = document.createElement('li');
          li.textContent = `tool ${s.phase}: ${s.tool}`;
          $('steps').appendChild(li);
        },
      });
      turnId = turn.id;
      currentId = turnId;
      result = await turn;
    } catch (err) {
      result = { ok: false, error: { message: err.message } };
    }
    // A turn refused as busy hands Cancel back to the turn that is still running.
    if (currentId === turnId) currentId = result.error?.code === 'busy' ? previousId : null;
    if (!result.ok && result.error) {
      const { message, hint } = result.error;
      $('notice').textContent = hint ? `${message} ${hint}` : message;
    }
  });
  $('cancel').addEventListener('click', () => {
    if (currentId) client.cancel(currentId);
  });
  $('new').addEventListener('click', () => {
    client.newConversation();
    clear();
  });

  client.connect();
}
