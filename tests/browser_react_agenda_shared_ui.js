// Run in Orca on isolated FastAPI, at /agenda-preview?date=2000-11-15.
async function probeReactAgendaSharedLinks() {
  const check = (truth, message) => { if (!truth) throw Error(message); };
  const day = document.querySelector('input[type=date]').value;
  check(day === '2000-11-15', `first render ignored local date: ${day}`);
  const links = Object.fromEntries([...document.querySelectorAll('header a')].map(a => [a.textContent, a]));
  const fallback = new URL(links['Back to current Agenda'].href);
  check(fallback.pathname === '/agenda-view' && fallback.searchParams.get('date') === day, 'fallback lost local day');
  for (const [label, path, params] of [
    ['Calendar', '/calendar-preview', {date: day, view: 'timeGridDay'}], ['Tasks', '/tasks', {}],
    ['Statistics', '/stats', {}], ['Habits', '/habits-view', {}], ['Revision', '/revision', {date: day}],
    ['Weekly review', '/weekly-review-preview', {week_start: day}], ['Focus & goals', '/timer-settings', {}],
    ['Preferences', '/settings', {}],
  ]) {
    const link = links[label];
    check(link?.target === '_blank' && link.rel.includes('noopener'), `${label} replaces the Agenda and its drafts`);
    const url = new URL(link.href);
    check(url.pathname === path && Object.entries(params).every(([name, value]) => url.searchParams.get(name) === value), `${label} lost its destination context`);
    check((await fetch(url)).ok, `${label} does not reach the real owning page`);
  }
  return {day, width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth};
}

function sharedAgendaFixture() {
  const check = (truth, message) => { if (!truth) throw Error(message); };
  check(location.origin === 'http://127.0.0.1:18206' && location.pathname === '/agenda-preview', 'Use the isolated preview');
  const realFetch = window.fetch.bind(window);
  async function api(url, body) {
    const response = await realFetch(url, body === undefined ? {cache:'no-store'} : {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
    });
    const result = await response.json();
    check(response.ok, `${url}: ${JSON.stringify(result)}`);
    return result;
  }
  const wait = async (predicate, message) => {
    const until = performance.now() + 10000;
    while (!predicate()) {
      check(performance.now() < until, message);
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  };
  const click = async (label, root = document) => {
    const match = () => [...root.querySelectorAll('button')].find(b => !b.disabled && b.getClientRects().length &&
      (b.getAttribute('aria-label') || b.textContent) === label);
    await wait(match, `No enabled ${label}`);
    match().focus();
    match().click();
  };
  return {check, realFetch, api, wait, click};
}

async function seedReactAgendaFocus() {
  const {check, api} = sharedAgendaFixture();
  check((await api('/health')).db_file.includes('/react-design-review/slice-92-shared-ui.'), 'Use the disposable database');
  const task = await api('/api/tasks', {title:`Synthetic Focus ${crypto.randomUUID().slice(0, 8)}`});
  const {timer} = await api('/timers', {task_id:task.id, operation_id:crypto.randomUUID(), pause_when_idle:false});
  await api(`/timers/${timer.id}/focus-settings`, {operation_id:crypto.randomUUID(), expected_revision:timer.revision,
    enabled:true, work_minutes:1, break_minutes:1, behavior:'notify_only'});
  return {id:timer.id, title:task.title};
}

async function probeReactAgendaFocus(timer) {
  const {check, api, wait, click} = sharedAgendaFixture();
  const before = await api(`/timers/${timer.id}`);
  check(before.focus.phase === 'work_due' && before.state === 'running', 'Focus fixture has not reached its daemon cutoff');
  const root = document.querySelector('[aria-label="Timer notifications and actions"]');
  check(root, 'No Focus notices/actions surface');
  const card = () => [...root.querySelectorAll('div')].find(div => div.textContent.startsWith(timer.title) && div.querySelector('button'));
  await wait(card, 'Focus action for the due timer is missing');
  await click('Take break', card());
  const read = async () => api(`/timers/${timer.id}`);
  await wait(() => card()?.textContent.includes('On a break'), 'Break was not reflected in the preview');
  const resting = await read();
  check(resting.state === 'paused' && resting.focus.phase === 'break', 'Focus break did not pause the exact timer');
  await click('Resume work', card());
  await wait(() => !card(), 'Returned timer still has a due action');
  const resumed = await read();
  check(resumed.state === 'running' && resumed.focus.generation > resting.focus.generation, 'Resume did not start a new Focus period');
  const notice = [...root.querySelectorAll('p')].find(p => p.textContent.includes(timer.title) && p.querySelector('button'));
  if (notice) {
    await click('Dismiss notice', notice);
    await wait(() => !notice.isConnected, 'Dismissal did not remove the notice');
    const {notices} = await api('/timer-notifications');
    check(!notices.some(n => n.timer_id === timer.id && !n.acknowledged && n.status !== 'cancelled'), 'Notice dismissal was not saved');
  }
  return {id:timer.id, generation:resumed.focus.generation, dismissed:Boolean(notice)};
}

async function seedReactAgendaSharedEntry(day = '2000-11-15') {
  const {check, api} = sharedAgendaFixture();
  check((await api('/health')).db_file.includes('/react-design-review/slice-92-shared-ui.'), 'Use the disposable database');
  const task = await api('/api/tasks', {title:`Synthetic Context ${crypto.randomUUID().slice(0, 8)}`});
  const plan = await api('/scheduled-sessions', {task_id:task.id, start_time:`${day}T09:00:00Z`, end_time:`${day}T09:30:00Z`});
  const {timer} = await api('/timers', {task_id:task.id, operation_id:crypto.randomUUID(), pause_when_idle:false});
  return {day, id:plan.id, title:task.title, timer:timer.id, started:timer.running_start, revision:timer.revision};
}

async function probeReactAgendaSharedEntry(fixture) {
  const {check, api, wait, click} = sharedAgendaFixture();
  await wait(() => document.querySelector('#entry-details h3')?.textContent === fixture.title, 'Deep link did not open the exact entry');
  await wait(() => document.querySelector('.timer-current strong')?.textContent === fixture.title, 'Deep link did not select the exact timer');
  const date = document.querySelector('input[type=date]').value;
  check(date === fixture.day, 'Deep link did not keep the fixture local day');
  const fallback = new URL([...document.querySelectorAll('header a')].find(a => a.textContent === 'Back to current Agenda').href);
  check(fallback.searchParams.get('entry') === fixture.id && fallback.searchParams.get('timer') === fixture.timer, 'Current Agenda link lost evidence context');
  const appearance = document.querySelector('[aria-label=Appearance]');
  const theme = appearance.querySelector('select');
  theme.value = 'porcelain';
  theme.dispatchEvent(new Event('change', {bubbles:true}));
  check(document.documentElement.dataset.lightTheme === 'porcelain', 'Preview did not apply the shared light theme');
  const original = document.documentElement.dataset.appearance;
  await click(`Switch to ${original === 'light' ? 'dark' : 'light'} appearance`, appearance);
  check(document.documentElement.dataset.appearance !== original, 'Shared appearance control did not apply');
  await click(`Switch to ${original} appearance`, appearance);
  const current = await api(`/timers/${fixture.timer}`);
  check(current.running_start === fixture.started && current.revision === fixture.revision, 'Navigation or appearance wrote to the timer');
  return { id:fixture.id, timer:fixture.timer, fallback:fallback.href, width:innerWidth,
    overflow:document.documentElement.scrollWidth > innerWidth };
}

async function probeReactAgendaAssignment(loseReply = false) {
  const {check, realFetch, api, wait, click} = sharedAgendaFixture();
  check((await api('/health')).db_file.includes('/react-design-review/slice-92-shared-ui.'), 'Use the disposable database');
  const task = await api('/api/tasks', {title:`Synthetic Assignment ${crypto.randomUUID().slice(0, 8)}`});
  await click('Today');
  await click('Start unassigned');
  await wait(() => document.querySelector('.timer-current strong')?.textContent === 'Unassigned', 'Unassigned timer was not selected');
  const {timers} = await api('/timers');
  const timer = timers.find(t => !t.task_id);
  check(timer?.state === 'running', 'No running unassigned timer');
  await click('Stop & record');
  const dialog = () => document.querySelector('.stop-review-dialog[open]');
  await wait(dialog, 'Reviewed Stop did not open');
  await click('Save actual time', dialog());
  await wait(() => !dialog(), 'Stop did not close after acknowledgement');
  const assignment = () => document.querySelector('[aria-label="Optional saved work assignment"]:not([hidden])');
  await wait(assignment, 'Acknowledged taskless Stop did not offer optional assignment');
  const checkboxes = [...assignment().querySelectorAll('input[type=checkbox]')];
  check(checkboxes.length === 1 && checkboxes[0].checked, 'Assignment did not name precisely the saved interval');
  const id = checkboxes[0].parentElement.textContent.trim().split(' · ')[0];
  const before = await api(`/recorded-work/${id}`);
  check(before.task_id === null, 'Work must be saved taskless before assignment');
  const dropdown = assignment().querySelector('[aria-label="Assignment existing task"]');
  await wait(() => [...dropdown.options].some(o => o.value === task.id), 'Existing task is not offered');
  dropdown.value = task.id;
  dropdown.dispatchEvent(new Event('change', {bubbles:true}));
  let writes = 0;
  let reads = 0;
  let request;
  if (loseReply) window.fetch = async (resource, options) => {
    const path = new URL(typeof resource === 'string' ? resource : resource.url, location.href).pathname;
    const response = await realFetch(resource, options);
    if (path === '/recorded-work/assignment') {
      writes++;
      request = JSON.parse(options.body);
      check(response.ok, 'Assignment must commit before dropping its response');
      throw Error('Simulated lost assignment response after real commit');
    }
    if (request && path === `/operations/${request.operation_id}`) reads++;
    return response;
  };
  try {
    await click('Assign selected saved work', assignment());
    if (loseReply) await click('Check / retry exact assignment', assignment());
    await wait(() => assignment()?.textContent.includes('Saved work assigned.'), 'Assignment was not acknowledged');
    const after = await api(`/recorded-work/${id}`);
    check(after.task_id === task.id && after.revision === before.revision + 1, 'Assignment did not update exactly the saved interval once');
    check(after.start_time === before.start_time && after.end_time === before.end_time, 'Assignment shifted saved endpoints');
    check(!(await api('/timers')).timers.some(t => t.id === timer.id), 'Assignment restarted the saved timer');
    if (loseReply) check(writes === 1 && reads === 1, 'Finalized assignment must settle on receipt read without a replay');
    await wait(() => [...document.querySelectorAll('.ledger [role="button"], .ledger button')].some(b => b.textContent.includes(task.title)) ||
      [...document.querySelectorAll('.ledger summary')].some(summary => summary.textContent.includes(task.title)), 'Ledger did not refresh task attribution');
    return {id, task:task.id, lost:loseReply, writes, reads};
  } finally { window.fetch = realFetch; }
}
