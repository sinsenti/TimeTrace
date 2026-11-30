// Run only on a disposable daemon with the fake Assistant proposing two synthetic sessions
// on 2092-07-28 and one custom instruction. The draft, Calendar and settings APIs are real.
async function probeReactAIReview() {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  async function wait(fn, label) {
    for (let i = 0; i < 160; i++) {
      const value = typeof fn === 'function' && await fn();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(`Missing ${label}`);
  }
  const visible = (text, root = document.body) => wait(() => root.innerText.includes(text), text);
  const button = (text, root) => [...root.querySelectorAll('button')].find(el =>
    (el.getAttribute('aria-label') ?? el.textContent).trim() === text && !el.matches(':disabled') && el.getClientRects().length);
  const click = async (text, root = document) => (await wait(() => button(text, root), text)).click();
  const get = async path => {
    const result = await fetch(path, { cache: 'no-store' });
    if (!result.ok) throw Error(`Read failed: ${result.status}`);
    return result.json();
  };
  const range = new URLSearchParams({ start: new Date('2092-07-28T00:00:00').toISOString(), end: new Date('2092-07-29T00:00:00').toISOString() });
  const saved = async note => (await get(`/agenda?${range}`)).items.filter(row => row.notes === note);
  const drawer = () => document.querySelector('#assistant-drawer:not([hidden])');
  const block = note => [...document.querySelectorAll('.calendar-event-ai-draft')].find(el => el.textContent.includes(note));
  const current = () => drawer()?.querySelector('[data-conversation]')?.dataset.conversation;
  const applyNote = 'Synthetic review apply', rejectNote = 'Synthetic review reject';
  check(!(await saved(applyNote)).length && !(await saved(rejectNote)).length, 'Test requires fresh synthetic session data');
  if (!drawer()) await click('Assistant');
  const previous = current();
  await click('New chat', drawer());
  await wait(() => current() && current() !== previous && drawer().querySelector('.assistant-composer'), 'new chat');
  async function send(text) {
    const input = drawer().querySelector('.assistant-composer textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await click('Send', drawer());
    await visible('Proposal saved for your review.', drawer());
  }
  await send('Propose a synthetic block for approval');
  const ghost = await wait(() => block(applyNote), 'unapproved Calendar preview');
  check(!ghost.classList.contains('fc-event-draggable') && !(await saved(applyNote)).length, 'Draft must not create a saved entry or be draggable');
  await click('Close Assistant', drawer());
  ghost.click();
  await wait(() => drawer()?.querySelector('[data-ai-proposal-item]')?.textContent.includes(applyNote), 'exact review target');
  await click('Review', drawer()); // Approval is available directly in the transcript too.
  const inline = await wait(() => drawer()?.querySelector('.assistant-inline-proposal[open] [data-ai-proposal-item]'), 'inline proposal');
  check(inline.textContent.includes(applyNote) && inline.querySelector('.assistant-proposal-interval')?.textContent,
    'The chat card must show the exact same proposal and time range');
  const decisions = () => drawer()?.querySelector('.assistant-proposal-card');
  async function confirmAction(label) {
    await click(label, decisions());
    const confirm = await wait(() => document.querySelector('dialog.app-dialog[open]'), 'confirmation');
    await click(label, confirm);
  }
  await confirmAction('Approve');
  await visible('1 of 1 changes applied.', drawer());
  await wait(async () => (await saved(applyNote)).length === 1 && !block(applyNote), 'saved Calendar item');

  // Simulate a committed undo with a lost response. Verify there is no second write.
  const original = window.fetch;
  let undoWrites = 0;
  window.fetch = async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
    if (path.endsWith('/undo') && path.startsWith('/api/ai/drafts/batches/')) {
      const response = await original(input, init);
      undoWrites++;
      check(response.ok, 'Undo must reach the real daemon');
      throw Error('Synthetic lost acknowledgment');
    }
    return original(input, init);
  };
  try {
    await confirmAction('Undo');
    await visible('The decision was not confirmed.', drawer());
    await click('Recheck saved proposal', drawer());
    await visible('Saved proposal rechecked.', drawer());
    check(undoWrites === 1 && !(await saved(applyNote)).length, 'Recheck must not replay undo');
  } finally { window.fetch = original; }
  await confirmAction('Reapply');
  await visible('1 of 1 changes applied.', drawer());
  check((await saved(applyNote)).length === 1, 'Reapply must create one replacement');

  await send('Propose a synthetic block for rejection');
  await wait(() => block(rejectNote), 'second draft preview');
  await click('Close Assistant', drawer());
  block(rejectNote).click();
  await wait(() => decisions()?.textContent.includes(rejectNote), 'rejected item');
  await confirmAction('Reject');
  await visible('1 of 1 changes rejected.', drawer());
  await wait(() => !block(rejectNote), 'rejected draft removed');
  check(!(await saved(rejectNote)).length, 'Reject must not write a session');

  await click('Review', drawer());
  const prior = (await get('/api/ai/settings')).custom_instructions;
  await send('Please remember this for future chats: use synthetic notes for acceptance tests.');
  check((await get('/api/ai/settings')).custom_instructions === prior, 'Remember tool must not change instructions');
  await click('Save to custom instructions', drawer());
  await visible('Saved to custom instructions for future conversations.', drawer());
  check((await get('/api/ai/settings')).custom_instructions.includes('Use synthetic notes for acceptance tests.'), 'Approved instruction was not saved');
  return { width: innerWidth, undoWrites, exactReadback: true };
}
