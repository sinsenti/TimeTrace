/* Opt-in browser probe. Raw resource entries stay inside the page. */
(() => {
  const apiRoutes = new Map(Object.entries({
    '/api/workspace/capabilities': 'capabilities', '/api/workspace/preferences': 'preferences',
    '/agenda': 'agenda', '/all-day-events': 'all-day-events', '/calendar/compatibility-rows': 'calendar-totals',
    '/api/tasks': 'tasks', '/api/tasks/statuses': 'task-statuses', '/api/tasks/launcher': 'launcher',
    '/timers': 'timers', '/timer-notifications': 'notices', '/timer-notifications/capability': 'notice-capability',
    '/timer-focus/defaults': 'focus-defaults', '/api/dashboards': 'dashboards', '/analytics/query': 'widget',
    '/habits': 'habits', '/revision/day-summary': 'revision-day', '/rating-definitions': 'rating-definitions',
    '/rating-entries': 'rating-entries', '/goal-reporting-context': 'goal-context', '/goals': 'goals',
    '/weekly-review': 'weekly-review', '/revision/day-history': 'revision-history',
  }));
  const paths = Object.freeze({ agenda: '/agenda-preview', calendar: '/calendar-preview', tasks: '/tasks-preview',
    taskDetail: '/task-detail-preview', statistics: '/stats-preview', habits: '/habits-preview',
    revision: '/revision-preview', focus: '/timer-settings-preview', preferences: '/settings-preview',
    weekly: '/weekly-review-preview' });
  const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
  const taskPath = new RegExp(`^/api/tasks/${id}(?:/(stats|tree))?$`, 'i');
  const boardPath = new RegExp(`^/api/dashboards/${id}$`, 'i');
  const polling = new Set(['timers', 'notices', 'notice-capability', 'focus-defaults']);
  const number = value => Number.isFinite(value) && value >= 0 ? Math.round(value * 10) / 10 : null;
  const status = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;

  function classify(pathname) {
    if (apiRoutes.has(pathname)) return apiRoutes.get(pathname);
    const task = taskPath.exec(pathname);
    if (task) return task[1] ? `task-${task[1].toLowerCase()}` : 'task';
    if (boardPath.test(pathname)) return 'dashboard';
    return null;
  }

  // Edges verified in app source, not guessed from waterfall order. Opaque scheduling gaps
  // (asset preparation, parsing and render, etc.) are included in elapsed but not attributed.
  function chainFor(calls, route) {
    const after = { preferences: 'capabilities', dashboard: 'dashboards', widget: 'dashboard' };
    if (route === 'tasks' || route === 'taskDetail') after.tasks = 'task-statuses';
    const chains = [];
    for (const call of calls) {
      const predecessor = call.route === 'capabilities' ? undefined
        : Object.hasOwn(after, call.route) ? after[call.route] : 'preferences';
      const eligible = chains.filter(state => state.last.route === predecessor && state.last.end <= call.start);
      const previous = eligible.sort((a, b) => a.start - b.start)[0];
      chains.push({ routes: [...(previous?.routes ?? []), call.route], start: previous?.start ?? call.start, last: call });
    }
    const best = chains.sort((a, b) => b.last.end - b.start - (a.last.end - a.start))[0];
    return best ? { routes: best.routes, elapsedMs: number(best.last.end - best.start) } : null;
  }

  function summarize({ origin, route, ready, firstWidget, observed, resources, navigation, paint }) {
    const calls = [], polls = [], later = [], assets = [];
    const seen = new Set();
    const publicCall = call => ({ route: call.route, status: call.status, startMs: number(call.start),
      durationMs: number(call.end - call.start) });
    let otherCount = 0, requestErrors = 0, laterErrors = 0;
    const cut = ready ?? observed;
    for (const entry of [...resources].sort((a, b) => a.startTime - b.startTime)) {
      let address;
      try { address = new URL(entry.name); } catch { continue; }
      if (!Number.isFinite(entry.startTime) || !Number.isFinite(entry.responseEnd) || entry.responseEnd > observed) continue;
      const http = status(entry.responseStatus);
      if (address.origin === origin && /^\/static\/react-agenda\/assets\/[^/]+\.(js|css)$/.test(address.pathname)) {
        assets.push({ kind: address.pathname.endsWith('.css') ? 'css' : 'js', status: http,
          startMs: number(entry.startTime), durationMs: number(entry.responseEnd - entry.startTime),
          transferBytes: number(entry.transferSize), bodyBytes: number(entry.encodedBodySize) });
      }
      if (!['fetch', 'xmlhttprequest'].includes(entry.initiatorType)) continue;
      const label = address.origin === origin ? classify(address.pathname) : null;
      if (!label) { otherCount++; continue; }
      const call = { route: label, status: http, start: entry.startTime, end: entry.responseEnd };
      if (polling.has(label) && seen.has(label)) polls.push(publicCall(call));
      else if (call.end <= cut) { calls.push(call); if (http >= 400) requestErrors++; }
      else { later.push(publicCall(call)); if (http >= 400) laterErrors++; }
      seen.add(label);
    }
    const sum = key => assets.reduce((total, asset) => total + (asset[key] ?? 0), 0);
    const first = firstWidget == null ? [] : calls.filter(call => call.end <= firstWidget);
    return {
      route: typeof route === 'string' && Object.hasOwn(paths, route) ? route : null,
      readyMs: number(ready), firstWidgetMs: number(firstWidget), observedMs: number(observed),
      document: { status: status(navigation?.responseStatus), ttfbMs: number(navigation?.responseStart - navigation?.startTime),
        domContentLoadedMs: number(navigation?.domContentLoadedEventEnd || null), fcpMs: number(paint) },
      assets: { count: assets.length, transferBytes: sum('transferBytes'), bodyBytes: sum('bodyBytes'), entries: assets },
      api: { throughReady: ready == null ? [] : calls.map(publicCall), chain: ready == null ? null : chainFor(calls, route),
        throughFirstWidget: first.map(publicCall), firstWidgetChain: chainFor(first, route),
        untilCutoff: ready == null ? calls.map(publicCall) : [], polls, later, otherCount, requestErrors, laterErrors },
    };
  }

  function distribution(values) {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    const n = sorted.length;
    return n ? { n, min: sorted[0], median: number((sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2), max: sorted[n - 1] } : null;
  }

  const roots = { agenda: '.agenda-page', calendar: '.calendar-page', tasks: '.tasks-page',
    taskDetail: '.td-root', statistics: '.statistics-preview', habits: '.habits-preview',
    revision: '.revision-page', focus: '.focus-settings-page', preferences: '.preferences-page', weekly: '.weekly-preview' };
  const painted = element => element && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
  const show = selector => [...document.querySelectorAll(selector)].some(painted);
  const inViewport = element => {
    const r = element.getBoundingClientRect();
    return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  let snapshot = () => null;

  function observe({ expectedRoute, timing = 'document-start', timeoutMs = 15000 } = {}) {
    const route = Object.keys(paths).find(key => paths[key] === location.pathname);
    const correctRoute = Boolean(route && (!expectedRoute || expectedRoute === route));
    const observerStart = performance.now();
    let shell = null, ready = null, firstWidget = null, errors = 0, widgets = 0, widgetsReady = 0;
    let finished = !correctRoute, reason = correctRoute ? null : 'not-requested-workspace-route';
    const samples = () => performance.getEntriesByType('resource');
    const requestOK = (resources, name) => resources.some(entry => {
      const address = new URL(entry.name);
      return address.origin === location.origin && address.pathname === name && entry.responseStatus === 200;
    });
    const error = () => { errors++; };
    for (const event of ['error', 'unhandledrejection']) addEventListener(event, error, true);

    function check() {
      if (finished) return;
      const now = performance.now();
      if (show(`main${roots[route]}`)) {
        shell ??= now;
        const resources = samples();
        const read = path => requestOK(resources, path);
        const common = read('/api/workspace/capabilities') && read('/api/workspace/preferences');
        let usable = false;
        switch (route) {
          case 'agenda':
            usable = show('.history .ledger li, .history .agenda-day-timeline li') &&
              show('.discovery .agenda-start-unassigned:enabled') && read('/timers') && read('/api/tasks/launcher');
            break;
          case 'calendar':
            usable = show('.calendar-grid .fc-event .calendar-event-text') && read('/agenda');
            break;
          case 'tasks':
            usable = show('.tasks-card-title, .tasks-outline-select') && !show('.tasks-page .read-error') && read('/api/tasks');
            break;
          case 'taskDetail': {
            const task = new URLSearchParams(location.search).get('task');
            usable = new RegExp(`^${id}$`, 'i').test(task ?? '') && read(`/api/tasks/${task}/stats`) &&
              show('.td-summary #details-title') && show('#task-properties, [aria-label="Saved task properties"]') && show('#task-history');
            if ([...document.querySelectorAll('main.td-root [role="alert"]')].some(element =>
              painted(element) && element.textContent === 'This exact task is unavailable or was deleted.')) {
              reason = 'exact-task-unavailable';
            }
            break;
          }
          case 'statistics': {
            const cards = [...document.querySelectorAll('.statistics-grid .statistics-widget')];
            const complete = cards.filter(card => card.getAttribute('aria-busy') === 'false' &&
              !card.querySelector('[role="alert"]') && painted(card.querySelector('.statistics-report-context, .statistics-value')));
            widgets = cards.length;
            widgetsReady = complete.length;
            if (common && read('/analytics/query') && complete.some(card => inViewport(card))) firstWidget ??= now;
            usable = firstWidget !== null && widgets === widgetsReady;
            break;
          }
          case 'habits':
            usable = show('[aria-label="Habit cards"] .habit-preview-card') && !show('.habit-load-row') && read('/habits');
            break;
          case 'revision':
            usable = show('.revision-day-status') && show('.revision-day-save:enabled') && read('/revision/day-summary');
            break;
          case 'focus':
            usable = show('.calendar-timer-panel > summary') && show('.focus-goals-heading button:enabled') &&
              ['/timers', '/timer-notifications', '/timer-notifications/capability', '/timer-focus/defaults',
                '/goal-reporting-context', '/goals'].every(read);
            break;
          case 'preferences':
            usable = show('.preferences-workspace input[name="reportingTimezone"]:valid') &&
              show('.preferences-workspace button[type="submit"]:enabled');
            break;
          case 'weekly':
            usable = show('.weekly-metrics dd') && show('.weekly-comparison li') && read('/weekly-review');
            break;
        }
        if (common && usable) ready ??= now;
      }
      if (reason || ready !== null || now - observerStart >= timeoutMs) {
        if (ready === null) reason ??= 'visible-readiness-not-observed';
        finished = true;
        mutation.disconnect();
        clearInterval(interval);
      }
    }
    const mutation = new MutationObserver(check);
    let interval;
    if (correctRoute) {
      mutation.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      // Resource completions and stylesheet/layout changes don't always mutate the DOM.
      interval = setInterval(check, 50);
      check();
    }
    snapshot = () => {
      const report = summarize({ origin: location.origin, route, ready, firstWidget, observed: performance.now(),
        resources: samples(), navigation: performance.getEntriesByType('navigation')[0],
        paint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime });
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return { ...report, shellMs: number(shell), observerStartMs: number(observerStart),
        reportingDeviceZone: ['UTC', 'America/Los_Angeles', 'Europe/Berlin'].includes(zone) ? zone : 'other',
        mode: timing === 'post-navigation' ? 'post-navigation-upper-bound' : 'document-start',
        outcome: !correctRoute ? 'UNRUN' : !finished ? 'PENDING' : ready === null ? 'FAIL' : 'PASS', reason,
        errors, widgets, widgetsReady, viewport: { width: innerWidth, height: innerHeight, coarse: matchMedia('(pointer: coarse)').matches },
        chromium: navigator.userAgent.match(/Chrome\/(\d+(?:\.\d+){0,3})\b/)?.[1] ?? null };
    };
    return snapshot();
  }

  const exported = { paths, summarize, distribution, observe, snapshot: () => snapshot() };
  if (typeof module !== 'undefined') module.exports = exported;
  else globalThis.ttPreviewReadiness = exported;
})();
