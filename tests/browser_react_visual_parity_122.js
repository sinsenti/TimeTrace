// Orca probe: run on a disposable 18249 daemon with the Calendar day fixture loaded,
// at 1440×900 desktop or 390×844 mobile emulation. Pass the saved plan's exact id.
// Keyboard activation/focus-ring appearance should also be checked with Orca keypress.
async function probeReactCalendarVisualParity(planID, narrow, { checkFrameFocus = true } = {}) {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  check(location.origin === 'http://127.0.0.1:18249' && location.pathname === '/calendar-preview', 'Use isolated Calendar');
  check(narrow ? innerWidth === 390 : innerWidth === 1440, 'Incorrect viewport');
  const query = selector => document.querySelector(selector);
  const byText = (selector, text) => [...document.querySelectorAll(selector)].find(el => el.textContent.trim() === text);
  const wait = async (predicate, message) => {
    const end = performance.now() + 5000;
    while (!predicate()) {
      check(performance.now() < end, message);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const fits = () => check(document.documentElement.scrollWidth <= document.documentElement.clientWidth, 'Page overflows horizontally');
  await wait(() => query(narrow ? '.calendar-list' : '.calendar-grid .fc-event'), 'Missing schedule layout');
  fits();
  const appBar = query('.preview-app-bar');
  check(appBar.getBoundingClientRect().left === 0 && appBar.offsetWidth === document.documentElement.clientWidth, 'Shell is not full width');
  check(appBar.querySelector('[aria-current=page]').textContent === 'Calendar', 'Missing current destination');
  check([...appBar.querySelectorAll('nav a')].every(a => a.target === '_blank' && a.rel === 'noopener'), 'Preview destination may replace this page');
  const params = new URLSearchParams(location.search);
  const current = new URL(query('.masthead a').href);
  check(current.pathname === '/dashboard' && current.searchParams.get('date') === params.get('date') &&
    current.searchParams.get('view') === params.get('view'), 'Current Calendar fallback lost its context');
  if (narrow) {
    check(matchMedia('(pointer:coarse)').matches && !query('.calendar-grid'), 'Narrow device lost its list');
    const controls = document.querySelectorAll('.preview-app-bar a, .preview-app-bar button, .preview-app-bar select, .calendar-controls button, .calendar-controls input');
    check([...controls].every(el => el.offsetHeight >= 44), 'Narrow device targets are too short');
  } else {
    const sidebar = query('.calendar-planning').getBoundingClientRect();
    const grid = query('.calendar-grid').getBoundingClientRect();
    check(Math.abs(sidebar.right - grid.left) <= 1 && grid.top < 300, 'Grid and planning rail lost their compact alignment');
    const settings = getUserSettings();
    const minutes = settings.slotDuration === 'auto' ? settings.lastSelectedSlot : settings.slotDuration;
    check(Math.abs(query('.fc-timegrid-slot').getBoundingClientRect().height - settings.calendarDensity * minutes / 60) <= 1,
      'Grid does not reflect the configured hour height');
    const toggle = query('.calendar-layout-toggle');
    toggle.focus();
    toggle.click();
    await wait(() => query('.calendar-list'), 'Desktop list switch did not preserve the read');
    check(document.activeElement === toggle, 'Layout switch lost focus');
  }
  const specificPlan = [...document.querySelectorAll('.calendar-list a')].find(a => new URL(a.href).searchParams.get('entry') === planID);
  check(specificPlan, 'Exact plan is not reachable in the list');
  specificPlan.focus();
  specificPlan.click();
  await wait(() => query('#calendar-entry-title'), 'Exact plan inspector did not open');
  if (checkFrameFocus) await wait(() => document.activeElement === query('#calendar-entry-title'), 'Opening the plan did not focus the inspector');
  check(new URL(query('.masthead a').href).searchParams.get('entry') === planID, 'Current fallback dropped the inspected plan');
  const close = byText('.calendar-details button', 'Close details');
  close.focus();
  close.click();
  await wait(() => !query('#calendar-entry-title'), 'Inspector did not close');
  if (checkFrameFocus) await wait(() => document.activeElement === specificPlan, 'Closing the inspector did not return focus');
  const exportButton = byText('.calendar-controls button', 'Export Markdown');
  exportButton.focus();
  exportButton.click();
  await wait(() => query('.calendar-markdown-dialog[open]')?.contains(document.activeElement), 'Export did not focus the dialog');
  const dialog = query('.calendar-markdown-dialog');
  check(getComputedStyle(dialog).fontSize === getComputedStyle(document.body).fontSize, 'Compact toolbar styles leaked into Export');
  dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  await wait(() => !dialog.isConnected && document.activeElement === exportButton, 'Cancelling Export did not restore focus');
  fits();
  if (!narrow) query('.calendar-layout-toggle').click();
  return { checked: 'Shell, schedule layout, exact plan and export dialog focus', inspectorFocus: checkFrameFocus ? 'passed' : 'unrun (no frame)' };
}
