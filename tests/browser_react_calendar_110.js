// Manual Orca probe on isolated FastAPI at /calendar-preview?date=<fixture.day>&view=timeGridDay.
// Fixtures and the expected Europe/Warsaw browser zone are described in docs/react-web-preview.md.
async function probeReactCalendar(fixture, narrow) {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  check(location.origin === 'http://127.0.0.1:18221' && location.pathname === '/calendar-preview', 'Use isolated Calendar');
  check(Intl.DateTimeFormat().resolvedOptions().timeZone === 'Europe/Warsaw', 'Fixture requires Europe/Warsaw');
  check(narrow ? innerWidth === 390 : innerWidth > 704, 'Incorrect viewport');
  const wait = async (predicate, message) => {
    const end = performance.now() + 10000;
    while (!predicate()) {
      check(performance.now() < end, message);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const text = (selector) => document.querySelector(selector)?.textContent;
  const status = (value) => [...document.querySelectorAll('[role=status]')].some(el => el.textContent === value);
  const button = label => [...document.querySelectorAll('button')].find(node => node.textContent === label);
  const click = label => { const node = button(label); check(node, `Missing ${label}`); node.click(); };
  const at = () => new URLSearchParams(location.search);
  const entry = id => [...document.querySelectorAll('[href^="/calendar-preview?"]')].find(a => new URL(a.href).searchParams.get('entry') === id);
  const nextDate = (day, view = at().get('view'), extra = {}) => {
    history.pushState(null, '', `?${new URLSearchParams({date: day, view, ...extra})}`);
    dispatchEvent(new PopStateEvent('popstate'));
  };
  const choose = (name, value) => {
    const control = [...document.querySelectorAll('.calendar-filters select')].find(el => el.labels[0].firstChild.textContent === name);
    check(control, `Missing ${name} filter`);
    control.value = value;
    control.dispatchEvent(new Event('change', {bubbles: true}));
  };
  const writes = [], queries = [];
  const realFetch = window.fetch;
  let holdDay, release, held, failDay;
  const read = async (path) => (await realFetch(path, {cache: 'no-store'})).json();
  const settingsKey = 'timetrace_user_settings';
  const originalSettings = localStorage.getItem(settingsKey);
  const utcMidnight = day => new Date(`${day}T00:00:00`).toISOString();
  const snapshot = () => Promise.all([
    read('/scheduled-sessions/' + fixture.plan), read('/recorded-work/' + fixture.work), read('/timers/' + fixture.timer),
    read('/recorded-work/' + fixture.previousOnly),
    read(`/agenda?${new URLSearchParams({start: utcMidnight(fixture.day), end: utcMidnight(fixture.adjacent), legacy_cohort: 'start'})}`)
      .then(range => range.items),
  ]);
  const before = await snapshot();
  check(before[3].scheduled_session_id === fixture.plan, 'Fixture lost its explicit saved-work association');
  window.fetch = async (input, options) => {
    const request = new Request(input, options);
    const url = new URL(request.url);
    if (url.origin === location.origin && request.method !== 'GET') writes.push(`${request.method} ${url.pathname}`);
    if (url.pathname !== '/agenda' || url.origin !== location.origin) return realFetch(input, options);
    const query = Object.fromEntries(url.searchParams);
    queries.push(query);
    if (failDay && query.start === utcMidnight(failDay)) {
      failDay = undefined;
      return new Response('{}', {status: 503, headers: {'Content-Type': 'application/json'}});
    }
    if (holdDay && query.start === utcMidnight(holdDay)) {
      holdDay = undefined;
      // Fetch real data independently of the owning abort signal, then hold the result until instructed.
      const paused = new Promise(resolve => { release = resolve; });
      const response = await realFetch(request.url);
      await paused;
      held = true;
      return response;
    }
    return realFetch(input, options);
  };
  try {
    await wait(() => status('4 entries'), 'Normal fixture did not render');
    check(entry(fixture.plan) && entry(fixture.work) && entry(fixture.legacy) && entry(fixture.carryPlan), 'Missing Calendar overlap or start cohort');
    check(!entry(fixture.carryWork) && !entry(fixture.following), 'Included excluded work or exclusive end');
    check(narrow === Boolean(document.querySelector('.calendar-list')), 'Incorrect responsive layout');
    check(document.documentElement.scrollWidth === document.documentElement.clientWidth, 'Page overflowed horizontally');
    entry(fixture.plan).click();
    await wait(() => document.activeElement?.id === 'calendar-entry-title', 'Inspector did not receive focus');
    const details = text('#calendar-entry');
    check(details.includes('Current schedule') && details.includes('Original plan') && details.includes('Bring <night> notes.'), 'Plan detail lost original/current or literal notes');
    check(!document.querySelector('#calendar-entry night'), 'Entry notes rendered as markup');
    check(at().get('entry') === fixture.plan, 'Selection was not written to link');
    const exactAgenda = new URL(document.querySelector('#calendar-entry a').href);
    check(exactAgenda.pathname === '/agenda-preview' && exactAgenda.searchParams.get('date') === fixture.day &&
      exactAgenda.searchParams.get('entry') === fixture.plan, 'Agenda handoff lost exact entry');
    click('Close details');
    await wait(() => document.activeElement === entry(fixture.plan), 'Close did not restore focus');
    entry(fixture.work).click();
    await wait(() => text('#calendar-entry')?.includes('Manual recording'), 'Recorded inspector lacked provenance');
    entry(fixture.legacy).click();
    await wait(() => text('#calendar-entry')?.includes('not confirmed recorded work'), 'Uncertain history shown as work');
    choose('Tag', '#field');
    await wait(() => status('2 entries'), 'Tag filter did not narrow the cohort');
    const fallback = new URL(document.querySelector('header .masthead a').href);
    check(fallback.pathname === '/dashboard' && fallback.searchParams.get('date') === fixture.day &&
      fallback.searchParams.get('view') === 'timeGridDay' && fallback.searchParams.get('tag') === '#field', 'Fallback lost date/view/filter');
    choose('Task', '__none__');
    await wait(() => status('1 entry'), 'Untasked filter did not narrow the cohort');
    check(at().get('task') === '__none__' && !at().has('tag') && entry(fixture.legacy), 'Task filter lost exclusive or exact semantics');
    history.back();
    await wait(() => at().get('tag') === '#field' && status('2 entries'), 'Back did not restore URL filter');
    history.forward();
    await wait(() => at().get('task') === '__none__' && status('1 entry'), 'Forward did not restore exact task filter');
    click('Clear filter');

    const settings = {...JSON.parse(originalSettings || '{}'), firstDayOfWeek: 0};
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    dispatchEvent(new StorageEvent('storage', {key: settingsKey}));
    click('Week');
    await wait(() => queries.some(q => q.start === '2026-10-24T22:00:00.000Z' && q.end === '2026-10-31T23:00:00.000Z'), 'Sunday week/DST bounds changed');
    localStorage.setItem(settingsKey, JSON.stringify({...settings, firstDayOfWeek: 1}));
    dispatchEvent(new StorageEvent('storage', {key: settingsKey}));
    await wait(() => queries.some(q => q.start === '2026-10-18T22:00:00.000Z' && q.end === '2026-10-25T23:00:00.000Z'), 'Monday week/DST bounds changed');
    click('Next');
    await wait(() => at().get('date') === fixture.adjacent, 'Week did not navigate to the configured week start');
    nextDate(fixture.day);
    await wait(() => at().get('date') === fixture.day && button('Week').getAttribute('aria-pressed') === 'true', 'Week context did not restore');
    click('3 Day');
    await wait(() => queries.some(q => q.start === '2026-10-24T22:00:00.000Z' && q.end === '2026-10-27T23:00:00.000Z'), 'Anchor-first 3-day range changed');
    await wait(() => status('7 entries') && entry(fixture.last) && entry(fixture.plan), 'First/last date entries were not both reachable');
    const dateMarkers = narrow ? '.calendar-list section[data-date]' : '.calendar-grid .fc-col-header-cell[data-date]';
    check([...document.querySelectorAll(dateMarkers)].map(el => el.dataset.date).join(',') === '2026-10-25,2026-10-26,2026-10-27', 'Three-day rendered dates differ from the read');
    check(entry(fixture.plan).closest('[data-date]')?.dataset.date === fixture.day &&
      entry(fixture.last).closest('[data-date]')?.dataset.date === fixture.lastDay, 'Entries were placed on the wrong date');
    check(text('#calendar-range') === new Intl.DateTimeFormat(undefined, {dateStyle: 'medium'}).formatRange(
      new Date('2026-10-25T12:00:00'), new Date('2026-10-27T12:00:00')), 'Three-day title describes a different range');
    check(!entry(fixture.previousOnly), 'Three-day included the date before the anchor');
    click('Next');
    await wait(() => at().get('date') === fixture.adjacent, 'Three-day step did not advance one day');
    click('Month');
    await wait(() => queries.some(q => q.start === '2026-09-27T22:00:00.000Z' && q.end === '2026-11-08T23:00:00.000Z'), 'Six-week month range changed');
    await wait(() => status('229 entries'), 'Month did not render its full fixture');
    if (!narrow) {
      check(document.querySelectorAll('.fc-daygrid-day').length === 42, 'Month grid did not show six weeks');
      check(document.querySelector('.fc-daygrid-day').dataset.date === '2026-09-28', 'Month grid did not honor week start');
    }

    holdDay = fixture.day;
    nextDate(fixture.day, 'timeGridDay');
    await wait(() => typeof release === 'function' && status('Loading schedule…'), 'Delayed day did not announce loading');
    failDay = fixture.adjacent;
    nextDate(fixture.adjacent, 'timeGridDay');
    await wait(() => text('[role=alert]') === 'Could not load the Calendar range.', 'Failed read did not announce error');
    click('Retry');
    await wait(() => status('1 entry') && entry(fixture.following), 'Retry did not recover the current day');
    release();
    await wait(() => held, 'Previous read was not released');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    check(status('1 entry') && !entry(fixture.plan), 'Late result overwrote current successful read');
    nextDate(fixture.empty, 'timeGridDay');
    await wait(() => status('No entries in this Calendar range.'), 'Empty range state missing');
    check(!document.querySelector('#calendar-entry'), 'Empty day retained an old inspector');
    nextDate(fixture.day, 'timeGridDay', {entry: fixture.last});
    await wait(() => text('#calendar-entry')?.includes('not visible in the current range and filter'), 'Wrong-day selection did not give an honest notice');
    check(!document.querySelector('#calendar-entry a'), 'Wrong-day selection exposed a link for a different row');
    nextDate(fixture.lastDay, 'timeGridDay', {entry: fixture.zero});
    await wait(() => text('#calendar-entry')?.includes('not confirmed recorded work'), 'Calendar lost the midnight legacy row');
    const legacyHandoff = document.querySelector('#calendar-entry a');
    check(legacyHandoff.textContent === 'Open this day in Agenda (new tab)' &&
      new URL(legacyHandoff.href).searchParams.get('date') === fixture.lastDay &&
      !new URL(legacyHandoff.href).searchParams.has('entry'), 'Calendar offered a broken exact Agenda link for midnight legacy');
    nextDate(fixture.future, 'timeGridDay', {entry: fixture.projected});
    await wait(() => text('#calendar-entry')?.includes('Original plan (provisional)'), 'Projected occurrence deep link failed');
    check(text('#calendar-entry').includes('Projected occurrence'), 'Projection was presented as a persisted plan');
    nextDate(fixture.dense, 'timeGridDay');
    await wait(() => status('220 entries'), 'Dense range dropped entries');
    check(document.documentElement.scrollWidth === document.documentElement.clientWidth, 'Dense range overflowed horizontally');
    if (!narrow) {
      const more = document.querySelector('.fc-timegrid-more-link');
      check(more, 'Overlapping dense entries are not discoverable');
      more.click();
      await wait(() => document.querySelector('.fc-popover .fc-event'), 'Dense overlap popover did not render entries');
      click('Show as list');
      await wait(() => document.querySelector('.calendar-list'), 'Desktop list alternative did not render');
    }
    const hidden = document.querySelector('.calendar-list details');
    check(hidden, 'Dense list did not have disclosure');
    hidden.querySelector('summary').click();
    await wait(() => hidden.open && hidden.querySelectorAll('a').length === 216, 'Dense disclosure dropped rows');
    check(document.querySelector('.calendar-list a').getBoundingClientRect().height >= 44, 'List hit target too small');
    check(JSON.stringify(await snapshot()) === JSON.stringify(before), 'Calendar mutated saved fixture or timer state');
    check(writes.length === 0, `Unexpected write traffic: ${writes.join(', ')}`);
    check(queries.every(q => q.legacy_cohort === 'start' && q.include_task_titles === 'true' &&
      Date.parse(q.end) - Date.parse(q.start) > 0 && Date.parse(q.end) - Date.parse(q.start) <= 43 * 864e5), 'Calendar read outside bounded contract');
    return {width: innerWidth, height: innerHeight, narrow, checks: 'passed', writes, queries};
  } finally {
    release?.();
    window.fetch = realFetch;
    if (originalSettings == null) localStorage.removeItem(settingsKey);
    else localStorage.setItem(settingsKey, originalSettings);
  }
}
