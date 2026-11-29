// Run one mode per Orca page against the isolated daemon (never against personal data).
async ({ mode, day, id, parent, timer, title = 'Handoff field work', total, notes, kind, week, tag = '#parity' }) => {
  const check = (truth, reason) => { if (!truth) throw Error(reason); };
  const wait = async (fn, reason) => {
    for (let i = 0; i < 250; i++) {
      const value = fn();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 24));
    }
    throw Error(reason);
  };
  const links = (within = document) => [...within.querySelectorAll('a[href]')];
  const getLink = (path, text = '', within) => links(within).find(a => new URL(a.href).pathname === path && a.textContent.includes(text));
  if (mode === 'calendar-range') {
    const area = await wait(() => document.querySelector('details.calendar-totals'), 'Totals unavailable');
    check(area.querySelector('summary').textContent.includes(total), `Wrong total: ${area.querySelector('summary').textContent}`);
    area.open = true;
    if (total === '0.0h') {
      check(area.textContent.includes('No activities in this range.') && area.textContent.includes('No tracked tasks in this range.'), 'Empty breakdown missing');
      return { mode, day, total };
    }
    const tagFilter = [...area.querySelectorAll('button')].find(b => b.textContent.startsWith(tag));
    check(tagFilter && area.textContent.includes('totals overlap'), 'No actionable tag breakdown');
    tagFilter.click();
    await wait(() => new URL(location.href).searchParams.get('tag') === tag && tagFilter.getAttribute('aria-pressed') === 'true', 'Tag did not filter schedule exactly');
    const taskFilter = [...area.querySelectorAll('button')].find(b => b.textContent.startsWith(title));
    check(taskFilter, 'No actionable task breakdown');
    taskFilter.click();
    await wait(() => new URL(location.href).searchParams.get('task') === id && taskFilter.getAttribute('aria-pressed') === 'true', 'Task did not replace exact tag filter');
    const entryHref = await wait(() => links().find(a => new URL(a.href).searchParams.get('entry') === notes), 'Exact saved entry missing');
    return { mode, day, total, previewEntry: entryHref.href, width: document.documentElement.scrollWidth };
  }
  if (mode === 'calendar-current') {
    const modal = await wait(() => document.querySelector('#session_modal[data-exact-entry]:not(.hidden)'), 'No read-only exact Calendar inspector');
    check(modal.dataset.exactEntry === id, 'Wrong exact entry');
    check(modal.textContent.includes(kind) && modal.textContent.includes('read-only'), 'Wrong inspector kind or permission');
    check(modal.querySelector('#session_modal_save_btn').disabled, 'Save enabled in read-only inspector');
    check(![...modal.querySelectorAll('button')].some(b => b.textContent === 'Record time'), 'Plan writes mounted for read-only navigation');
    check(new URL(location.href).searchParams.get('date') === day, 'Current fallback lost the date');
    if (total) check(document.querySelector('#weekly_total_badge').textContent === total, 'Current and React totals differ');
    return { mode, id, kind, day, total };
  }
  if (mode === 'calendar-missing') {
    await wait(() => document.querySelector('#calendar_exact_entry_status')?.textContent.includes('unavailable'), 'Missing entry was not announced');
    check(!document.querySelector('#session_modal:not(.hidden)'), 'Unexpected editor opened');
    return { mode };
  }
  if (mode === 'calendar-live') {
    const before = (await (await fetch('/timers')).json()).timers.find(row => row.id === timer);
    const link = await wait(() => links().find(a => new URL(a.href).searchParams.get('timer') === timer), 'No contextual live timer');
    check((link.getAttribute('aria-label') || link.textContent).includes('Not saved work'), 'Live placement mislabeled');
    const badge = await wait(() => document.querySelector('.calendar-totals summary'), 'Totals missing');
    check(badge.textContent.includes(total), 'Live buffer changed range total');
    const after = (await (await fetch('/timers')).json()).timers.find(row => row.id === timer);
    check(before.revision === after.revision && before.state === after.state, 'Reading placement mutated timer');
    return { mode, href: link.href, state: after.state, revision: after.revision, width: document.documentElement.scrollWidth };
  }
  if (mode === 'planning') {
    const panel = await wait(() => document.querySelector('.calendar-planning'), 'Calendar planning did not render');
    panel.open = true;
    const row = await wait(() => [...panel.querySelectorAll('.calendar-task-cards li')].find(li => li.textContent.includes(title)), 'Fixture planning card missing');
    const select = (label, value) => {
      const el = [...panel.querySelectorAll('label')].find(labelEl => labelEl.textContent.startsWith(label)).querySelector('select');
      el.value = value; el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    panel.querySelector('.calendar-planning details').open = true;
    select('Planning category', 'personal');
    await wait(() => !row.isConnected, 'Wrong category kept the card');
    select('Planning category', 'work');
    await wait(() => getLink('/task-detail-preview', title, panel), 'Work category did not restore the card');
    select('Planning priority', 'high');
    const task = await wait(() => getLink('/task-detail-preview', title, panel), 'Exact React planning task link missing');
    const parentLink = getLink('/task-detail-preview', 'Open parent task', task.closest('li'));
    check(new URL(task.href).searchParams.get('task') === id && new URL(parentLink.href).searchParams.get('task') === parent, 'Wrong Task or parent identity');
    const from = new URL(new URL(task.href).searchParams.get('return'), location.href);
    check(from.searchParams.get('date') === day && JSON.parse(from.searchParams.get('planning')).priority === 'high', 'Planning return lost scope');
    return { mode, task: task.href, parent: parentLink.href, from: from.href };
  }
  if (mode === 'weekly') {
    const task = await wait(() => getLink('/task-detail-preview', title), 'Weekly task did not link to React Task details');
    const goals = [...document.querySelectorAll('#weekly-goals + * a[href], #weekly-goals ~ * a[href]')].filter(a => new URL(a.href).pathname === '/task-detail-preview');
    check(goals.some(a => new URL(a.href).searchParams.get('task') === id), 'Task goal did not link to the same exact React task');
    const back = new URL(new URL(task.href).searchParams.get('return'), location.href);
    check(back.searchParams.get('week_start') === week && back.searchParams.get('view') === 'C', 'Weekly return lost scope');
    const stats = getLink('/stats-preview', 'Statistics', document.querySelector('.weekly-links'));
    check(new URL(stats.href).searchParams.get('date') === week, 'Focused Weekly Statistics lost the week date');
    return { mode, task: task.href, from: back.href, stats: stats.href };
  }
  if (mode === 'task') {
    const back = await wait(() => [...document.querySelectorAll('a')].find(a => a.textContent === 'Return to source'), 'No return link');
    if (id) {
      await wait(() => document.querySelector('#details-title')?.textContent === title, 'Exact task title missing');
      check(getLink(`/tasks-detail/${id}`), 'Current exact Task fallback missing');
    } else await wait(() => document.querySelector('[role=alert]')?.textContent.includes('unavailable'), 'Missing task was not announced');
    return { mode, href: back.href };
  }
  if (mode === 'stats-links') {
    const result = {};
    for (const [name, label] of [['day', day], ['tag', tag], ['estimate', 'accurate']]) {
      const a = await wait(() => links().find(a => {
        const url = new URL(a.href);
        return url.pathname === '/stats-preview' && JSON.parse(url.searchParams.get('inspect') ?? 'null')?.flat().includes(label);
      }), `No ${name} inspection link`);
      result[name] = a.href;
    }
    return result;
  }
  if (mode === 'stats-evidence') {
    const panel = await wait(() => document.querySelector('.statistics-inspection'), 'No in-preview inspector');
    check(document.querySelectorAll('.statistics-inspection').length === 1, 'More than one widget adopted the inspection');
    await wait(() => panel.textContent.includes(notes), `Scoped inspection missing evidence: ${notes}`);
    const current = getLink('/stats', 'current Statistics', panel);
    check(current && new URL(current.href).searchParams.get('inspect') === new URL(location.href).searchParams.get('inspect'), 'Current fallback lost the exact group');
    check(document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1, 'Inspector overflows viewport');
    return { mode, heading: panel.querySelector('h5').textContent, current: current.href, width: document.documentElement.scrollWidth };
  }
  if (mode === 'stats-missing') {
    await wait(() => [...document.querySelectorAll('[role=status]')].some(el => el.textContent.includes('no longer available for inspection')), 'Missing report group was not announced');
    check(!document.querySelector('.statistics-inspection h5'), 'Another widget took ownership of missing group');
    return { mode };
  }
  throw Error(`Unknown mode ${mode}`);
}
