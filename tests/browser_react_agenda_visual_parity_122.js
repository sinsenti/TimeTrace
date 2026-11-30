// Evaluate in Orca on the isolated #122 Agenda preview with the same synthetic day
// at 1440×900 or 390×844 (coarse pointer). This probe does not write work or timers.
async function probeReactAgendaVisualParity({ day, taskTitle, narrow }) {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  check(location.origin === 'http://127.0.0.1:18255' && location.pathname === '/agenda-preview', 'Use the isolated Agenda');
  const health = await fetch('/health').then(r => r.json());
  check(/\/visual-parity\/agenda-18255\.[^/]+\/demo\.[^/]+\/demo\.sqlite$/.test(health.db_file), 'Wrong scratch database');
  const query = selector => document.querySelector(selector);
  const button = (name, root = document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === name);
  const wait = async (predicate, message) => {
    const deadline = performance.now() + 5000;
    while (!predicate()) {
      check(performance.now() < deadline, message);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const timers = () => fetch('/timers', { cache: 'no-store' }).then(r => r.json()).then(s => s.timers.map(t => [t.id, t.revision]));
  const before = await timers();
  const height = node => node.getBoundingClientRect().height;
  const y = selector => query(selector).getBoundingClientRect().top + scrollY;
  check(narrow ? innerWidth === 390 && matchMedia('(pointer:coarse)').matches : innerWidth === 1440, 'Wrong viewport');
  check(query('.day-field input').value === day, 'Wrong local day');
  check(document.documentElement.scrollWidth <= innerWidth, 'Agenda body overflows its viewport');
  await wait(() => query('.ledger-progress .work-summary-main') && query('.ledger'), 'Missing day evidence');
  check(y('.timer-panel') < y('.agenda-task-strip') && y('.agenda-task-strip') < y('.agenda-activity-toolbar') &&
    y('.agenda-activity-toolbar') < y('.ledger-progress') && y('.ledger-progress') < y('.activity-discovery'), 'Work hierarchy changed');
  const history = query('.history').getBoundingClientRect();
  const inspector = query('#entry-details').getBoundingClientRect();
  check(narrow ? inspector.top > history.top && inspector.left === history.left : inspector.top === history.top &&
    inspector.left > history.left, 'Inspector lost its stacked/rail layout');
  const chooser = query('#agenda-task-suggestions');
  const toggle = button('Task suggestions');
  const search = query('#task-search');
  const filter = query('.activity-filter-fields input[type=search]');
  if (narrow) for (const target of [toggle, search, filter, button('Plan session'), button('Record actual work'),
    button('Shortcuts & help'), button('Start unassigned'), query('.day-field input')]) {
    check(height(target) >= 44, `Touch target is too short: ${target.outerHTML.slice(0, 120)}`);
  }
  if (query('.timer-current')) {
    const quick = [...query('.timer-current').querySelectorAll('button[aria-label$="5 minutes"]')];
    check(quick.length === 2 && quick.every(b => height(b) >= 44 && b.offsetWidth >= 44), 'The selected timer lost its ±5 targets');
    const actions = query('.timer-current-actions');
    const adjust = button('Adjust time', actions);
    const idle = query('.timer-current .timer-idle-preference');
    check(adjust && idle && actions.getBoundingClientRect().bottom <= idle.getBoundingClientRect().top,
      'Adjust time should be grouped with actions and idle preference beneath them');
    const exact = new URL(query('.timer-fallback').href).searchParams.get('timer');
    check(before.some(([id]) => id === exact), 'Current Agenda fallback lost its exact selected timer');
  }
  check(chooser.hidden && toggle.getAttribute('aria-expanded') === 'false', 'Suggestions occupy the resting work page');
  search.focus();
  // Orca's background page can set activeElement without sending the native focus event.
  const nativeFocus = document.hasFocus();
  if (!nativeFocus) search.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  await wait(() => !chooser.hidden && chooser.innerText.includes(taskTitle), 'Search focus did not expose suggestions');
  check(document.activeElement === search, 'Opening suggestions displaced search focus');
  const setInput = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setInput(search, taskTitle);
  await wait(() => chooser.innerText.includes(`Selected: ${taskTitle}`), 'Search did not select the exact task');
  filter.focus();
  setInput(filter, 'Synthetic classify');
  filter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  check(search.value === taskTitle && JSON.stringify(await timers()) === JSON.stringify(before), 'Discovery wrote or changed the independent chooser');
  toggle.focus();
  toggle.click();
  await wait(() => chooser.hidden, 'Could not collapse suggestions');
  check(search.value === taskTitle && document.activeElement === toggle, 'Collapse lost query or its disclosure focus');
  const help = button('Shortcuts & help');
  help.click();
  const dialog = query('.agenda-help-dialog[open]');
  check(dialog?.contains(document.activeElement), 'Help did not open with focus inside');
  button('Close', dialog).click();
  await wait(() => !dialog.open && document.activeElement === help, 'Help did not restore focus');
  return { day, width: innerWidth, timersUnchanged: true, drawer: 'passed', focus: nativeFocus ? 'native' : 'synthetic focusin' };
}
