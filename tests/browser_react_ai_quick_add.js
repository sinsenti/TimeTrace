// Run on an isolated React Tasks page. Fake only the AI responses; Save uses the real daemon.
async function probeAIQuickAdd() {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  async function wait(fn) {
    for (let n = 0; n < 100; n++) {
      const value = fn();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Timed out waiting for the task editor');
  }
  const button = (label, root = document) => [...root.querySelectorAll('button')].find(el =>
    el.textContent.trim() === label && !el.disabled && el.getClientRects().length);
  const field = (label, root) => [...root.querySelectorAll('label')].find(el => el.textContent.trim() === label)?.control;
  const set = (el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const original = window.fetch;
  let creates = 0, parses = 0, classified = 0, release;
  const token = `AI parity ${Date.now()}`;
  window.fetch = async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (path === '/api/ai/quick-add/classify') {
      classified++;
      return Response.json({ tier: 2, reason: 'fake' });
    }
    if (path === '/api/ai/quick-add/parse') {
      parses++;
      if (parses === 1) await new Promise(resolve => { release = resolve; });
      return Response.json({ tier: 2, reason: 'fake', fields: { title: token, tags: 'writing',
        priority: 'high', due_date: '2092-07-29', estimated_duration_minutes: 45 } });
    }
    if (path === '/api/tasks' && method === 'POST') creates++;
    return original(input, init);
  };
  try {
    (await wait(() => button('Create task'))).click();
    const dialog = await wait(() => document.querySelector('.task-editor-dialog[open]'));
    [...dialog.querySelectorAll('summary')].find(el => el.textContent === 'AI Quick Add').click();
    const prompt = field('Describe the task', dialog);
    const title = field('Task title', dialog);
    set(prompt, 'write an outline by next Tuesday');
    await wait(() => classified === 1 && dialog.textContent.includes('may send this text'));
    check(parses === 0 && creates === 0, 'Typing must not parse or create');
    button('Parse', dialog).click();
    await wait(() => release);
    set(title, 'My newer edit');
    release();
    await wait(() => dialog.textContent.includes('Your edits were kept'));
    check(title.value === 'My newer edit', 'Late parse overwrote typing');
    button('Parse', dialog).click();
    await wait(() => title.value === token && dialog.textContent.includes('Review them before saving'));
    check(creates === 0 && field('Default tags', dialog).value === '#writing' &&
      field('Estimated duration', dialog).value === '45m', 'Parse should only prefill a task draft');
    button('Save task', dialog).click();
    await wait(() => !dialog.open);
    const tasks = await (await original('/api/tasks')).json();
    const saved = tasks.find(task => task.title === token);
    check(creates === 1 && saved?.priority === 'high' && saved.estimated_minutes === 45,
      'Expected one task with the reviewed fields');
    return { task: saved.id, parses, creates };
  } finally { release?.(); window.fetch = original; }
}
