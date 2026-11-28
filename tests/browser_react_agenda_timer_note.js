// Against #92's disposable daemon on port 18192. Creates fresh real timers and saves reviewed work.
async function probeReactTimerEntryNote() {
    const assert = (condition, detail) => { if (!condition) throw Error(detail); };
    async function api(path, body) {
        const response = await fetch(path, body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {cache:'no-store'});
        const data = await response.json();
        assert(response.ok, `${path}: ${JSON.stringify(data)}`);
        return data;
    }
    assert(location.origin === 'http://127.0.0.1:18192' && location.pathname === '/agenda-preview' &&
        /\/react-design-review\/slice-92[.-][^/]+\/daemon\/scratch.db$/.test((await api('/health')).db_file),
        'Use the isolated #92 Agenda preview');
    const until = async (predicate, detail) => {
        const end = performance.now() + 7000;
        while (performance.now() < end) {
            const value = await predicate();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 35));
        }
        throw Error(detail);
    };
    const button = (label, root = document) => [...root.querySelectorAll('button')].find(b => !b.disabled && (b.getAttribute('aria-label') || b.textContent.trim()) === label);
    const click = async (label, root) => {
        const b = await until(() => button(label, root), `No enabled ${label}`);
        b.focus(); b.click();
    };
    const start = async prefix => {
        const title = `${prefix} ${crypto.randomUUID().slice(0, 6)}`;
        const task = await api('/api/tasks', {title, description:'Distinct task description'});
        return (await api('/timers', {operation_id:crypto.randomUUID(), task_id:task.id, pause_when_idle:false})).timer;
    };
    const timer = await start('Entry note target');
    const other = await start('Independent Entry note timer');
    await click('Refresh timers');
    const select = t => click(`Select ${t.task_title} · ${t.id.slice(-8)}`);
    await select(timer);
    await click('Pause');
    const original = await until(async () => { const t = await api(`/timers/${timer.id}`); return t.state === 'paused' && t; }, 'Manual pause did not settle');
    assert(original.manual_pause_note_segment_id, 'Expected the exact manual-pause segment');
    const summary = await until(() => [...document.querySelectorAll('.timer-panel summary')].find(s => s.textContent === 'Entry note'), 'Entry note editor missing');
    summary.click();
    const editor = () => summary.parentElement.querySelector('textarea');
    const typed = 'A saved entry note, not a task description. <literal>';
    editor().value = typed;
    editor().dispatchEvent(new Event('input', {bubbles:true}));
    await select(other);
    assert(editor().value === '', 'Another timer must not inherit this draft');
    await select(timer);
    assert(editor().value === typed, 'Switching timers must preserve the draft');
    await click('Stop & record');
    await until(() => document.querySelector('.timer-panel').textContent.includes('Save the Entry note draft'), 'Dirty draft must block Stop');
    assert((await api(`/timers/${timer.id}`)).revision === original.revision, 'Dirty note did not permit Stop preparation');
    await click('Save', summary.parentElement);
    const updated = await until(async () => { const t = await api(`/timers/${timer.id}`); return t.notes === typed && t; }, 'Note was not saved');
    const segment = updated.segments.find(s => s.id === original.manual_pause_note_segment_id);
    assert(segment?.notes === typed && segment.start_time === original.segments[0].start_time && segment.end_time === original.segments[0].end_time,
        'Saving paused note targets the same actual segment without moving time');
    await click('Stop & record');
    const dialog = await until(() => document.querySelector('.stop-review-dialog[open]'), 'Reviewed Stop did not open');
    await click('Save actual time', dialog);
    await until(() => !dialog.open, 'Stop was not acknowledged');
    const rows = (await api(`/agenda?start=${encodeURIComponent(original.running_start ?? segment.start_time)}&end=${encodeURIComponent(new Date().toISOString())}`))
        .items.filter(row => row.kind === 'recorded_work' && row.task_id === timer.task_id);
    assert(rows.length === 1 && rows[0].notes === typed, 'Exactly one tracked entry carries the saved note');
    assert((await api(`/api/tasks/${timer.task_id}`)).description === 'Distinct task description', 'Task description unchanged');
    assert((await api(`/timers/${other.id}`)).revision === other.revision, 'Other timer unchanged');
    return {entry:rows[0].id, note:rows[0].notes, viewport:innerWidth, narrow:matchMedia('(max-width: 44rem)').matches};
}
