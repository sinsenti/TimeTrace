// Manual Orca probe; run only on the ticket's disposable daemon. See docs/react-calendar-writes.md.
async function probeCalendarWrites(phase) {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  check(location.origin === 'http://127.0.0.1:18231' && location.pathname === '/calendar-preview', 'Wrong origin');
  const activeDialog = () => [...document.querySelectorAll('dialog[open]')].at(-1);
  const wait = async (predicate, message) => {
    const deadline = performance.now() + 10000;
    while (!predicate()) {
      check(performance.now() < deadline, `${message}: ${activeDialog()?.innerText ?? document.querySelector('.calendar-page')?.innerText.slice(0, 700)}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return predicate();
  };
  const button = (label, root = activeDialog() ?? document) =>
    [...root.querySelectorAll('button')].find(el => !el.matches(':disabled') && (typeof label === 'string' ? el.textContent === label : label.test(el.textContent)));
  const click = async label => {
    const target = await wait(() => button(label), `Missing ${label}`);
    const more = target.closest('details.calendar-entry-info');
    if (more && !more.open) more.querySelector('summary').click();
    target.click();
  };
  const text = (label, root = document.body) => Boolean(root?.textContent.includes(label));
  const entry = () => new URLSearchParams(location.search).get('entry');
  const set = (label, value) => {
    const field = [...activeDialog().querySelectorAll('input, textarea, select')]
      .find(el => el.getAttribute('aria-label') === label ||
        [...el.labels].some(node => [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim() === label)));
    check(field, `Missing field ${label}`);
    const prototype = Object.getPrototypeOf(field);
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const setTime = async (label, value) => {
    const [day, clock] = value.split('T');
    set(`${label} date`, day);
    await new Promise(resolve => setTimeout(resolve, 0));
    set(`${label} time`, clock);
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  const choose = label => {
    const field = [...activeDialog().querySelectorAll('input')]
      .find(el => [...el.labels].some(node => node.textContent.trim() === label));
    check(field, `Missing choice ${label}`);
    field.click();
  };
  const realFetch = window.fetch;
  const writes = [];
  let loseExtension = false;
  window.fetch = async (...args) => {
    const request = args[0] instanceof Request ? args[0] : new Request(...args);
    const url = new URL(request.url);
    if (request.method !== 'GET') writes.push(`${request.method} ${url.pathname}${url.search}`);
    const response = await realFetch(...args);
    if (loseExtension && request.method === 'POST' && url.pathname.endsWith('/extend')) {
      loseExtension = false;
      check(response.ok, 'Server must succeed before dropping extension ACK');
      throw Error('Synthetic loss after real FastAPI commit');
    }
    return response;
  };
  async function api(path, method = 'GET', body) {
    const response = await realFetch(path, {method, cache: 'no-store',
      ...(body ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {})});
    check(response.ok, `${method} ${path} got ${response.status}: ${await response.clone().text()}`);
    return response.json();
  }
  const point = id => api(`/scheduled-sessions/${encodeURIComponent(id)}`);
  const go = async (date, id) => {
    history.pushState(null, '', `?${new URLSearchParams({date, view: 'timeGridDay', ...(id ? {entry: id} : {})})}`);
    dispatchEvent(new PopStateEvent('popstate'));
    await wait(() => document.querySelector('.calendar-filters'), 'Calendar range unavailable');
  };
  const utc = value => new Date(value).toISOString();
  const scheduledCard = id => [...document.querySelectorAll('a.calendar-event-scheduled_session:not(.fc-event-mirror)')]
    .find(link => new URL(link.href).searchParams.get('entry') === id);
  async function dragScheduleToRail(id, confirmLabel = 'Remove schedule only — keep recorded work') {
    const rail = document.getElementById('calendar-planning');
    if (!rail.open) rail.querySelector('summary').click();
    const card = await wait(() => scheduledCard(id), 'Missing scheduled grid card');
    const scroller = card.closest('.fc-scroller');
    scroller.scrollTop += card.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 100;
    await new Promise(resolve => setTimeout(resolve, 50));
    const from = card.getBoundingClientRect();
    const [targetX, targetY] = await wait(() => [...rail.querySelectorAll('.calendar-task-cards li[data-task-id]')]
      .map(tile => {
        const box = tile.getBoundingClientRect();
        return [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2), tile];
      }).find(([x, y, tile]) => tile.contains(document.elementFromPoint(x, y))), 'No visible task card for drop');
    // Linked recorded work may cover part of the schedule card.
    const y = Math.round(from.top + from.height / 2);
    const x = [0.2, 0.5, 0.8].map(fraction => Math.round(from.left + from.width * fraction))
      .find(candidate => card.contains(document.elementFromPoint(candidate, y)));
    const source = document.elementFromPoint(x, y), destination = document.elementFromPoint(targetX, targetY);
    check(card.contains(source) && rail.contains(destination), 'Both drag endpoints must be visible');
    const send = (target, type, clientX, clientY) => target.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX, clientY, buttons: type === 'mouseup' ? 0 : 1,
    }));
    send(source, 'mousedown', x, y);
    send(source, 'mousemove', x - 12, y);
    send(destination, 'mousemove', targetX, targetY);
    send(destination, 'mouseup', targetX, targetY);
    if (!confirmLabel) return;
    await wait(() => button(confirmLabel), 'Rail drop did not open removal review');
    await wait(() => scheduledCard(id) && getComputedStyle(scheduledCard(id)).visibility === 'hidden',
      'Dropped schedule still visible behind the confirmation');
  }
  const meta = 'tt-calendar-111-browser';
  try {
    if (phase === 'entry-details-edit') {
      const task = await api('/api/tasks', 'POST', {title: `Inspector task ${crypto.randomUUID().slice(0, 8)}`,
        estimated_minutes: 45, tags: '#writing', priority: 'high'});
      const next = await api('/api/tasks', 'POST', {title: `Replacement task ${crypto.randomUUID().slice(0, 8)}`});
      const day = '2092-07-29';
      const plan = await api('/scheduled-sessions', 'POST', {task_id: task.id, tags: '#inspection',
        start_time: utc(`${day}T08:30`), end_time: utc(`${day}T09:00`)});
      await go(day, plan.id);
      const taskInput = () => document.querySelector('#calendar-entry[open] .calendar-task-picker input');
      const description = () => document.querySelector('#calendar-entry[open] textarea');
      await wait(() => taskInput()?.value === task.title && description(), 'Task and description should be editable on open');
      const openTask = () => document.querySelector('#calendar-entry[open] .calendar-task-field-heading .calendar-open-task');
      const linkedTask = () => openTask() && new URL(openTask().href).searchParams.get('task');
      check(linkedTask() === task.id && openTask().target === '_blank' &&
        document.querySelectorAll('#calendar-entry .calendar-open-task').length === 1, 'Expected one exact task link beside the field');
      await wait(() => text('45m · #writing · !high', document.querySelector('.calendar-task-hint')), 'Task details are missing');
      check(!taskInput().readOnly && document.querySelectorAll('#calendar-entry .calendar-plan-details-editor').length === 1,
        'Expected one editable detail form');
      check(!button('Change task') && !button('Add description') && !button('Cancel details edit'), 'Entry still requires separate edit modes');
      const taskStyle = getComputedStyle(taskInput()), notesStyle = getComputedStyle(description());
      check(taskStyle.fontFamily === notesStyle.fontFamily && taskStyle.borderRadius === notesStyle.borderRadius &&
        taskStyle.padding === notesStyle.padding, 'Description should match the task field');
      const singleLineHeight = description().offsetHeight;
      set('Session description', 'First line\nSecond line\nThird line\nFourth line');
      if (CSS.supports('field-sizing', 'content')) {
        await wait(() => description().offsetHeight > singleLineHeight, 'Description did not grow for multiline notes');
      }
      set('Session description', 'Precise session notes');
      set('Task', next.title);
      await wait(() => document.querySelector('#calendar-entry button[type=submit]')?.disabled, 'Unselected name can be submitted');
      await click(`${next.title} · ${next.id.slice(-8)}`);
      check(linkedTask() === task.id, 'Task link moved before assignment was saved');
      await click('Save details');
      await wait(() => text('Session details saved.', document.querySelector('.calendar-range')) &&
        taskInput()?.value === next.title && description()?.value === 'Precise session notes' && !button('Save details'),
        'Saved details did not refresh');
      check(linkedTask() === next.id, 'Task link did not follow the saved assignment');
      check(!document.querySelector('dialog.plan-dialog[open]'), 'Session details opened a nested dialog');
      const edited = await point(plan.id);
      check(edited.task_id === next.id && edited.notes === 'Precise session notes' && edited.tags === plan.tags &&
        edited.start_time === plan.start_time && edited.end_time === plan.end_time && edited.original_end === plan.original_end,
        'Metadata save changed something other than the session notes or task');
      check(!(await api(`/api/tasks/${task.id}`)).description, 'Session description changed the task description');
      await click('Edit time');
      const time = await wait(() => activeDialog()?.querySelector('.calendar-edit-time-grid'), 'No compact time editor');
      const rows = time.querySelectorAll('.calendar-endpoint-compact');
      check(rows.length === 2 && activeDialog().scrollWidth <= activeDialog().clientWidth, 'Compact Start/End rows are missing or overflow');
      rows[0].querySelector('button').click();
      await click(':45');
      check(rows[0].querySelector('[aria-label="Start time"]').value === '08:45', 'Compact picker lost the draft hour');
      await click('Cancel');
      await click('Discard changes');
      check(writes.length === 1 && writes[0].startsWith(`PUT /scheduled-sessions/${plan.id}`), 'Expected one metadata write');
      return {writes, width: innerWidth};
    }
    if (phase === 'duration-edit') {
      const task = await api('/api/tasks', 'POST', {title: `Direct duration ${crypto.randomUUID().slice(0, 8)}`});
      const day = '2092-07-24';
      const plan = await api('/scheduled-sessions', 'POST', {
        task_id: task.id, start_time: utc(`${day}T09:00`), end_time: utc(`${day}T10:00`),
      });
      await go(day);
      const card = await wait(() => scheduledCard(plan.id), 'Missing scheduled card');
      const scroller = card.closest('.fc-scroller');
      scroller.scrollTop += card.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 100;
      await new Promise(resolve => setTimeout(resolve, 50));
      const handle = card.querySelector('.fc-event-resizer-end');
      // Synthetic pointer events don't establish :hover, which normally shows the handle.
      handle.style.display = 'block';
      const box = handle.getBoundingClientRect();
      const [first, second] = [...document.querySelectorAll('.fc-timegrid-slot-lane[data-time]')];
      const slotHeight = second.getBoundingClientRect().top - first.getBoundingClientRect().top;
      const slotMs = Date.parse(`2000-01-01T${second.dataset.time}Z`) - Date.parse(`2000-01-01T${first.dataset.time}Z`);
      const x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2);
      const target = Math.round(y + slotHeight * 2);
      const send = (target, type, clientY) => target.dispatchEvent(new MouseEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY, buttons: type === 'mouseup' ? 0 : 1,
      }));
      let opened = false;
      const dialogs = new MutationObserver(() => { opened ||= Boolean(activeDialog()); });
      dialogs.observe(document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['open']});
      try {
        send(handle, 'mousedown', y);
        send(document, 'mousemove', y + Math.round(slotHeight));
        send(document, 'mousemove', target);
        send(document, 'mouseup', target);
        await wait(() => text('Current schedule saved.'), 'Resizing did not save automatically');
        check(!opened && !activeDialog() && writes.length === 1, 'Plain resize opened a dialog or wrote twice');
      } finally { dialogs.disconnect(); }
      const resized = await point(plan.id);
      check(+new Date(resized.end_time) === +new Date(plan.end_time) + slotMs * 2 &&
        resized.start_time === plan.start_time && resized.original_end === plan.original_end, 'Resize changed the wrong endpoints');
      await go(day, plan.id);
      const timeRow = await wait(() => document.querySelector('#calendar-entry[open] .calendar-entry-time'), 'No compact time row');
      const info = document.querySelector('#calendar-entry .calendar-entry-info');
      check(button('Edit time', timeRow) && !info.open && !timeRow.textContent.includes('Original plan') &&
        button('Extend current schedule')?.closest('details') === info, 'Time editor or secondary information is in the wrong place');
      info.querySelector('summary').click();
      check(info.open && text('Original plan', info), 'Original range is missing from the disclosure');
      info.querySelector('summary').click();
      await click('Extend current schedule');
      const later = `${day}T13:00`;
      await setTime('Proposed current scheduled end', later);
      await click('Save extension');
      await wait(() => !document.querySelector('dialog.plan-dialog[open]') && text('Extension saved.'), 'Extension did not close on save');
      check(writes.length === 2 && writes[1] === `POST /scheduled-sessions/${plan.id}/extend`, 'Extension did not send exactly one write');
      const extended = await point(plan.id);
      check(+new Date(extended.end_time) === +new Date(later) && extended.original_end === plan.original_end, 'Extension changed original plan');
      return {writes};
    }
    if (phase === 'time-picker') {
      await go('2093-04-04');
      await click('Plan session');
      await wait(() => activeDialog()?.querySelector('[aria-label="Start date"]'), 'Missing split date/time controls');
      const form = activeDialog();
      const input = label => form.querySelector(`[aria-label="${label}"]`);
      check(input('Start date').value === '2093-04-04' && input('Start time').value === '09:00', 'Picker default changed');
      input('Pick start time').click();
      await wait(() => input('Start hour').value === '09', 'Picker did not start at the draft hour');
      await new Promise(resolve => setTimeout(resolve, 50));
      set('Start hour', '14');
      await click(':15');
      await wait(() => input('Start time').value === '14:15', 'Quarter-hour choice did not update draft');
      check(input('Start date').value === '2093-04-04' && !input('Pick start time').parentElement.open, 'Picker changed the date or stayed open');
      await setTime('End', '2093-04-05T00:15:27');
      check(input('End date').value === '2093-04-05' && input('End time').value === '00:15:27' && input('End time').checkValidity(),
        'Overnight edit or exact seconds were lost');
      set('End time', '25:05');
      await wait(() => !input('End time').checkValidity(), 'Invalid hour passed browser validation');
      check(form.scrollWidth <= form.clientWidth, 'Time fields overflow the dialog');
      await click('Cancel');
      await click('Discard changes');
      check(!writes.length, 'Adjusting local fields wrote a plan');
      return {width: innerWidth, picker: 'passed'};
    }
    if (phase === 'schedule-only') {
      const task = await api('/api/tasks', 'POST', {title: `Schedule only ${crypto.randomUUID().slice(0, 8)}`});
      const day = '2092-07-14';
      if (new URLSearchParams(location.search).get('date') === day) await go('2092-07-13');
      const plan = await api('/scheduled-sessions', 'POST', {
        task_id: task.id, start_time: utc(`${day}T08:30`), end_time: utc(`${day}T09:00`),
      });
      await go(day);
      let showedDialog = false;
      const dialogs = new MutationObserver(() => { showedDialog ||= Boolean(activeDialog()); });
      dialogs.observe(document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['open']});
      try {
        await dragScheduleToRail(plan.id, null);
        await wait(() => text('Schedule removed.', document.querySelector('.calendar-range')), 'Drop did not remove the plain schedule');
        check(!showedDialog && !activeDialog(), 'Unlinked drop should not open a dialog');
        check(writes.length === 1 && writes[0] === `POST /scheduled-sessions/${plan.id}/removal`, 'Drop must remove only the exact plan once');
        check(!text('Recorded work was kept.'), 'Unlinked removal receipt mentions nonexistent work');
      } finally { dialogs.disconnect(); }
      await wait(() => !scheduledCard(plan.id), 'Removed plan still rendered');
      check((await realFetch(`/scheduled-sessions/${plan.id}`)).status === 404 && (await api(`/api/tasks/${task.id}`)).id === task.id,
        'Schedule removal did not preserve the exact task');
      return {writes};
    }
    if (phase === 'desktop') {
      check(innerWidth > 704, 'Use the desktop viewport');
      const task = await api('/api/tasks', 'POST', {title: `Calendar synthetic 111 ${crypto.randomUUID().slice(0, 8)}`});
      const taskButton = `${task.title} · ${task.id.slice(-8)}`;
      await go('2000-01-04');
      await click('Plan session');
      await click('Cancel');
      check(writes.length === 0, 'Cancel created a plan');
      await click('Plan session');
      await wait(() => document.activeElement?.matches('dialog[open] [data-draft-task-search]'), 'New plan did not focus task search');
      await wait(() => document.querySelector('dialog[open] [aria-label="Suggested tasks"] button'), 'Missing initial task suggestions');
      check(!document.querySelector('dialog[open] .calendar-time-shortcuts')?.open, 'Time adjustments are not collapsed');
      set('Find a task', task.title);
      await click(taskButton);
      await wait(() => button('Add to schedule'), 'Task defaults did not finish loading');
      set('Tags', '#calendar111');
      set('Plan notes', 'Synthetic original plan');
      await click('Add to schedule');
      await wait(() => text('Schedule saved.', document.querySelector('dialog[open]')), 'No create ACK');
      await click('Done');
      const openSaved = () => [...document.links].find(link => link.textContent === 'Open saved entry on its start date');
      await wait(openSaved, 'Missing link to the saved schedule');
      check(!entry() && !document.querySelector('#calendar-entry[open]'), 'Creation unexpectedly opened Entry details');
      const saved = new URL(openSaved().href);
      const id = saved.searchParams.get('entry'), original = await point(id);
      await go(saved.searchParams.get('date'), id);
      await wait(() => text('Synthetic original plan', document.querySelector('.calendar-details') ?? document.createElement('div')), 'Missing fresh plan');
      check(!document.querySelector('.calendar-entry-info').open && text('Same as current', document.querySelector('.calendar-entry-metadata')),
        'Original range should be tucked away when unchanged');
      const heading = document.getElementById('calendar-entry-title');
      heading.focus();
      heading.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
      await wait(() => !entry() && !document.querySelector('#calendar-entry[open]'), 'Enter did not dismiss Entry details');
      await go(saved.searchParams.get('date'), id);
      await wait(() => document.querySelector('#calendar-entry[open]'), 'Entry details did not reopen');
      const taskLink = document.querySelector('#calendar-entry .calendar-open-task')?.href;
      const fallback = new URL(new URL(taskLink).searchParams.get('return'), location.origin).href;
      const timerLink = [...document.links].find(link => link.textContent.startsWith('Start working on this plan'))?.href;
      check(new URL(fallback).searchParams.get('date') === '2000-01-04', 'Lost task-detail return date');
      check(new URL(timerLink).searchParams.get('entry') === id, 'Lost exact timer handoff');
      check((await api('/timers')).timers.length === 0, 'Opening Calendar started a timer');

      await click('Edit time');
      await setTime('Start', '2000-01-04T11:00');
      await setTime('End', '2000-01-04T12:00');
      await click('Cancel');
      await click('Discard changes');
      check((await point(id)).revision === original.revision, 'Discard changed a plan');
      await click('Edit time');
      await setTime('Start', '2000-01-04T11:00');
      await setTime('End', '2000-01-04T12:00');
      await click('Save current schedule');
      await wait(() => text('Current schedule saved.'), 'Move not acknowledged');
      const moved = await point(id);
      check(moved.start_time === utc('2000-01-04T11:00').replace('.000Z', 'Z') && moved.original_end === original.original_end, 'Move lost original endpoints');

      await click('Edit time');
      await setTime('End', '2000-01-04T13:00');
      const newer = await api(`/scheduled-sessions/${id}`, 'PUT', {start_time: moved.start_time, end_time: utc('2000-01-04T12:15'), expected_revision: moved.revision});
      await click('Save current schedule');
      await click('Read latest entry (read only)');
      await click('Reviewed — discard attempt');
      check((await point(id)).end_time === newer.end_time, 'Stale edit overwrote competing schedule');

      await go('2000-01-04');
      await click('Record actual work');
      await wait(() => document.activeElement?.matches('dialog[open] [data-draft-task-search]'), 'Toolbar recording did not focus task search');
      await wait(() => document.querySelector('dialog[open] [aria-label="Suggested tasks"] button'), 'Toolbar recording missing suggestions');
      const workDialog = document.querySelector('dialog.work-editor[open]');
      const taskControl = workDialog.querySelector('.calendar-recording-task');
      const workTimes = workDialog.querySelector('.calendar-recording-times');
      check(taskControl.compareDocumentPosition(workTimes) & Node.DOCUMENT_POSITION_FOLLOWING, 'Task selector should precede times');
      const actions = workDialog.querySelector('.calendar-recording-actions');
      check(actions.querySelector('.calendar-recording-save')?.form === workDialog.querySelector('form')
        && [...actions.querySelectorAll('button')].some(b => b.textContent.trim() === 'Discard draft'), 'Save and Discard should share a footer');
      document.querySelectorAll('dialog[open] .work-editor details, dialog.work-editor[open] details')
        .forEach(section => { section.open = true; });
      set('Find a task for this entry', task.title);
      await click(taskButton);
      await wait(() => button('Save work'), 'Recording task defaults did not finish loading');
      await setTime('Recorded start', '2000-01-04T10:45');
      await setTime('Recorded end', '2000-01-04T12:30');
      set('Entry note', 'Overlapping unlinked work');
      await click('Save work');
      await wait(() => !document.querySelector('dialog.work-editor[open]') && text('Recorded work saved.'), 'Work save not acknowledged');
      const workId = entry();
      const unlinked = await api(`/recorded-work/${workId}`);
      check(unlinked.scheduled_session_id === null, 'Inferred an association');
      await go('2000-01-04', id);
      await click('Record time from this plan');
      await setTime('Recorded start', '2000-01-04T10:50');
      await setTime('Recorded end', '2000-01-04T12:35');
      choose('Attach the entire interval to this plan');
      await click('Save work');
      await wait(() => text('I reviewed the existing work'), 'Existing work consent missing');
      check(!button('Save linked recorded work'), 'Write allowed before overlap acknowledgement');
      choose('I reviewed the existing work and want to add this interval.');
      await click('Save linked recorded work');
      await wait(() => !document.querySelector('dialog.work-editor[open]') && text('Recorded work saved.'), 'No linked recording ACK');
      const manifest = await api(`/scheduled-sessions/${id}/removal-preview`);
      check(manifest.manifest.work.length === 1 && manifest.manifest.work[0].id !== unlinked.id, 'Manifest inferred ownership');
      const linked = manifest.manifest.work[0].id;
      await wait(() => document.querySelector('#calendar-entry .calendar-task-picker input'), 'Missing task field');
      set('Task', '');
      await click('Save details');
      await wait(() => text('Resolve associated work/timers before task assignment.'), 'Reassignment bypassed linked-work protection');
      check((await point(id)).task_id === task.id && (await api(`/recorded-work/${linked}`)).scheduled_session_id === id,
        'Rejected task change detached linked work');
      set('Task', task.title);
      await click('Remove, delete or fit schedule');
      await wait(() => text('Whole explicitly linked recorded entries (1)'), 'Missing exact removal preview');
      await click('Cancel');
      check((await point(id)).id === id, 'Cancel removed the plan');

      await click('Extend current schedule');
      await setTime('Proposed current scheduled end', '2000-01-04T13:00');
      loseExtension = true;
      await click('Save extension');
      await wait(() => text('Action not confirmed:'), 'Lost ACK did not trigger hold');
      await click('Close');
      const stored = {id, linked, unlinked: unlinked.id, fallback, utcEnd: utc('2000-01-04T13:00'), originalEnd: original.original_end};
      sessionStorage.setItem(meta, JSON.stringify(stored));
      return {writes, fixture: stored};
    }
    if (phase === 'recover') {
      const fixture = JSON.parse(sessionStorage.getItem(meta));
      const {id, linked, unlinked} = fixture;
      check(entry() === id, 'Reload lost exact identity');
      await click('Close details');
      await click('Check plan action (read only)');
      await wait(() => text('Extension saved.'), 'Finalized receipt not recovered');
      const extended = await point(id);
      check(Date.parse(extended.end_time) === Date.parse(fixture.utcEnd) && extended.original_end === fixture.originalEnd, 'Recovery misreported persisted endpoints');
      check(writes.length === 0, 'Recovery repeated the extension');
      await go('2000-01-04', id);
      await click('Remove, delete or fit schedule');
      await click('Fit schedule to recorded work');
      await wait(() => text('Schedule fitted.'), 'Fit not acknowledged');
      await click('Done');
      const work = await api(`/recorded-work/${linked}`);
      const fitted = await point(id);
      check(fitted.start_time === work.start_time && fitted.end_time === work.end_time && fitted.original_end === fixture.originalEnd,
        'Fit used an unlinked interval or rewrote original plan');
      await go('2000-01-04');
      const writesBeforeDrop = writes.length;
      await dragScheduleToRail(id);
      check(writes.length === writesBeforeDrop && (await point(id)).revision === fitted.revision, 'Rail drop wrote before confirmation');
      check(!button('Fit schedule to recorded work'), 'Rail offered actions other than removing the schedule');
      await click('Cancel');
      check(writes.length === writesBeforeDrop && (await point(id)).revision === fitted.revision, 'Cancel changed the plan');
      await wait(() => scheduledCard(id) && getComputedStyle(scheduledCard(id)).visibility === 'visible', 'Cancel did not restore the card');
      await dragScheduleToRail(id);
      await click('Remove schedule only — keep recorded work');
      await wait(() => text('Schedule removed. Recorded work was kept.'), 'Removal not acknowledged');
      await click('Done');
      check((await realFetch(`/scheduled-sessions/${id}`)).status === 404, 'Removed plan still readable');
      await wait(() => !scheduledCard(id), 'Removed plan still rendered');
      for (const workId of [linked, unlinked]) {
        check((await api(`/recorded-work/${workId}`)).scheduled_session_id === null, 'Removal deleted work or retained a broken attachment');
      }
      return { writes, fixture };
    }
    if (phase === 'mobile') {
      check(innerWidth === 390 && matchMedia('(pointer: coarse)').matches, 'Use 390px touch emulation');
      const task = await api('/api/tasks', 'POST', {title: 'Calendar synthetic series 111', is_recurring: true,
        recurrence_rrule: 'FREQ=DAILY;COUNT=4', recurrence_dtstart: '2090-02-06T09:00:00Z',
        recurrence_duration_minutes: 30, recurrence_timezone: 'UTC', estimated_minutes: 17});
      const anchor = day => `virt:${task.id}:2090020${day}T090000Z`;
      await go('2090-02-05');
      await go('2090-02-06', anchor(6));
      await wait(() => document.querySelector('.calendar-list'), 'No narrow list');
      await click('Edit time');
      const localPlusHour = date => {
        const local = new Date(date);
        local.setMinutes(local.getMinutes() - local.getTimezoneOffset() + 60);
        return local.toISOString().slice(0, 16);
      };
      await setTime('End', localPlusHour('2090-02-06T09:00:00Z'));
      choose('All future occurrences');
      const rect = document.querySelector('dialog[open]').getBoundingClientRect();
      check(rect.left >= 0 && rect.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth, 'Narrow editor overflows');
      await click('Save current schedule');
      await wait(() => entry() !== anchor(6) && text('Current schedule saved.'), 'Virtual resize did not adopt real ID');
      const captured = await point(entry());
      const later = await point(anchor(7));
      check(captured.original_end.endsWith('09:30:00Z') && captured.end_time.endsWith('10:00:00Z') && later.end_time.endsWith('10:00:00Z'), 'Series resize wrong');
      check((await api(`/api/tasks/${task.id}`)).estimated_minutes === 17, 'Series resize rewrote task estimate');
      await go('2090-02-07', anchor(7));
      await click('Remove, delete or fit schedule');
      await click('Remove scheduled time');
      await wait(() => text('This projected occurrence was skipped.'), 'Exact skip not acknowledged');
      await click('Done');
      check((await realFetch(`/scheduled-sessions/${encodeURIComponent(anchor(7))}`)).status === 404, 'Skipped ghost still available');
      check((await point(anchor(8))).id === anchor(8), 'Skip cleared a different occurrence');
      const legacy = await api('/sessions', 'POST', {task_id: task.id, start_time: '2090-02-08T12:00:00Z', end_time: '2090-02-08T13:00:00Z', notes: 'Uncertain test row'});
      await go('2090-02-08', legacy.id);
      await click('Edit legacy entry');
      set('Notes', 'Uncertain edited');
      await click('Save legacy changes');
      await wait(() => text('Legacy entry saved.'), 'Legacy edit not saved');
      check((await api(`/sessions/${legacy.id}`)).notes === 'Uncertain edited', 'Legacy write saved wrong entry');
      await click('Delete legacy entry…');
      await wait(() => !text('Checking task recurrence…'), 'Task lookup did not settle');
      choose('This and following occurrences');
      await click('Confirm deletion');
      await wait(() => text('Recurrence scope applied.'), 'Legacy scope not applied');
      check((await realFetch(`/sessions/${legacy.id}`)).status === 404, 'Selected legacy entry survived');
      check((await realFetch(`/scheduled-sessions/${encodeURIComponent(anchor(9))}`)).status === 404, 'Following projection survived');
      check((await point(captured.id)).id === captured.id, 'History was altered');
      return { writes, captured: captured.id, width: innerWidth };
    }
    throw Error(`Unknown phase: ${phase}`);
  } finally { window.fetch = realFetch; }
}
