// Real Orca / FastAPI probe. Run only on the isolated ticket port.
async function probeCalendarPlanning(phase) {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  check(location.origin === 'http://127.0.0.1:18231' && location.pathname === '/calendar-preview', 'Wrong origin');
  const wait = async (test, message) => {
    for (let i = 0; i < 200; i++) {
      const value = test(); if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(message + ': ' + (document.querySelector('dialog[open]')?.innerText || document.body.innerText).slice(0, 1200));
  };
  const buttonLabel = b => b.getAttribute('aria-label') || b.textContent;
  const button = name => wait(() => [...([...document.querySelectorAll('dialog[open]')].at(-1) ?? document).querySelectorAll('button')]
    .find(b => !b.matches(':disabled') && (typeof name === 'string' ? buttonLabel(b) === name : name.test(buttonLabel(b)))), `Missing ${name}`);
  const click = async name => (await button(name)).click();
  const status = message => wait(() => document.body.textContent.includes(message), `Missing ${message}`);
  const savedStatus = message => wait(() => !document.querySelector('dialog[open]') &&
    document.querySelector('.calendar-range')?.textContent.includes(message), `Slot dialog did not close with ${message}`);
  const set = (label, value) => {
    const el = [...document.querySelectorAll('input, select, textarea')].find(x => x.getAttribute('aria-label') === label || [...x.labels].some(l =>
      [...l.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim() === label)));
    check(el, `Missing ${label}`);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true}));
  };
  const panel = await wait(() => [...document.querySelectorAll('summary')].find(x => x.textContent === 'Planning tasks'), 'Missing Planning tasks');
  if (!panel.parentElement.open) panel.click();
  if (phase === 'red') return 'Planning tasks available';
  const mobile = phase === 'mobile';
  check(mobile ? innerWidth === 390 && matchMedia('(pointer: coarse)').matches : innerWidth > 704, 'Incorrect viewport');
  const network = window.fetch;
  const writes = [];
  let mode = '', competingTask;
  const taskApi = id => `/api/tasks/${id}`;
  async function request(path, method = 'GET', data) {
    const response = await network(path, {method, cache:'no-store', ...(data ? {headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {})});
    check(response.ok, `${method} ${path}: ${response.status}`);
    return response.json();
  }
  const local = value => new Date(value).toISOString();
  const future = '2092-05-23T08:00';
  const day = '2092-05-23';
  const getRows = async (date = day) => (await request(`/agenda?${new URLSearchParams({start:local(date+'T00:00'),end:local(date+'T23:59')})}`)).items;
  window.fetch = async (...args) => {
    const req = args[0] instanceof Request ? args[0] : new Request(...args);
    const path = new URL(req.url).pathname;
    if (req.method !== 'GET') writes.push(`${req.method} ${path}`);
    if (mode === 'list-failure' && req.method === 'GET' && path === '/api/tasks') {
      mode = ''; return Response.json({detail:'Synthetic list failure'}, {status:503});
    }
    if (mode === 'status-refusal' && req.method === 'PUT' && path.startsWith('/api/tasks/')) {
      mode = ''; return Response.json({detail:'Synthetic status refusal'}, {status:400});
    }
    if (mode === 'plan-refusal' && req.method === 'POST' && path === '/scheduled-sessions') {
      mode = ''; return Response.json({detail:'Synthetic plan refusal'}, {status:400});
    }
    const res = await network(...args);
    if (mode === 'status-changed' && req.method === 'POST' && path === '/scheduled-sessions') {
      check(res.ok, 'The accepted plan must exist before a concurrent task change');
      mode = '';
      await request(taskApi(competingTask), 'PUT', {status:'Ongoing'});
    }
    if ((mode === 'plan-loss' && req.method === 'POST' && path === '/scheduled-sessions') ||
        (mode === 'task-loss' && req.method === 'POST' && path === '/api/tasks') ||
        (mode === 'status-loss' && req.method === 'PUT' && path.startsWith('/api/tasks/'))) {
      check(res.ok, 'Expected write success before dropping response'); mode = ''; throw Error('Lost response after real commit');
    }
    return res;
  };
  try {
    const ref = crypto.randomUUID().slice(0,8);
    const title = `Calendar parity ${ref}`;
    const ongoing = await request('/api/tasks', 'POST', {title:`Ongoing ${ref}`,status:'Ongoing'});
    const todo = await request('/api/tasks','POST',{title:`Pending ${ref}`,status:'To Do',tags:'#long',estimated_minutes:150});
    await click('Ongoing');
    document.querySelector('.calendar-planning-options').open = true;
    await click('Refresh tasks');
    await wait(() => panel.parentElement.textContent.includes(ongoing.title), 'Ongoing status not discovered');
    check(!panel.parentElement.textContent.includes(todo.title), 'Planning filter included another status');
    set('Find a planning task', ref);
    mode = 'list-failure'; await click('Refresh tasks'); await status('Previous results are shown without slot actions.');
    check([...panel.parentElement.querySelectorAll('button')].some(b => buttonLabel(b) === `Schedule ${ongoing.title}` && b.disabled), 'Stale task was actionable');
    await click('Retry planning tasks'); await button(`Schedule ${ongoing.title}`);
    await click('+ Task');
    set('Task title', `${title} [25m] #calendarplanning`);
    await click('Cancel'); await click('Discard changes');
    check(!writes.length, 'Cancel wrote');
    await click('+ Task');
    set('Task title', `${title} [25m] #calendarplanning`);
    await click('Save task'); await status('Task saved.');
    check(!panel.parentElement.textContent.includes(title), 'Create reset selected status filter');
    await click('To Do');
    await wait(() => panel.parentElement.textContent.includes(title), 'Created task missing after chosen filter');
    const parse = (await request('/api/tasks?status=To%20Do')).find(row => row.title === title);
    check(parse?.estimated_minutes === 25 && parse.tags.includes('#calendarplanning'), 'Server quick-add parser not preserved');
    const planFor = async (t, at) => {
      await click(`Schedule ${t.title}`);
      const [day, clock] = at.split('T');
      set('Slot start date', day);
      await new Promise(resolve => setTimeout(resolve, 0));
      set('Slot start time', clock);
      await click(/^(Schedule task in this slot|Open recording draft)$/);
    };
    if (mobile) {
      const modal = () => document.querySelector('dialog[open]');
      await planFor(todo, '2000-04-05T13:25');
      await status('Save time you already worked.');
      check(modal().querySelector('[aria-label="Recorded start date"]').value === '2000-04-05' &&
        modal().querySelector('[aria-label="Recorded start time"]').value === '13:25', 'Missing elapsed slot defaults');
      check(innerWidth === document.documentElement.scrollWidth && modal().getBoundingClientRect().right <= innerWidth, 'Mobile overflow');
      await click('Discard draft');
      check(writes.length === 1 && !(await getRows('2000-04-05')).some(x => x.task_id === todo.id), 'Elapsed draft or cancel wrote');
      await planFor(todo, '2000-04-05T13:25');
      await click('Save work'); await status('Recorded work saved.');
      const [row] = (await getRows('2000-04-05')).filter(x => x.task_id === todo.id);
      check(row.kind === 'recorded_work' && row.duration_seconds === 1800 && row.tags === '#long' && !row.scheduled_session_id,
        'Elapsed outcome did not preserve capped duration, tags and no plan link');
      check((await request(taskApi(todo.id))).status === 'To Do', 'Recorded work changed status');
      return {width:innerWidth,writes};
    }
    mode = 'plan-refusal';
    await planFor(parse, future); await status('Synthetic plan refusal'); await click('Cancel'); await click('Discard changes');
    check((await request(taskApi(parse.id))).status === 'To Do', 'Refused plan changed status');
    await planFor(parse, future); await savedStatus('Task status updated to Scheduled.');
    const [saved] = (await getRows()).filter(x => x.task_id === parse.id);
    check(saved.duration_seconds === 1500 && saved.tags === '#calendarplanning' && Date.parse(saved.start_time) === +new Date(future), 'Slot defaults or exact start not saved');
    check((await request(taskApi(parse.id))).status === 'Scheduled', 'Missing status write');
    await click('Ongoing');
    await planFor(ongoing, future); await savedStatus('Ongoing status was kept.');
    check((await request(taskApi(ongoing.id))).status === 'Ongoing', 'Ongoing was overwritten');
    await click('To Do');
    mode = 'status-refusal';
    await planFor(todo, future); await savedStatus('Task status was not updated.');
    check((await getRows()).filter(x => x.task_id === todo.id).length === 1, 'Failed status lost or repeated plan');
    check((await request(taskApi(todo.id))).status === 'To Do', 'Refused status was applied');
    mode = 'status-loss';
    await planFor(todo, '2092-05-23T10:00'); await savedStatus('Task status update was not confirmed.');
    check((await request(taskApi(todo.id))).status === 'Scheduled', 'Status loss fixture not committed');
    const racing = await request('/api/tasks','POST',{title:`Competing ${ref}`,status:'To Do'});
    const unconfirmed = await request('/api/tasks','POST',{title:`Unconfirmed plan ${ref}`,status:'To Do'});
    await click('Refresh tasks');
    mode = 'status-changed'; competingTask = racing.id;
    await planFor(racing, '2092-05-23T11:00'); await savedStatus('Ongoing status was kept.');
    check((await request(taskApi(racing.id))).status === 'Ongoing', 'Competing Ongoing status was overwritten');
    mode = 'plan-loss';
    await planFor(unconfirmed, '2092-05-23T11:00'); await status('Plan save not confirmed.'); await click('Close');
    await click('Plan session'); await click('Check scheduled day (read only)'); await click('Close and allow a new plan, not a retry');
    check((await getRows()).filter(x => x.task_id === unconfirmed.id).length === 1, 'Plan recovery repeated or lost save');
    check((await request(taskApi(unconfirmed.id))).status === 'To Do', 'Unconfirmed plan changed task status');
    check([ongoing, racing, unconfirmed].every(task => !writes.includes(`PUT ${taskApi(task.id)}`)), 'Ongoing or unconfirmed plan attempted status');
    mode = 'task-loss';
    await click('+ Task'); set('Task title', `Unconfirmed ${ref}`); await click('Save task'); await status('The write was not confirmed.');
    await click('Close'); await click('+ Task'); await click('Check task list (read only)');
    await status(`Unconfirmed ${ref}`); await click('Reviewed — allow a new task');
    const tasks = await request('/api/tasks?status=all');
    check(tasks.filter(t => t.title === `Unconfirmed ${ref}`).length === 1, 'Task recovery repeated creation');
    const timed = `Timed ${ref}`, start = new Date().toISOString(), end = new Date(Date.now()+86400000).toISOString();
    const beforeQuickAdd = writes.length;
    await click('+ Task'); set('Task title', `${timed} t:2h [35m] #calendarplanning`); await click('Save task');
    await status('Task saved.');
    const timedTask = (await request('/api/tasks?status=all')).find(t => t.title === timed);
    const timedRows = (await request(`/agenda?${new URLSearchParams({start,end})}`)).items.filter(x => x.task_id === timedTask?.id);
    check(timedRows.length === 1 && timedRows[0].kind === 'scheduled_session' && timedRows[0].duration_seconds === 2100,
      'Inline hourly quick-add did not create its ordinary typed plan');
    check(writes.slice(beforeQuickAdd).join() === 'POST /api/tasks', 'Quick-add wrote a second plan or status');
    return {width:innerWidth, writes, plan:saved.id};
  } finally { window.fetch = network; }
}
