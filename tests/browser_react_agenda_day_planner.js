// Public UI probe for B · Day planner. Only the disposable 18401 daemon is allowed.
// Seed once, save the returned fixture, then probe at 390px and 1440px on the same origin.
async function seedAgendaDayPlanner() {
  const response = await fetch('/health');
  const health = await response.json();
  if (location.origin !== 'http://127.0.0.1:18401' ||
      !/^\/tmp\/timetrace-day-planner\.[^/]+\/test\.db$/.test(health.db_file)) throw Error('Use the isolated day-planner daemon');
  const tasks = await fetch('/api/tasks?status=all&limit=1').then(response => response.json());
  const timers = await fetch('/timers').then(response => response.json());
  if (tasks.length || timers.timers.length) throw Error('Start with an empty disposable day-planner database');
  const post = async (path, body) => {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
    return response.json();
  };
  const title = `Day planner ${Date.now()}`;
  const task = await post('/api/tasks', { title, priority: 'high' });
  const other = await post('/api/tasks', { title: `${title} paused`, priority: 'medium' });
  const day = '2000-11-15';
  const at = (date, time) => new Date(`${date}T${time}:00`).toISOString();
  const entry = (path, date, start, endDate, end, extra = {}) => post(path, {
    task_id: task.id, start_time: at(date, start), end_time: at(endDate, end), notes: 'planner needle', ...extra,
  });
  const carry = await entry('/recorded-work', '2000-11-14', '23:30', day, '00:30');
  const plan = await entry('/scheduled-sessions', day, '14:30', day, '15:05');
  const work = await entry('/recorded-work', day, '10:10', day, '10:45');
  const legacy = await entry('/sessions', day, '12:00', day, '12:15');
  await post('/all-day-events', { title: `${title} all day`, start_date: day, end_date: '2000-11-16' });
  const future = new Date();
  future.setDate(future.getDate() + 2);
  const projectionDay = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-${String(future.getDate()).padStart(2, '0')}`;
  const projectedTitle = `${title} projected`;
  await post('/api/tasks', {
    title: projectedTitle, priority: 'low', is_recurring: true, recurrence_rule: 'daily',
    recurrence_rrule: 'FREQ=DAILY;COUNT=1', recurrence_dtstart: at(projectionDay, '09:00'),
    recurrence_duration_minutes: 25, recurrence_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  await entry('/scheduled-sessions', projectionDay, '11:00', projectionDay, '11:30');
  const running = (await post('/timers', { task_id: task.id, operation_id: crypto.randomUUID() })).timer;
  const paused = (await post('/timers', { task_id: other.id, operation_id: crypto.randomUUID() })).timer;
  await post(`/timers/${paused.id}/pause`, { expected_revision: paused.revision, operation_id: crypto.randomUUID() });
  return { day, title, projectionDay, projectedTitle, carry: carry.id, plan: plan.id, work: work.id,
    legacy: legacy.id, running: running.id, paused: paused.id };
}

async function probeAgendaDayPlanner(fixture, narrow) {
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const health = await fetch('/health').then(response => response.json());
  assert(location.origin === 'http://127.0.0.1:18401' && location.pathname === '/agenda-preview' &&
    /^\/tmp\/timetrace-day-planner\.[^/]+\/test\.db$/.test(health.db_file), 'Use the isolated day-planner daemon');
  assert(narrow ? innerWidth === 390 : innerWidth === 1440, 'Wrong viewport');
  const query = selector => document.querySelector(selector);
  const button = (text, root = document) => [...root.querySelectorAll('button')]
    .find(row => row.getClientRects().length && row.textContent.trim() === text);
  const wait = async (read, message) => {
    for (let i = 0; i < 160; i++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(`Not observed: ${message}`);
  };
  const input = (field, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const local = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  await wait(() => query('.day-field input')?.value === fixture.day && query(narrow ? '.agenda-day-timeline' : '.ledger'), 'selected day');
  await wait(() => query('.timer-panel')?.textContent.includes('As of') && !query('.timer-notice')?.textContent, 'fresh timers');
  const before = await fetch('/timers').then(response => response.json()).then(data => data.timers.map(timer => [timer.id, timer.revision]));
  const writes = [], reads = [], original = window.fetch;
  window.fetch = (input, init) => {
    const method = input instanceof Request ? input.method : init?.method || 'GET';
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (method !== 'GET') writes.push([method, url.pathname]);
    if (url.pathname === '/agenda') reads.push(url);
    return original(input, init);
  };
  try {
    assert(document.documentElement.scrollWidth <= innerWidth, 'Horizontal overflow');
    const filters = query('.agenda-history-filters');
    const discovery = query('.agenda-activity-options');
    if (!narrow) {
      assert(!query('.agenda-week-strip') && !query('.agenda-timer-dock') && query('.timer-choices'), 'Desktop timer layout changed');
      const panels = [...query('.agenda-preview-body').children].filter(row => row.matches(
        '.timer-panel, .discovery, .agenda-day-controls, .ledger-progress, .agenda-activity-options, .google-events, .history'));
      assert(panels.map(row => [...row.classList].find(name => ['timer-panel', 'discovery', 'agenda-day-controls',
        'ledger-progress', 'agenda-activity-options', 'google-events', 'history'].includes(name))).join(',') ===
        'timer-panel,discovery,agenda-day-controls,ledger-progress,agenda-activity-options,google-events,history', 'Desktop source order changed');
      assert(filters.open && discovery.open && getComputedStyle(filters.querySelector('summary')).display === 'none', 'Desktop filters/discovery changed');
      assert(query('#history-title').textContent === 'History & Plans' && query('.ledger-group'), 'Desktop grouped ledger changed');
      const ledger = query('.history').getBoundingClientRect(), inspector = query('#entry-details').getBoundingClientRect();
      assert(inspector.top === ledger.top && inspector.left > ledger.left, 'Desktop inspector is not a rail');
      return { narrow, desktopGroupedHistory: true, writes: writes.length };
    }
    const days = () => [...document.querySelectorAll('.agenda-week-strip button')];
    assert(days().length === 7 && days().find(row => row.getAttribute('aria-pressed') === 'true')?.dataset.day === fixture.day, 'Week strip selection');
    assert(days().every(row => row.getBoundingClientRect().height >= 44), 'Day targets too small');
    assert(!filters.open && !discovery.open, 'Mobile optional controls should start collapsed');
    const dock = await wait(() => query('.agenda-timer-dock'), 'selected dock');
    assert(getComputedStyle(dock).position === 'fixed' && dock.getBoundingClientRect().bottom <= innerHeight, 'Dock is not pinned');
    assert(query('.agenda-other-timers')?.getBoundingClientRect().top < query('.history').getBoundingClientRect().top, 'Other timers must precede activity');
    assert(query('[aria-label="All day"]')?.textContent.includes(`${fixture.title} all day`), 'Missing all-day evidence');
    const timeline = query('.agenda-day-timeline');
    const entries = [...timeline.querySelectorAll('button')];
    const times = entries.map(row => Date.parse(row.querySelector('time').dateTime));
    assert(times.every((time, index) => !index || times[index - 1] <= time), 'Rows not chronological');
    assert(entries[0].textContent.includes('Carry-in') && timeline.textContent.includes('Scheduled plan') &&
      timeline.textContent.includes('Recorded work') && timeline.textContent.includes('Uncertain legacy'), 'Lost classification/carry-in evidence');
    const planned = entries.find(row => row.textContent.includes('Scheduled plan'));
    planned.click();
    await wait(() => query('#entry-details h3')?.textContent === fixture.title, 'existing inspector');
    await wait(() => query('#details-title') === document.activeElement, 'inspector focus');
    assert(query('#entry-details').textContent.includes('Current schedule'), 'Inspector schedule evidence');
    filters.querySelector('summary').click();
    input(filters.querySelector('input[type="search"]'), 'no such task');
    await wait(() => !query('.agenda-day-timeline'), 'filtered timeline');
    assert(query('#entry-details h3')?.textContent === fixture.title && filters.querySelector('summary').textContent.includes('1 active'), 'Filters replaced inspector/hidden active state');
    filters.querySelector('summary').click();
    input(query('#task-search'), fixture.title);
    query('.agenda-week-controls [aria-label="Next week"]').click();
    await wait(() => query('.day-field input').value === '2000-11-22', 'next week');
    assert(query('#task-search').value === fixture.title && query('.agenda-history-filters input').value === 'no such task', 'Date navigation changed independent searches');
    assert(!query('#entry-details h3'), 'Old record selection survived a different day');
    query('.agenda-week-controls [aria-label="Previous week"]').click();
    await wait(() => query('.day-field input').value === fixture.day, 'previous week');
    query('.agenda-history-filters summary').click();
    input(query('.agenda-history-filters input'), '');
    await wait(() => query('.agenda-day-timeline'), 'cleared filters');
    const settings = { ...getUserSettings(), firstDayOfWeek: 0 };
    localStorage.setItem('timetrace_user_settings', JSON.stringify(settings));
    window.dispatchEvent(new StorageEvent('storage', { key: 'timetrace_user_settings' }));
    await wait(() => days()[0]?.dataset.day === '2000-11-12', 'Sunday first-day preference');
    days().find(row => row.dataset.day === '2000-11-16').click();
    await wait(() => query('.day-field input').value === '2000-11-16', 'strip day selection');
    button('Back to today').click();
    await wait(() => query('.day-field input').value === local(new Date()), 'local Today');
    assert(!query('.day-field input').getClientRects().length, 'Date field should be tucked under Go to date');
    query('.agenda-week-jump summary').click();
    assert(query('.day-field input').getClientRects().length, 'Go to date reveals the native date picker');
    assert(reads.length && reads.every(url => url.searchParams.get('include_task_titles') === 'true'), 'Lost typed Agenda projection read');
    input(query('.day-field input'), fixture.day);
    await wait(() => query('.agenda-day-timeline'), 'return fixture');
    query('.agenda-week-jump summary').click();
    button('Plan session').click();
    await wait(() => query('.plan-dialog[open]'), 'existing Plan editor');
    button('Cancel', query('.plan-dialog')).click();
    button('Record actual work').click();
    await wait(() => query('.work-editor[open]'), 'existing manual recording');
    button('Discard draft', query('.work-editor')).click();
    const more = button('More timer controls');
    more.click();
    await wait(() => !document.getElementById(more.getAttribute('aria-controls')).hidden, 'timer secondary controls');
    assert(query('.timer-entry-note') && button('Adjust time'), 'Existing note/correction controls missing');
    more.click();
    const after = await fetch('/timers').then(response => response.json()).then(data => data.timers.map(timer => [timer.id, timer.revision]));
    assert(JSON.stringify(before) === JSON.stringify(after) && !writes.length, 'Read-only navigation/inspection sent a write or changed timers');
    return { narrow, chronological: true, weekNavigation: true, localToday: true, filtersAndInspector: true, editors: true, writes: writes.length };
  } finally { window.fetch = original; }
}
