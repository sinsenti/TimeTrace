// Orca eval probe; run with an isolated daemon and two tabs on the same exact task.
async ({ mode, id }) => {
  const ok = (condition, message) => { if (!condition) throw Error(message); };
  const request = async (path, body) => {
    const res = await fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    ok(res.ok, `${path}: ${res.status}`);
    return res.json();
  };
  const review = (text) => ({ task_id: id, difficulty: 3, what_went_well: text, blockers: 'Published blocker', key_takeaways: '' });
  if (mode === 'seed') {
    id = (await request('/api/tasks', { title: 'Synthetic review ownership' })).id;
    await request('/api/task-reviews', review('Initial published review'));
    return id;
  }
  const field = () => document.querySelector('#td-postmortem').parentElement.querySelector('textarea');
  const button = text => [...document.querySelectorAll('button')].find(el => el.textContent === text);
  const wait = async test => {
    for (let i = 0; i < 200; i++) {
      if (test()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw Error(`Condition did not settle; review shows ${field()?.value}`);
  };
  const input = (value, node = field()) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const refresh = async () => {
    await wait(() => !button('Refresh task')?.disabled);
    const original = window.fetch;
    let reached = false, release;
    const barrier = new Promise(resolve => { release = resolve; });
    window.fetch = async (...args) => {
      const res = await original(...args);
      if (new URL(args[0]?.url ?? args[0], location.href).pathname === `/api/tasks/${id}/stats`) {
        reached = true;
        await barrier;
      }
      return res;
    };
    try {
      button('Refresh task').click();
      await wait(() => reached && button('Refresh task')?.disabled);
    } finally { release(); window.fetch = original; }
    await wait(() => !button('Refresh task')?.disabled);
  };
  await wait(() => field());
  if (mode === 'difficulty-range') {
    const select = document.querySelector('#td-postmortem').parentElement.querySelector('select');
    const choices = [...select.options].map(option => option.value);
    ok(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].every(value => choices.includes(value)),
      `Expected Difficulty 1–10, got ${choices.join(', ')}`);
    const prior = await request(`/api/task-reviews/${id}`);
    ok(select.value === String(prior.difficulty), 'Editor must show the exact published Difficulty');
    const original = window.fetch;
    let writes = 0;
    window.fetch = (...args) => {
      if ((args[0]?.method ?? args[1]?.method) === 'POST' && new URL(args[0]?.url ?? args[0], location.href).pathname === '/api/task-reviews') writes++;
      return original(...args);
    };
    try {
      select.value = '10';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(() => !button('Save task review').disabled);
      ok(writes === 0 && (await request(`/api/task-reviews/${id}`)).difficulty === prior.difficulty, 'Selection is a draft only');
      button('Save task review').click();
      await wait(() => document.querySelector('#td-postmortem').parentElement.textContent.includes('Review saved'));
      await refresh();
      const saved = await request(`/api/task-reviews/${id}`);
      ok(writes === 1 && saved.difficulty === 10 && select.value === '10', 'Difficulty 10 must round trip with one acknowledged write');
      for (const key of ['what_went_well', 'blockers', 'key_takeaways']) ok(saved[key] === prior[key], `Unexpected change to ${key}`);
      ok(button('Discard review edits').disabled, 'Acknowledged Difficulty 10 must stay clean after refresh');
      return { mode, choices, writes, saved: saved.difficulty };
    } finally { window.fetch = original; }
  } else if (mode === 'other-tab') {
    input('Published by another tab');
    button('Save task review').click();
    await wait(() => document.querySelector('#td-postmortem').parentElement.textContent.includes('Review saved'));
  } else if (mode === 'clean-refresh') {
    await refresh();
    ok(field().value === 'Published by another tab', `Clean refresh retained stale text: ${field().value}`);
    ok(button('Discard review edits').disabled, 'Refreshed clean review must stay clean');
  } else if (mode === 'dirty-refresh') {
    input('My local text');
    await request('/api/task-reviews', review('New saved review'));
    await refresh();
    await wait(() => document.querySelector('#td-postmortem').parentElement.querySelector('[role=alert]'));
    ok(field().value === 'My local text', 'Local text was lost');
    ok(button('Save task review').disabled, 'Observed conflict still permits a save');
    await wait(() => !button('Discard review edits').disabled);
    button('Discard review edits').click();
    await wait(() => field().value === 'New saved review' && button('Discard review edits').disabled);
    ok((await request(`/api/task-reviews/${id}`)).what_went_well === 'New saved review', 'Published review was clobbered');
  } else if (mode === 'lost-ack' || mode === 'newer-text' || mode === 'preflight') {
    const saved = await request(`/api/task-reviews/${id}`);
    const fetchOriginal = window.fetch;
    let writes = 0;
    window.fetch = async (...args) => {
      const url = new URL(args[0]?.url ?? args[0], location.href);
      if ((args[0]?.method ?? args[1]?.method) !== 'POST' || url.pathname !== '/api/task-reviews') return fetchOriginal(...args);
      writes++;
      const res = await fetchOriginal(...args);
      ok(res.ok, 'Actual save must succeed before probe delays the ACK');
      if (mode === 'lost-ack') throw new TypeError('Synthetic missing acknowledgement');
      if (mode === 'newer-text') input('Text typed during save');
      return res;
    };
    try {
      const capture = mode === 'newer-text' ? 'Another captured save' : 'Captured save';
      input(capture);
      await wait(() => !button('Save task review').disabled);
      if (mode === 'preflight') await fetchOriginal('/api/task-reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...saved, what_went_well: 'Concurrent update before save' }) });
      button('Save task review').click();
      const status = () => document.querySelector('#td-postmortem').parentElement.querySelector('[role=status]')?.textContent;
      await wait(() => !button('Refresh task').disabled && /Nothing was written|Review save incomplete|Review saved/.test(status()));
      if (mode === 'preflight') {
        ok(writes === 0, 'Observed changed review must not be overwritten');
        ok(field().value === 'Captured save', 'Blocked save lost the draft');
        button('Discard review edits').click();
        await wait(() => field().value === 'Concurrent update before save');
        return { mode, writes };
      }
      ok(writes === 1, 'Expected exactly one review POST');
      await refresh();
      ok(field().value === (mode === 'newer-text' ? 'Text typed during save' : 'Captured save'), 'Refresh did not reconcile saved and newer drafts');
      ok(button('Discard review edits').disabled === (mode === 'lost-ack'), 'Wrong dirty state after exact readback');
      ok((await request(`/api/task-reviews/${id}`)).what_went_well === capture, 'Wrong public saved review');
    } finally { window.fetch = fetchOriginal; }
  }
  return { mode, value: field().value };
}
