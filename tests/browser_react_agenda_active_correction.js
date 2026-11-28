// Run in Orca on the built preview against an isolated daemon on 18205.
async function reactActiveCorrectionFixture() {
  if (location.origin !== 'http://127.0.0.1:18205' || location.pathname !== '/agenda-preview') throw Error('Use the isolated preview.');
  const fetchReal = window.fetch.bind(window);
  const api = async (path, body) => {
    const response = await fetchReal(path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({operation_id: crypto.randomUUID(), ...body})} : {cache: 'no-store'});
    if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
    return response.json();
  };
  const assert = (condition, note) => { if (!condition) throw Error(note); };
  assert(/\/react-design-review\/slice-92-active-correction[^/]*\/daemon\/scratch\.db$/.test((await api('/health')).db_file),
    'Verify the daemon uses a disposable absolute DB path');
  const wait = async (callback, note) => {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const value = callback();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw Error(`Timeout: ${note}`);
  };
  const button = (name, root = document) => [...root.querySelectorAll('button')].find(node => node.textContent.trim() === name);
  const click = (name, root) => { const node = button(name, root); assert(node && !node.disabled, `Button unavailable: ${name}`); node.click(); };
  const selectTimer = async (id) => {
    const choice = await wait(() => [...document.querySelectorAll('[aria-label="Choose active timer"] button')]
      .find(node => node.ariaLabel?.endsWith(id.slice(-8))), `timer choice ${id}`);
    choice.click();
  };
  const dialog = () => document.querySelector('dialog[open]');
  const field = (name, value) => {
    const input = [...dialog().querySelectorAll('label')].find(label => label.firstChild?.textContent.trim() === name)?.querySelector('input,select');
    assert(input, `Field unavailable: ${name}`);
    Object.getOwnPropertyDescriptor(input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', {bubbles: true}));
  };
  const iso = (value) => new Date(value).toISOString();
  const read = async (id) => (await api('/timers')).timers.find(timer => timer.id === id);
  const launch = async (name) => {
    // Task creation has no timer operation ID.
    const response = await fetchReal('/api/tasks', {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({title: `${name} ${crypto.randomUUID().slice(0, 8)}`})});
    assert(response.ok, 'Synthetic task seed');
    const task = await response.json();
    const options = {task_id: task.id, pause_when_idle: false};
    if (name.startsWith('Mixed correction')) {
      const start_time = iso(Date.now() - 60_000), end_time = iso(Date.now() + 3600_000);
      const planResponse = await fetchReal('/scheduled-sessions', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({task_id: task.id, start_time, end_time})});
      if (!planResponse.ok) throw Error(`Synthetic plan seed: ${planResponse.status} ${await planResponse.text()}`);
      const plan = await planResponse.json();
      Object.assign(options, {scheduled_session_id: plan.id, expected_plan_revision: plan.revision});
    }
    return (await api('/timers', options)).timer;
  };
  async function open(id) {
    await selectTimer(id);
    (await wait(() => { const node = button('Adjust time'); return node && !node.disabled && node; }, 'selected timer action')).click();
    const opened = await wait(dialog, 'correction dialog');
    await wait(() => opened.textContent.includes('Intervals loaded.') && opened.querySelector('[type=checkbox]:not(:disabled)'), 'actual interval choices');
    return opened;
  }
  const intervals = () => [...dialog().querySelectorAll('fieldset input[type=checkbox]')];
  return {api, assert, wait, button, click, field, iso, launch, read, fetchReal, dialog, intervals, open, selectTimer};
}

async function probeReactActiveCorrection() {
  const {api, assert, wait, button, click, field, iso, launch, read, fetchReal, dialog, intervals, open, selectTimer} = await reactActiveCorrectionFixture();
  await api('/timers/correction-initialize', {});
  const first = await launch('Active correction'), other = await launch('Independent correction timer');
  const before = await read(first.id), untouched = await read(other.id);
  click('Refresh timers');
  const traffic = [];
  window.fetch = async (input, init) => {
    const request = input instanceof Request ? input.clone() : new Request(input, init);
    const path = new URL(request.url).pathname;
    if (!path.includes('/correction') || request.method !== 'POST') return fetchReal(input, init);
    const item = {path, body: await request.clone().json()};
    traffic.push(item);
    const response = await fetchReal(input, init);
    item.result = await response.clone().json();
    return response;
  };
  try {
    await selectTimer(other.id);
    const noteDetails = document.querySelector('.timer-entry-note');
    noteDetails.open = true;
    async function typeNote(value) {
      const note = await wait(() => noteDetails.querySelector('textarea:not(:disabled)'), 'editable Entry note');
      note.value = value;
      note.dispatchEvent(new Event('input', {bubbles: true}));
    }
    await typeNote('Unchanged independent typing');
    await selectTimer(first.id);
    await typeNote('Target note draft');
    let editor = await open(first.id);
    assert(intervals().length === 1 && !intervals()[0].checked, 'No implicit correction selection');
    intervals()[0].click();
    const proposed = iso(Date.parse(before.running_start) - 30000);
    field('Time zone (IANA name)', 'UTC');
    field('New start', proposed.slice(0, -1));
    field('Start UTC offset', '+00:00');
    click('Preview changes', editor);
    const ready = () => { const node = button('Apply changes', editor); return node && !node.disabled && node; };
    const blockedApply = await wait(() => button('Apply changes', editor), 'first signed approval');
    assert(blockedApply.disabled && editor.textContent.includes('this timer’s Entry note draft'), 'Same-timer Entry note blocks Apply only');
    click('Close (keep draft)', editor);
    await wait(() => !dialog(), 'close signed review');
    assert(traffic.length === 1, 'Closing the signed review never applies');
    await selectTimer(other.id);
    await wait(() => noteDetails.querySelector('textarea')?.value === 'Unchanged independent typing', 'independent note restored');
    await selectTimer(first.id);
    await wait(() => noteDetails.querySelector('textarea')?.value === 'Target note draft', 'target draft restored');
    click('Discard my changes', noteDetails);
    editor = await open(first.id);
    assert(iso(editor.querySelector('input[type=datetime-local]').value + 'Z') === proposed && intervals()[0].checked && !button('Apply changes', editor),
      'Switching and reopening keeps the correction inputs but not the prior approval');
    click('Preview changes', editor);
    const apply = await wait(ready, 'new signed approval');
    assert(traffic.length === 2 && traffic[0].body.target.kind === 'running' &&
      traffic[0].body.target.segment_id === before.running_segment_id && iso(traffic[0].body.change.start_utc) === proposed,
    'Preview sends exact running identity and explicit offset/time');
    assert((await read(first.id)).revision === before.revision && (await read(first.id)).running_start === before.running_start,
      'Preview did not mutate timer');
    assert(editor.querySelector('[aria-label="Signed correction preview"]').textContent.includes('UTC offset 0s'), 'Signed offset is shown');
    apply.click();
    await wait(() => editor.textContent.includes('Correction acknowledged'), 'acknowledgement');
    assert(traffic.length === 3 && JSON.stringify(traffic[2].body.preview) === JSON.stringify(traffic[1].result), 'Commit carries intact reviewed envelope');
    const after = await read(first.id), still = await read(other.id);
    assert(after.state === 'running' && iso(after.running_start) === proposed && after.running_segment_id === before.running_segment_id,
      'Same running identity corrected to exact start');
    assert(still.revision === untouched.revision && still.running_start === untouched.running_start, 'Independent timer unchanged');
    assert(dialog() === editor, 'Acknowledgement does not open a different editor');
    click('Close', editor);
    await selectTimer(other.id);
    await wait(() => noteDetails.querySelector('textarea')?.value === 'Unchanged independent typing', 'independent note retained after write');
    return {width: innerWidth, activeTimer: first.id, independentTimer: other.id, signed: traffic[0].body, operation: traffic[2].body.operation_id};
  } finally { window.fetch = fetchReal; }
}

// Run first on a newly started disposable daemon, before any correction initialization.
async function probeReactActiveCorrectionInitialization() {
  const {assert, wait, button, click, field, iso, launch, read, fetchReal, dialog, intervals, selectTimer} = await reactActiveCorrectionFixture();
  const first = await launch('First-time active correction');
  const before = await read(first.id), proposed = iso(Date.parse(before.running_start) - 60_000);
  click('Refresh timers');
  const traffic = [];
  window.fetch = async (input, init) => {
    const path = new URL(input.url ?? input, location.href).pathname;
    const response = await fetchReal(input, init);
    if (path.includes('/correction')) traffic.push([path, response.status]);
    return response;
  };
  try {
    await selectTimer(first.id);
    await wait(() => !button('Adjust time').disabled, 'first-time action');
    click('Adjust time');
    const editor = await wait(dialog, 'first-time dialog');
    await wait(() => editor.textContent.includes('Intervals loaded.'), 'initial inventory');
    function configure() {
      if (!intervals()[0].checked) intervals()[0].click();
      field('Time zone (IANA name)', 'UTC');
      field('New start', proposed.slice(0, -1));
      field('Start UTC offset', '+00:00');
    }
    if (!button('Enable time adjustments', editor)) {
      configure();
      click('Preview changes', editor);
      await wait(() => button('Enable time adjustments', editor), 'explicit initialization offered');
    }
    assert(!traffic.some(([path]) => path.endsWith('correction-initialize')), 'No automatic state initialization');
    click('Enable time adjustments', editor);
    await wait(() => editor.textContent.includes('Time adjustments enabled.'), 'initialization acknowledgement');
    assert((await read(first.id)).running_start === before.running_start && !button('Apply changes', editor),
      'Initialization neither adjusts time nor creates an approval');
    await wait(() => !button('Refresh intervals', editor).disabled, 'status after initialization');
    click('Refresh intervals', editor);
    await wait(() => editor.textContent.includes('Intervals loaded.') && intervals().length, 'refreshed actual identities');
    configure();
    click('Preview changes', editor);
    await wait(() => button('Apply changes', editor), 'first exact preview');
    assert(!traffic.some(([path]) => path.endsWith('/correction')), 'Initialization and preview sent no correction');
    click('Discard adjustment draft', editor);
    await wait(() => !dialog(), 'discard first-time draft');
    return {timerId: first.id, traffic};
  } finally { window.fetch = fetchReal; }
}

// The only injected fault is loss of a real committed response. Staleness comes
// from a real saved-note edit, with no timing dependency on a background poll.
async function probeReactActiveCorrectionMixed(mode = 'check') {
  const {api, assert, wait, button, click, field, iso, launch, read, fetchReal, dialog, intervals, open, selectTimer} = await reactActiveCorrectionFixture();
  await api('/timers/correction-initialize', {});
  const first = await launch('Mixed correction'), other = await launch('Independent receipt timer');
  const path = `/timers/${first.id}`;
  const start = iso(Date.parse(first.running_start) - 30_000);
  const seeded = await api(`${path}/correction-preview`, {operation_id: undefined,
    target: {kind: 'running', segment_id: first.running_segment_id},
    change: {kind: 'set_start', start_utc: start, local_datetime: start.slice(0, -1), timezone: 'UTC', offset_seconds: 0}});
  const adjusted = (await api(`${path}/correction`, {preview: seeded})).timer;
  const split = await api(`${path}/split`, {expected_revision: adjusted.revision, new_notes: 'Synthetic buffered context'});
  const savedPath = `/recorded-work/${split.recorded_work_ids[0]}`;
  const saved = await api(savedPath);
  await wait(() => Date.now() - Date.parse(split.timer.running_start) > 300, 'positive buffered work');
  const paused = (await api(`${path}/pause`, {expected_revision: split.timer.revision})).timer;
  const buffer = paused.segments.find(part => part.id === paused.manual_pause_note_segment_id);
  const planPath = `/scheduled-sessions/${paused.scheduled_session_id}`;
  const plan = await api(planPath);
  const firstEdge = iso(Date.parse(saved.end_time) - 1_000), lastEdge = iso(Date.parse(buffer.start_time) + 10);
  assert(buffer && Date.parse(buffer.end_time) > Date.parse(lastEdge), 'Positive retained buffer seed');
  click('Refresh timers');
  const traffic = [];
  let lose = false;
  window.fetch = async (input, init) => {
    const request = input instanceof Request ? input.clone() : new Request(input, init);
    const target = new URL(request.url).pathname;
    if (!target.startsWith('/operations/') && !target.startsWith(`${path}/correction`)) return fetchReal(input, init);
    const item = {target, method: request.method, body: request.method === 'POST' ? await request.json() : null};
    traffic.push(item);
    const response = await fetchReal(input, init);
    item.status = response.status;
    item.result = await response.clone().json();
    if (lose && target === `${path}/correction` && response.ok) { lose = false; throw new TypeError('Deliberately lost commit response'); }
    return response;
  };
  try {
    const editor = await open(first.id);
    assert(intervals().length === 2 && intervals().every(input => !input.checked), 'Exact saved and buffered choices, both explicit');
    assert(editor.textContent.includes(saved.id) && editor.textContent.includes(buffer.id) && editor.textContent.includes(plan.id),
      'Current saved membership, buffer identity and plan link displayed');
    intervals().forEach(input => input.click());
    field('Adjustment', 'exclude');
    field('Time zone (IANA name)', 'UTC');
    field('Break starts', firstEdge.slice(0, -1));
    field('Break ends', lastEdge.slice(0, -1));
    field('Start UTC offset', '+00:00');
    field('End UTC offset', '+00:00');
    const waitApply = root => wait(() => { const node = button('Apply changes', root); return node && !node.disabled && node; }, 'mixed signed review');
    click('Preview changes', editor);
    const apply = await waitApply(editor);
    assert(traffic[0].result.schema_version === 3 && traffic[0].result.plan.after.length === 2 &&
      traffic[0].body.target.targets.some(target => target.kind === 'saved' && target.expected_revision === saved.revision), 'Signed mixed membership and saved revision');
    const review = editor.querySelector('[aria-label="Signed correction preview"]');
    assert(review.textContent.includes('Retained after') && review.textContent.includes('Original identity retained') &&
      review.textContent.includes(plan.id) && review.textContent.includes('Ratings and reviews are not copied'),
      'Exact retained geometry, links and original rating ownership shown');
    assert((await api(savedPath)).revision === saved.revision && (await read(first.id)).revision === paused.revision,
      'Mixed preview writes neither saved nor unfinished work');
    const rect = editor.getBoundingClientRect();
    const layout = {width: innerWidth, dialogWidth: rect.width, scrollWidth: editor.scrollWidth,
      clientWidth: editor.clientWidth, previewWidth: review.getBoundingClientRect().width,
      buttonHeight: apply.getBoundingClientRect().height, pageWidth: document.documentElement.scrollWidth};
    assert(rect.left >= 0 && rect.right <= innerWidth + 1 && layout.scrollWidth <= layout.clientWidth + 1 &&
      layout.pageWidth <= innerWidth + 1, `No horizontal overflow: ${JSON.stringify(layout)}`);
    if (mode === 'layout') { review.scrollIntoView({block: 'center'}); return {layout, planId: plan.id, savedId: saved.id}; }

    const edit = await fetchReal(`${savedPath}/note`, {method: 'PATCH', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({expected_revision: saved.revision, notes: 'Newer saved note survives correction'})});
    assert(edit.ok, 'Independent saved note edit');
    apply.click();
    await wait(() => editor.textContent.includes('Draft retained. Refresh intervals'), 'stale refusal');
    assert(traffic[1].status === 409 && traffic[2].status === 404 && !button('Apply changes', editor),
      'Known stale approval cannot apply twice and receipt absence is checked');
    assert((await api(savedPath)).end_time === saved.end_time && (await read(first.id)).revision === paused.revision, 'Stale approval changed no time');
    click('Refresh intervals', editor);
    await wait(() => editor.textContent.includes('Intervals loaded.') && !button('Preview changes', editor).disabled, 'fresh revisions');
    assert(iso(editor.querySelectorAll('input[type=datetime-local]')[0].value + 'Z') === firstEdge, 'Refresh retains typed break');
    click('Preview changes', editor);
    const reapply = await waitApply(editor);
    lose = true;
    reapply.click();
    await wait(() => editor.textContent.includes('Check the saved operation; do not send a new correction'), 'uncertain operation');
    const transmitted = traffic.findLast(item => item.target === `${path}/correction`);
    const signed = traffic.findLast(item => item.target === `${path}/correction-preview`);
    assert(JSON.stringify(transmitted.body.preview) === JSON.stringify(signed.result), 'Exact v3 envelope sent');
    click('Close (keep draft)', editor);
    await selectTimer(other.id);
    await wait(() => document.querySelector('[aria-pressed=true][aria-label^="Select "]')?.ariaLabel.endsWith(other.id.slice(-8)), 'new selection');
    const receiptRegion = document.querySelector('[aria-label="Operation recovery"]');
    click(mode === 'retry' ? 'Retry same operation' : 'Check saved operation', receiptRegion);
    await wait(() => !document.querySelector('[aria-label="Operation recovery"]'), 'receipt settled');
    const commits = traffic.filter(item => item.target === `${path}/correction`);
    if (mode === 'retry') assert(commits.length === 3 && JSON.stringify(commits[1].body) === JSON.stringify(commits[2].body), 'Retry uses the same ID and signed bytes');
    else assert(commits.length === 2 && traffic.at(-1).target === `/operations/${transmitted.body.operation_id}` &&
      traffic.at(-1).result.status === 'finalized', 'Receipt check is read-only and confirms exact original operation');
    assert(document.querySelector('[aria-pressed=true][aria-label^="Select "]').ariaLabel.endsWith(other.id.slice(-8)),
      'Recovery does not replace newer timer selection');
    const current = await read(first.id), work = await api(savedPath);
    assert(current.state === 'paused' && iso(current.segments.find(part => part.id === buffer.id).start_time) === lastEdge &&
      iso(current.segments.find(part => part.recorded_work_id === saved.id).end_time) === firstEdge && iso(work.end_time) === firstEdge,
      'Exact retained saved and buffered geometry, no resume');
    assert(work.notes === 'Newer saved note survives correction' && work.scheduled_session_id === plan.id &&
      JSON.stringify(await api(planPath)) === JSON.stringify(plan), 'Saved note ownership and plan unchanged');
    assert((await read(other.id)).revision === other.revision && !dialog(), 'Independent timer not revised, no late editor reopens');
    return {mode, layout, operations: commits.map(item => [item.status, item.body.operation_id]), savedId: saved.id, planId: plan.id,
      timerId: paused.id, bufferId: buffer.id, firstEdge, lastEdge, receiptAfterSelection: other.id};
  } finally { window.fetch = fetchReal; }
}
