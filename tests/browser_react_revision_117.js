// Manual Orca eval against the real loopback daemon (see docs/react-web-preview.md).
const revisionFixture = async () => {
    const api = async (path, body, method = 'POST') => {
        const response = await fetch(path, body === undefined ? {} : {method, headers:{'content-type':'application/json'}, body:JSON.stringify(body)});
        if (!response.ok) throw Error(`${path} ${response.status}: ${await response.text()}`);
        return response.status === 204 ? null : response.json();
    };
    if (location.origin !== 'http://127.0.0.1:18237' || !(await api('/health')).db_file.match(/\/tt-rev117\.[^/]+\/revision\.db$/)) throw Error('Not a disposable Revision daemon');
    const at = (time, day = '2000-10-29') => `${day}T${time}:00+01:00`;
    const interval = (start, end, day) => ({start_time:at(start, day), end_time:at(end, day)});
    const task = await api('/api/tasks', {title:'Revision linked task', requires_session_review:false});
    const plan = await api('/scheduled-sessions', {task_id:task.id, ...interval('09:00', '10:00')});
    const original = await api('/recorded-work', {task_id:task.id, scheduled_session_id:plan.id, expected_plan_revision:plan.revision,
        ...interval('09:00', '09:30'), notes:'Split work note', tags:'#focus #writing'});
    const legacy = await api('/sessions', {task_id:task.id, ...interval('11:00', '11:30'), notes:'Legacy editable note', tags:'#focus'});
    const adjacent = await api('/sessions', {start_time:'2000-10-28T20:30:00Z', end_time:'2000-10-28T23:30:00Z', notes:'Prior local day carry-in'});
    const lateUtc = await api('/sessions', {start_time:'2000-10-28T23:10:00Z', end_time:'2000-10-28T23:40:00Z', notes:'Local start after midnight'});
    const quality = await api('/rating-definitions', {name:'Session quality', target_type:'session'});
    const rating = await api('/rating-entries', {rating_definition_id:quality.id, target_type:'session', target_id:original.id, score:8});
    const dayScale = await api('/rating-definitions', {name:'Daily energy', target_type:'day', min_score:1, max_score:5, is_required:true});
    const second = await api('/rating-definitions', {name:'Daily focus', target_type:'day'});
    const taskScale = await api('/rating-definitions', {name:'Task learning', target_type:'task'});
    await api('/revision/day-review', {date_str:'2000-10-28', notes:'Prior saved notes', rating:2});
    await api('/rating-entries', {rating_definition_id:dayScale.id,target_type:'day',target_id:'2000-10-28',score:2});
    await api('/timers/correction-initialize', {operation_id:crypto.randomUUID()});
    const path = `/recorded-work/${original.id}/correction`;
    const preview = await api(`${path}-preview`, {target:{kind:'saved',work_id:original.id,expected_revision:original.revision},
        change:{kind:'exclude',start_utc:'2000-10-29T08:10:00Z',end_utc:'2000-10-29T08:15:00Z',timezone:'Europe/Warsaw',
            start_local_datetime:'2000-10-29T09:10:00',end_local_datetime:'2000-10-29T09:15:00',start_offset_seconds:3600,end_offset_seconds:3600}});
    const corrected = await api(path, {operation_id:crypto.randomUUID(),preview});
    const fixture = {task, plan, original, legacy, adjacent, lateUtc, quality, rating, dayScale, second, taskScale, fragment:corrected.correction.created_work_ids[0]};
    localStorage.setItem('revision-117-fixture', JSON.stringify(fixture));
    return fixture;
};

const revisionProbe = async (phase) => {
    const assert = (value, message) => { if (!value) throw Error(message); };
    const fixture = JSON.parse(localStorage.getItem('revision-117-fixture'));
    const api = async path => {
        const result = await fetch(path, {cache:'no-store'});
        if (!result.ok) throw Error(`${path}: ${result.status}`);
        return result.json();
    };
    const wait = async (get, message) => {
        for (let i = 0; i < 180; i++) {
            const value = get(); if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw Error(message);
    };
    const visible = node => Boolean(node?.getClientRects().length);
    const dialog = () => document.querySelector('dialog[open]:not(.app-dialog)');
    const button = (name, root = document) => [...root.querySelectorAll('button')].find(b => visible(b) && (b.getAttribute('aria-label') || b.textContent.trim()) === name);
    const click = async (name, root = document) => {
        const node = await wait(() => { const candidate = button(name, root || document); return candidate && !candidate.disabled && candidate; }, `Missing or disabled: ${name}`);
        node.focus(); node.click(); return node;
    };
    const fill = (field, value) => {
        assert(field, 'Missing editable field');
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, String(value));
        field.dispatchEvent(new Event('input', {bubbles:true})); field.dispatchEvent(new Event('change', {bubbles:true}));
    };
    const field = (label, root) => [...root.querySelectorAll('label')].find(row => row.textContent.trim().startsWith(label))?.querySelector('input, textarea');
    const links = root => Array.from(root.querySelectorAll('a'));
    const day = '2000-10-29', prior = '2000-10-28';
    if (phase === 'layout') {
        const main = await wait(() => document.querySelector('.revision-day:not([hidden])'), 'Main day');
        await wait(() => field('Notes', main), 'Main review initialized');
        const narrow = innerWidth === 390;
        const columns = getComputedStyle(main.querySelector('.revision-columns')).gridTemplateColumns.split(' ').length;
        assert(columns === (narrow ? 1 : 2), 'Day workspace editor and evidence did not reflow');
        assert(document.documentElement.scrollWidth === document.documentElement.clientWidth, 'Page overflows horizontally');
        const dayTab = document.querySelector('.revision-tabs a[aria-current="page"]');
        assert(dayTab?.textContent === 'Day workspace', 'Day tab lacks its selected state');
        const dayInput = document.querySelector('.revision-date input');
        assert(dayInput.value === new URL(location.href).searchParams.get('date'), 'Toolbar lost the exact selected date');
        dayInput.focus();
        assert(document.activeElement === dayInput && dayInput.getBoundingClientRect().height >= 44, 'Date field cannot take focus or is too small');
        if (document.documentElement.dataset.appearance === 'dark' && document.documentElement.dataset.theme === 'midnight') {
            const grade = main.querySelector('.revision-retrospective select[data-grade]');
            const inks = ['rgb(248, 113, 113)', 'rgb(251, 146, 60)', 'rgb(251, 191, 36)', 'rgb(163, 230, 53)', 'rgb(52, 211, 153)'];
            const style = getComputedStyle(grade);
            assert(style.backgroundColor === 'rgb(11, 12, 16)' && style.color === inks[Number(grade.dataset.grade) - 1], 'Midnight grade should use graded ink on a dark field');
        }
        const tasks = await click('Tasks', main);
        assert(tasks.getAttribute('aria-pressed') === 'true' && document.activeElement === tasks, 'Evidence group lost selection or focus');
        assert(!narrow || tasks.getBoundingClientRect().height >= 44, 'Evidence toggle is too small for touch');
        return { width: innerWidth, columns, day: dayInput.value };
    }
    if (phase === 'days') {
        const main = await wait(() => document.querySelector(`[aria-label="Day review ${day}"]`), 'Main day');
        await wait(() => field('Notes', main), 'Main review initialized');
        assert(main.textContent.includes('Local start after midnight') && !main.textContent.includes('Prior local day carry-in'), 'Daemon local start-day cohort');
        const expand = await wait(() => [...document.querySelectorAll('.revision-history button')].find(node => node.textContent.includes(prior)), 'History deep link opens the other-day list');
        expand.click();
        const other = await wait(() => document.querySelector(`[aria-label="Day review ${prior}"]`), 'Other day');
        await wait(() => field('Notes', other), 'History review initialized');
        fill(field('Notes', other), 'Not saved with the main day');
        fill(field('Daily energy', other), 1);
        fill(field('Notes', main), 'Synthetic main day saved');
        fill(field('Daily energy', main), 4);
        if (button('Dismiss Daily focus', main)) await click('Dismiss Daily focus', main);
        // Hold the saved day and first rating ACK; fail the second score once at the HTTP boundary.
        const nativeFetch = window.fetch;
        const writes = [];
        let reject = true;
        window.fetch = async (request, options) => {
            if (request instanceof Request && request.method === 'POST') {
                const path = new URL(request.url).pathname;
                if (path === '/revision/day-review' || path === '/rating-entries') {
                    const body = await request.clone().json(); writes.push(body);
                    if (body.rating_definition_id === fixture.second.id && reject) {
                        reject = false;
                        return new Response(JSON.stringify({detail:'Synthetic 503'}), { status:503, headers:{'content-type':'application/json'} });
                    }
                }
            }
            return nativeFetch(request, options);
        };
        try {
            await click('Save day review', main);
            await wait(() => main.textContent.includes('Ratings save incomplete'), 'Partial failure displayed');
            await click('Save day review', main);
            await wait(() => main.textContent.includes('Saved submitted values'), 'Retry success');
            assert(writes.length === 4 && writes[0].date_str === day && writes[1].target_id === day && writes[2].rating_definition_id === writes[3].rating_definition_id, 'Only unfinished write retried, exact date scope');
        } finally { window.fetch = nativeFetch; }
        const summary = await api(`/revision/day-summary?date_str=${day}`);
        assert(summary.day_review.notes === 'Synthetic main day saved' && summary.custom_ratings.some(row => row.rating_definition_id === fixture.dayScale.id && row.score === 4)
            && summary.custom_ratings.some(row => row.rating_definition_id === fixture.second.id && row.dismissed), 'Server date, fields and ratings match');
        assert((await api(`/revision/day-summary?date_str=${prior}`)).day_review.notes === 'Prior saved notes' && field('Notes', other).value === 'Not saved with the main day', 'Independent history draft not submitted');
        await click('Discard drafts', other); await click('Cancel', document.querySelector('dialog.app-dialog')); assert(field('Notes', other).value === 'Not saved with the main day', 'Cancel keeps independent draft');
        await click('Discard drafts', other); await click('Discard drafts', document.querySelector('dialog.app-dialog')); await wait(() => field('Notes', other).value === 'Prior saved notes', 'Discard reloads saved history');
        const byTag = [...main.querySelectorAll('.revision-breakdown')].find(node => node.textContent.includes('#writing'));
        byTag.click();
        await wait(() => {
            const calendar = new URL(links(main).find(node => node.textContent === 'Open in Calendar').href);
            return calendar.searchParams.get('tag') === '#writing' && calendar.searchParams.get('date') === day;
        }, 'Current filter and day handed off');
        assert(!main.textContent.includes('Local start after midnight'), 'Filter constrains just the evidence list');
        return {phase, submittedWrites:writes.length, date:day, summary:summary.total_hours};
    }
    if (phase === 'fragment') {
        const modal = await wait(dialog, 'Open exact entry dialog');
        await wait(() => modal.textContent.includes('Corrected fragment'), 'Fragment explained');
        assert(modal.textContent.includes(fixture.fragment) && modal.textContent.includes(fixture.original.id) && modal.textContent.includes('Session quality: 8') && modal.textContent.includes('Split work note'), 'Exact selected and rating owner identities remain separate');
        assert(modal.textContent.includes(fixture.plan.id) && !button('Save ratings', modal), 'Linked work and no fragment rating write');
        assert((await api(`/rating-entries?target_type=session&target_id=${fixture.fragment}`)).length === 0, 'No copied fragment rating');
        const link = links(modal).find(node => node.textContent === 'Current Revision with this interval');
        assert(new URL(link.href).searchParams.get('session') === fixture.fragment, 'Fallback retains exact fragment');
        const taskLink = links(modal).find(node => node.textContent === 'Open exact Task details (new tab)');
        taskLink.scrollIntoView({block:'center'});
        const box = taskLink.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        assert(box.height >= 44 && taskLink.contains(hit), 'Task details handoff has a contiguous pointer target');
        return {phase, href:link.href, width:innerWidth, scrollWidth:document.documentElement.scrollWidth};
    }
    if (phase === 'original') {
        const modal = await wait(dialog, 'Open original entry dialog');
        await wait(() => modal.textContent.includes('Corrected original') && field('Session quality', modal), 'Original review loaded');
        fill(field('Session quality', modal), 9); await click('Save ratings', modal);
        await wait(() => modal.textContent.includes('Saved submitted values'), 'Saved original rating');
        const rows = await api(`/rating-entries?target_type=session&target_id=${fixture.original.id}`);
        assert(rows.length === 1 && rows[0].id === fixture.rating.id && rows[0].score === 9, 'Edits keep exact original rating');
        assert((await api(`/rating-entries?target_type=session&target_id=${fixture.fragment}`)).length === 0, 'No fragment writes');
        return {phase, score:rows[0].score};
    }
    if (phase === 'legacy') {
        const modal = await wait(dialog, 'Legacy session dialog');
        await wait(() => field('Session notes', modal), 'Legacy session editor');
        fill(field('Session notes', modal), 'Legacy note revised');
        field('Exempt this session', modal).click();
        fill(field('Session quality', modal), 6);
        await click('Save session review', modal); await wait(() => modal.textContent.includes('Saved submitted values'), 'Legacy note and review saved');
        const saved = await api(`/sessions/${fixture.legacy.id}`);
        assert(saved.id === fixture.legacy.id && saved.notes === 'Legacy note revised' && saved.review_skipped, 'Notes and exemption persisted independently');
        await click('Reset review', modal); await click('Reset review', document.querySelector('dialog.app-dialog'));
        await wait(() => modal.textContent.includes('Review reset'), 'Reset completed');
        assert(!(await api(`/sessions/${fixture.legacy.id}`)).review_skipped && (await api(`/rating-entries?target_type=session&target_id=${fixture.legacy.id}`)).length === 0, 'Reset cleared rating and session exemption; task policy still applies');
        return {phase};
    }
    if (phase === 'scales') {
        const name = `Synthetic negative range ${crypto.randomUUID().slice(-8)}`;
        await click('New Rating Scale');
        const modal = await wait(dialog, 'Scale editor');
        fill(field('Rating Title', modal), name);
        fill(field('Minimum score', modal), -2); fill(field('Maximum score', modal), 0);
        await click('Save scale', modal); await wait(() => !dialog(), 'Create acknowledged');
        await click(`Edit ${name}`);
        const update = await wait(dialog, 'Scale edit');
        fill(field('Maximum score', update), 2);
        await click('Save scale', update); await wait(() => !dialog(), 'Update acknowledged');
        assert((await api('/rating-definitions')).some(row => row.name === name && row.min_score === -2 && row.max_score === 2), 'Updated scale readback');
        await click(`Edit ${name}`);
        const editing = await wait(dialog, 'Scale edit');
        await click('Delete scale…', editing); await click('Cancel', document.querySelector('dialog.app-dialog'));
        assert(dialog() === editing, 'Cancel keeps existing scale');
        await click('Delete scale…', editing); await click('Delete scale', document.querySelector('dialog.app-dialog'));
        await wait(() => !dialog(), 'Scale delete acknowledged');
        assert(!(await api('/rating-definitions')).some(row => row.name === name), 'Exact scale deleted');
        return {phase};
    }
    if (phase === 'task') {
        const section = await wait(() => document.querySelector('[aria-label="Task post-mortem"]'), 'Exact task inspector');
        await wait(() => field('What went well', section), 'Task fields loaded');
        assert(section.textContent.includes('Revision linked task') && section.textContent.includes('Split work note'), 'Task and linked work visible');
        const planBefore = await api(`/scheduled-sessions/${fixture.plan.id}`);
        fill(field('What went well', section), 'Synthetic task review');
        fill(field('Task learning', section), 7);
        await click('Save post-mortem', section); await wait(() => section.textContent.includes('Saved submitted values'), 'Task review saved');
        const saved = await api(`/api/tasks/${fixture.task.id}/stats`);
        assert(saved.task_review.what_went_well === 'Synthetic task review' && saved.task.status === fixture.task.status, 'Post-mortem does not change status');
        assert(saved.custom_ratings.some(row => row.rating_definition_id === fixture.taskScale.id && row.score === 7), 'Exact task rating read back');
        const planAfter = await api(`/scheduled-sessions/${fixture.plan.id}`);
        assert(planAfter.revision === planBefore.revision && planAfter.start_time === planBefore.start_time && planAfter.end_time === planBefore.end_time, 'Linked plan not mutated');
        return {phase};
    }
    throw Error('Unknown probe phase');
};
