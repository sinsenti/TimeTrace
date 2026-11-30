/* Folio owns one editable draft; range reads never replace that draft. */
const agendaPage = (() => {
    const get = id => document.getElementById(`agenda-${id}`);
    // Reuse the sole shared controller region, below the prominent current card.
    const unfinished = document.getElementById('multiple_timers');
    if (unfinished) get('unfinished').append(unfinished);
    get('help-open').addEventListener('click',()=>get('help').showModal());
    const date = get('date');
    const fields = ['task', 'tags', 'notes', 'start', 'end'];
    const values = () => ({...Object.fromEntries(fields.map(key => [key, get(key).value])), attach: Boolean(get('attach').checked)});
    const pad = (value, digits = 2) => String(value).padStart(digits, '0');
    const localDay = value => {
        const date = new Date(value);
        return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };
    const localInput = value => {
        const at = new Date(value);
        return `${localDay(at)}T${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
    };
    const localDayBounds = day => {
        const [year, month, dayOfMonth] = day.split('-').map(Number);
        const start = new Date(0);
        start.setFullYear(year, month - 1, dayOfMonth);
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        end.setHours(0, 0, 0, 0);
        return [start, end];
    };
    const time = value => value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'No end';
    const interval = (start, end) => [start, end].map(value => value ? new Date(value).toLocaleString() : 'No end').join(' — ');
    const kind = row => row.kind === 'scheduled_session' ? (row.is_virtual ? 'Projected schedule' : 'Scheduled session')
        : row.kind === 'recorded_work' ? 'Recorded work' : 'Uncertain legacy history';
    const taskTitle = row => row.task_id ? taskKnowledge.get(row.task_id)?.title || 'Task unavailable' : 'No task';
    const make = (tag, text, className) => {
        const el = document.createElement(tag);
        el.textContent = text;
        if (className) el.className = className;
        return el;
    };
    const clear = el => { el.textContent = ''; };
    let rows = [], owner = null, generation = 0, workCreatePending = false, unconfirmedWork = null;
    const entryParams = new URLSearchParams(window.location?.search || '');
    let requestedEntry = entryParams.get('entry');
    let activeDate = /^\d{4}-\d{2}-\d{2}$/.test(entryParams.get('date') || '')
        ? entryParams.get('date') : localDay(new Date());
    date.value = activeDate;

    let pins = null;
    try { pins = createWorkspacePins(localStorage); } catch (error) { get('pin-status').textContent = error.message; }
    const queryText = id => (get(id)?.value || '').trim().toLowerCase();
    async function startActivity(taskId) {
        await taskKnowledge.load(true);
        if (taskId && (taskKnowledge.state().status !== 'fresh' || !taskKnowledge.get(taskId))) {
            get('pin-status').textContent = 'Task unavailable or metadata stale. Refresh before starting.'; return;
        }
        const timerState = window.multipleTimers?.snapshot();
        if (!timerState?.fresh || timerState.pending || timerState.receipt) {
            get('pin-status').textContent = 'Refresh timer status or resolve its saved operation before starting.'; return;
        }
        // Repeat activities never inherit an old plan association, note or timestamp.
        await window.multipleTimers?.start({task_id:taskId || null});
    }
    let activityMode='all';
    function activityCard(task,start,disabled=false,launcherOwned=false){
        const item=make('article','', 'agenda-activity-card');item.append(make('strong',task.title||'Task unavailable'));
        const info=[task.parent_title,task.scheduled_state==='now'?'Scheduled now':task.scheduled_state==='soon'?'Scheduled within one hour':null,task.match_kind==='fuzzy'?'Close match':null].filter(Boolean).join(' · ');item.append(make('small',info));
        const actions=make('div','', 'activity-actions');const begin=make('button','Start');begin.type='button';begin.disabled=disabled;begin.dataset.workspaceStart='true';begin.dataset.metadataAvailable=String(!disabled);if(launcherOwned)begin.dataset.launcherOwnedStart='true';begin.addEventListener('click',start);
        const details=make('button','Task details');details.type='button';details.addEventListener('click',()=>{if(typeof openEditTaskModal==='function')void openEditTaskModal(task.id);});actions.append(begin,details);item.append(actions);return item;
    }
    function suggestionCards(){
        get('activities').hidden=activityMode!=='all';
        get('pins').hidden=activityMode!=='pinned';
        get('priority-control').hidden=activityMode!=='all';get('launcher').hidden=activityMode!=='all';
    }
    async function discovery() {
        const pinned = get('pins');
        clear(pinned);
        const fresh = taskKnowledge.state().status === 'fresh';
        for (const id of pins?.ids() || []) {
            const task = taskKnowledge.get(id);
            const item=activityCard(task||{id,title:'Task unavailable'},()=>startActivity(id),!fresh||!task);
            pinned.append(item);
        }
        if(window.agendaTaskLauncher){
            pinned.hidden=activityMode!=='pinned';const tag=queryText('filter-tag');
            if(window.agendaTaskLauncher.model.snapshot().tagFilter!==tag)void window.agendaTaskLauncher.model.tag(tag);
            suggestionCards(window.agendaTaskLauncher.model.snapshot());return;
        }
    }

    function ledger() {
        const root = get('ledger');
        const focused = document.activeElement?.dataset?.agendaRow;
        clear(root);
        const search = queryText('search'), tag = queryText('filter-tag'), note = queryText('filter-note');
        const visible = rows.filter(row => workspaceHistoryMatches(row,taskTitle(row),{title:search,tag,note}));
        const parents = new Map();
        for (const group of groupWorkspaceHistory(visible)) {
            const details = make('details', '');
            details.append(make('summary', `${group.day} · ${group.taskId ? taskTitle(group.rows[0]) : 'Unassigned work'} · ${group.kind === 'recorded_work' ? 'Recorded work' : 'Uncertain legacy'} · ${group.rows.length} interval(s)`));
            root.append(details);
            for (const row of group.rows) parents.set(row.id, details);
        }
        for (const row of visible) {
            const button = make('button', '', 'agenda-entry');
            button.type = 'button';
            button.dataset.agendaRow = row.id;
            button.setAttribute('aria-pressed', String(row.id === owner?.row?.id));
            const times = make('span', time(row.start_time), 'agenda-time');
            times.appendChild(make('span', time(row.end_time)));
            const label = make('span', '');
            label.appendChild(make('span', kind(row), 'agenda-type'));
            label.appendChild(make('span', taskTitle(row), 'agenda-name'));
            button.appendChild(times);
            button.appendChild(label);
            button.addEventListener('click', async () => {
                if (await switchAllowed()) open(row, true);
            });
            (parents.get(row.id) || root).appendChild(button);
            if (row.kind !== 'scheduled_session') {
                const metadata = make('p', `${interval(row.start_time,row.end_time)} · ${row.provenance || 'Uncertain legacy provenance'} · ${row.notes || 'No entry note'}`);
                parents.get(row.id).append(metadata);
                if (row.correction_lineage) {
                    const original=row.correction_lineage.rating_source_work_id;
                    const label=make('p',original===row.id ? 'Corrected original: ratings remain on this identity.' : `Part of corrected original ${original}; not an independently entered score.`);
                    const ratings=make('a','View original rating inputs (read only)');
                    ratings.href=`/rating-entries?target_type=session&target_id=${encodeURIComponent(original)}`; ratings.target='_blank'; ratings.rel='noopener';
                    label.append(ratings); parents.get(row.id).append(label);
                }
                if (row.kind === 'recorded_work') {
                    const adjust=make('button','Adjust saved actual time','history-entry-action history-entry-adjust'); adjust.type='button';
                    adjust.addEventListener('click',()=>window.openTimeCorrection({row}));
                    parents.get(row.id).append(adjust);
                }
                const again = make('button', 'Start again', 'history-entry-action history-entry-repeat'); again.type = 'button';
                again.disabled = Boolean(row.task_id && (taskKnowledge.state().status !== 'fresh' || !taskKnowledge.get(row.task_id)));
                again.dataset.workspaceStart = 'true'; again.dataset.metadataAvailable = String(!again.disabled);
                const timerState = window.multipleTimers?.snapshot(); again.disabled ||= !timerState?.fresh || timerState.pending || Boolean(timerState.receipt);
                again.addEventListener('click', () => startActivity(row.task_id)); parents.get(row.id).append(again);
            }
            if (focused === row.id) button.focus();
        }
    }

    function updateTaskOptions() {
        const select = get('task');
        const selected = select.value;
        clear(select);
        const empty = make('option', 'No task');
        empty.value = '';
        select.appendChild(empty);
        for (const task of taskKnowledge.values()) {
            const option = make('option', task.title);
            option.value = task.id;
            select.appendChild(option);
        }
        if (selected && !taskKnowledge.get(selected)) {
            const option = make('option', 'Task unavailable');
            option.value = selected;
            select.appendChild(option);
        }
        select.value = selected;
    }

    let progress = null;
    function showProgress() {
        const root = get('progress');
        clear(root);
        if (!progress) return;
        renderWorkSummary(root,progress,owner?.row?.kind==='scheduled_session'?owner.row.id:null);
    }

    async function refresh() {
        const read = ++generation;
        const [start, end] = localDayBounds(activeDate);
        const query = new URLSearchParams({ start: start.toISOString(), end: end.toISOString() });
        get('status').textContent = 'Loading agenda…';
        const [range] = await Promise.allSettled([api.get(`/agenda?${query}`), taskKnowledge.load(true)]);
        if (read !== generation) return;
        const rangeFailed = range.status === 'rejected' || !Array.isArray(range.value?.items);
        if (!rangeFailed) rows = range.value.items;
        if (!rangeFailed && requestedEntry && !owner) {
            const row = rows.find(row => row.id === requestedEntry);
            requestedEntry = null;
            if (row) open(row);
        }
        syncPreviewLink();
        ledger(); discovery();
        const taskFailed = taskKnowledge.state().failed;
        get('retry').hidden = !rangeFailed && !taskFailed && !unconfirmedWork;
        get('status').textContent = rangeFailed ? 'Could not refresh the day. Showing last known entries, if any.'
            : taskFailed ? 'Could not load tasks. Refresh to retry.'
            : rows.length ? '' : 'No scheduled sessions, recorded work, or legacy entries for this day.';
        try {
            const params = new URLSearchParams({start_date: activeDate, end_date: activeDate});
            for (const row of rows) if (row.kind === 'scheduled_session') params.append('plan_ids', row.id);
            const data = await api.get(`/recorded-work-progress?${params}`);
            if (read !== generation) return;
            progress = data?.recorded_task_time ? data : null;
            showProgress();
        } catch {
            if (read !== generation) return;
            progress = null;
            clear(get('progress'));
            get('progress').appendChild(make('p', 'Recorded-work progress unavailable. Refresh reads only.'));
            get('retry').hidden = false;
        }
        if (owner?.refreshSavedWorkNote) void owner.refreshSavedWorkNote();
        if (unconfirmedWork) {
            if (!rangeFailed && unconfirmedWork.day === activeDate) unconfirmedWork.checked = true;
            get('status').textContent += ` A recording was not confirmed. Check the ledger for ${unconfirmedWork.day} before recording another entry.`;
        }
    }

    function details(row) {
        const active=Boolean(row||owner);get('inspector-panel').hidden=!active;get('columns').classList.toggle('has-inspector',active);
        const root = get('detail');
        clear(root);
        const add = (label, text) => { root.appendChild(make('dt', label)); root.appendChild(make('dd', text)); };
        get('kind').textContent = row ? kind(row) : owner ? 'New scheduled session' : 'Inspector';
        get('inspector-title').textContent = row ? taskTitle(row) : owner ? 'Make room for a task.' : 'Select a ledger entry';
        if (!row) return;
        if (row.kind === 'scheduled_session') {
            add(row.is_virtual ? 'Original plan (provisional)' : 'Original plan', interval(row.original_start, row.original_end));
            add('Current schedule', interval(row.start_time, row.end_time));
            const start = make('button', 'Start working', 'inspector-primary');
            start.type = 'button';
            start.disabled = !row.task_id;
            if (!row.task_id) start.title = 'Assign a task before linking a plan timer. Unassigned timers are available above.';
            start.addEventListener('click', async () => {
                const capturedOwner = owner;
                if (!window.multipleTimers || capturedOwner?.pending || capturedOwner?.removalPending) return;
                start.disabled = true;
                const payload = {task_id:row.task_id, tags:row.tags || '', notes:row.notes || '', scheduled_session_id:row.id};
                if (row.is_virtual) payload.expected_projection_revision = row.projection_revision;
                else payload.expected_plan_revision = row.revision;
                try {
                    const acknowledged = await window.multipleTimers.start(payload);
                    // The authoritative timer-mutated event already adopted this ACK's
                    // identity/revision. Never rebuild from the pre-capture row or a mutable
                    // global lastResult after status refresh; either may belong to older intent.
                    if (acknowledged && owner === capturedOwner) await refresh();
                } finally { if (start.isConnected) start.disabled = false; }
            });
            root.appendChild(start);
            const extend = make('button', 'Extend current schedule', 'inspector-secondary');
            extend.type = 'button';
            extend.addEventListener('click', () => showExtension(row));
            root.appendChild(extend);
            const capturedDraft = owner;
            window.planRemoval?.mount(root, row, {
                api,
                available: async () => owner === capturedDraft && !owner?.pending && !owner?.extensionPending && !owner?.removalPending && await switchAllowed(),
                lock: pending => { if (owner === capturedDraft) { owner.removalPending = pending; controls(); } },
                ack: async result => {
                    generation++;
                    if (owner === capturedDraft) {
                        if (['delete_everything','remove_schedule'].includes(result.action)) open(null);
                        else open({...row, ...result.plan}); // Adopt fixed ACK before any refresh read.
                    }
                    await refresh();
                },
            });
        } else {
            add('Interval', interval(row.start_time, row.end_time));
            if (row.kind === 'recorded_work') {
                add('Provenance', row.provenance || 'Not specified');
                const captured = owner;
                const label = make('label', 'Entry note (not task description)');
                const input = make('textarea', ''); input.value = row.notes || ''; label.append(input);
                const save = make('button', 'Save entry note'); save.type = 'button'; save.disabled = true;
                const retry = make('button', 'Retry note refresh'); retry.type = 'button'; retry.hidden = true;
                const status = make('p', ''); status.setAttribute('role','status');
                let exportRevision = row.revision;
                const editor = createWorkNoteEditor({api,row,refresh:()=>refresh(),isDirty:()=>Boolean(captured.noteDirty||captured.removalPending||captured.removalBlocked||document.activeElement===input),onState(state) {
                    if (state.ackRevision && state.ackRevision !== exportRevision) {
                        exportRevision = state.ackRevision;
                        window.dispatchEvent(new CustomEvent('timetrace:history-mutated', {detail:{}}));
                    }
                    if (owner !== captured) return;
                    if(!captured.noteDirty&&!state.pending)input.value=state.saved.notes||'';
                    captured.notePending = state.pending;
                    captured.noteDirty = input.value !== (state.saved.notes || '');
                    save.disabled = state.pending || state.blocked || !captured.noteDirty;
                    status.textContent = state.message;
                    retry.hidden = !state.blocked && !state.refreshFailed;
                    if (state.saved.revision !== row.revision) captured.row = state.saved;
                }});
                captured.invalidateWorkNote = reason => editor.invalidate(reason);
                captured.refreshSavedWorkNote=()=>editor.readSaved();void editor.readSaved();
                input.addEventListener('blur',()=>void editor.readSaved());
                input.addEventListener('input',()=> { captured.noteDirty = input.value !== (editor.state().saved.notes || ''); save.disabled = editor.state().pending || editor.state().blocked || !captured.noteDirty; });
                save.addEventListener('click',()=>editor.save(input.value)); retry.addEventListener('click',editor.retry);
                const noteEditor=make('div','');noteEditor.className='saved-work-note';noteEditor.append(label,save,retry,status);root.append(noteEditor);
                const remove=make('button','Delete entry'),check=make('button','Check deletion'),removalStatus=make('p','');remove.type=check.type='button';check.hidden=true;remove.className='recorded-work-delete';removalStatus.setAttribute('role','status');let removal=null;
                async function removed(){
                    if(!removal.state().deleted)return;
                    if(owner===captured)open(null);
                    window.dispatchEvent(new CustomEvent('timetrace:history-mutated',{detail:{}}));
                    window.dispatchEvent(new CustomEvent('timetrace:work-mutated',{detail:{}}));
                    await refresh();
                }
                remove.addEventListener('click',async()=>{
                    if(owner!==captured||captured.notePending||captured.removalPending)return;
                    if(captured.noteDirty){removalStatus.textContent='Save or discard your note edits before deleting this entry.';return;}
                    const target = captured.row;
                    if(!await window.appDialogs.confirm({title:"Delete recorded entry?", message:`${taskTitle(target)}\n${interval(target.start_time,target.end_time)}\nIts note and attached ratings will be removed. The task, plans and other entries stay unchanged. This cannot be undone.`, confirmLabel:"Delete entry", danger:true}))return;
                    if(owner!==captured || captured.row!==target || captured.noteDirty || captured.notePending || captured.removalPending || captured.removalBlocked)return;
                    removal ||= createWorkEntryRemoval({api,row:captured.row,onState(state){
                        if(owner!==captured)return;captured.removalPending=state.pending;captured.removalBlocked=state.blocked;input.readOnly=state.pending||state.blocked||state.deleted;save.disabled=state.pending||state.blocked||state.deleted||editor.state().blocked||!captured.noteDirty;remove.disabled=state.pending||state.blocked||state.deleted;remove.textContent=state.pending?(state.blocked?'Checking…':'Deleting…'):'Delete entry';check.hidden=!state.blocked||state.deleted;check.disabled=state.pending;removalStatus.textContent=state.message;
                    }});
                    await removal.remove();await removed();
                });
                check.addEventListener('click',async()=>{await removal.read();await removed();});root.append(remove,check,removalStatus);
            }
            else add('Basis', 'Legacy meaning is uncertain. Not included in plan-versus-record comparisons.');
        }
        const calendarLink = make('a', 'Open this day in Calendar', 'inspector-calendar-link');
        calendarLink.href = `/dashboard?${new URLSearchParams({date:localDay(row.start_time), view:'timeGridDay',
            ...(row.task_id ? {task:row.task_id} : {})})}`;
        root.appendChild(calendarLink);
        add('Tags', row.tags || 'None');
        if(row.kind!=='recorded_work')add('Notes', row.notes || 'None');
    }

    function showExtension(plan) {
        if (owner?.pending || owner?.removalPending || owner?.extensionPending) return;
        const root = get('extension');
        clear(root);
        const end = make('input', '');
        end.type = 'datetime-local'; end.step = '1';
        end.value = localInput(new Date(Math.max(Date.now(), Date.parse(plan.end_time) + 60000)));
        end.setAttribute('aria-label', 'Proposed current scheduled end');
        const status = make('p', 'Choose an end, then preview the current interval. Original plan and recorded work stay unchanged.');
        status.setAttribute('role', 'status');
        const preview = make('button', 'Preview extension'); preview.type = 'button';
        const apply = make('button', 'Apply extension'); apply.type = 'button'; apply.hidden = true;
        const retry = make('button', 'Check result / refresh only'); retry.type = 'button'; retry.hidden = true;
        const captured = owner;
        const action = createPlanExtensionAction({api,
            acknowledge(saved) {
                if (owner === captured) { owner.row = saved; details(saved); controls(); }
                rows = rows.filter(item => item.id !== plan.id && item.id !== saved.id);
                rows.push(saved); ledger();
            },
            async refresh() {
                // Reread both comparison bases together via the existing shared-snapshot endpoint.
                await agendaPage.refresh();
                if (!get('retry').hidden) throw Error('Refresh incomplete');
            },
            onState(state) {
                if (owner === captured) {
                    owner.extensionPending = state.pending || state.phase === 'uncertain';
                    if (state.phase === 'stale') owner.blocked = true;
                    controls();
                }
                apply.hidden = state.phase !== 'preview'; apply.disabled = state.pending;
                preview.disabled = state.pending || ['uncertain', 'stale', 'acknowledged', 'refresh_failed', 'complete'].includes(state.phase);
                end.disabled = state.pending || state.phase !== 'idle';
                retry.hidden = !['uncertain', 'refresh_failed', 'acknowledged'].includes(state.phase);
                retry.disabled = state.pending;
                const messages = {
                    preview:`Proposed CURRENT interval: ${interval(plan.start_time, state.end)}. Apply is consent; other plans, timers and work stay unchanged.`,
                    stale:'Schedule changed. Attempted extension is retained above; review saved schedule, then explicitly open a new extension.',
                    uncertain:'Apply not confirmed. Check the operation result; this control never repeats the write.',
                    refresh_failed:'Extension saved; refresh failed. Retry reads only.',
                    complete:'Current schedule extended. Original plan and recorded work unchanged.',
                };
                status.textContent = messages[state.phase] || state.error || 'Saving extension…';
            }});
        preview.addEventListener('click', () => { try { action.preview(plan, end.value); } catch (err) { status.textContent = err.message; } });
        apply.addEventListener('click', action.apply);
        retry.addEventListener('click', action.recover);
        root.append(end, preview, status, apply, retry);
    }

    window.addEventListener('extend-selected-plan', async event => {
        const id = event.detail?.planId;
        if (!id || !await switchAllowed()) return;
        const draft = owner, day = activeDate, read = ++generation, input = JSON.stringify(values());
        const stillCurrent = () => owner === draft && activeDate === day && generation === read &&
            JSON.stringify(values()) === input && !owner?.pending && !owner?.extensionPending && !owner?.removalPending;
        try {
            const plan = await api.get(`/scheduled-sessions/${encodeURIComponent(id)}`);
            if (!stillCurrent()) return;
            open(plan, true); showExtension(plan);
        } catch (err) {
            if (stillCurrent()) get('edit-status').textContent = `Could not read selected timer's plan: ${err.message}`;
        }
    });

    function planCreateHold() {
        try { return planCreateSafety.read(); }
        catch (_) { return {broken:true}; } // Fail closed for plan creates only.
    }
    let displayedHold;
    function showPlanCreateHold(hold = planCreateHold()) {
        const root = get('plan-create-hold');
        const pending = planCreateSafety.pending();
        const identity = pending ? true : hold ? hold.raw ?? false : null;
        if (displayedHold === identity) return;
        displayedHold = identity;
        clear(root);
        root.hidden = !(pending || hold);
        get('new').setAttribute('aria-disabled', String(pending || Boolean(hold)));
        if (root.hidden) return;
        const status = make('p', '');
        status.setAttribute('role', 'status');
        root.append(status);
        if (pending) {
            status.textContent = 'Saving plan…';
            return;
        }
        if (hold.broken) {
            status.textContent = 'Plan-create safety storage is unavailable or unreadable. No new plan can be saved.';
            return;
        }
        const {start_time, end_time} = hold.intent;
        const day = localDay(start_time);
        status.textContent = `An earlier plan save was not confirmed. Check the day for ${interval(start_time, end_time)}.`;
        const check = make('button', 'Check scheduled day (read only)');
        const reset = make('button', 'Close and allow a new plan, not a retry');
        check.type = reset.type = 'button';
        reset.hidden = true;
        const matches = make('ul', '');
        matches.hidden = true;
        const link = make('a', 'Verify in React Agenda');
        link.href = `/agenda-preview?${new URLSearchParams({date:day})}`;
        check.addEventListener('click', async () => {
            if (check.disabled || planCreateSafety.pending(hold)) return;
            check.disabled = true;
            reset.hidden = matches.hidden = true;
            clear(matches);
            status.textContent = 'Checking the scheduled day…';
            try {
                const [start, end] = localDayBounds(day);
                const query = new URLSearchParams({start:start.toISOString(), end:end.toISOString()});
                const agenda = await api.request(`/agenda?${query}`, {method:'GET', cache:'no-store'});
                const possible = planCreateSafety.possibleMatches(agenda.items, hold);
                status.textContent = planCreateSafety.verificationMessage(possible);
                for (const row of possible) matches.append(make('li', `${row.id} · ${interval(row.start_time, row.end_time)}${row.notes ? ` · ${row.notes}` : ''}`));
                matches.hidden = !possible.length;
                reset.hidden = false;
            } catch (_) { status.textContent = 'Could not check the day. No write was sent.'; }
            finally { check.disabled = false; }
        });
        reset.addEventListener('click', () => {
            if (reset.hidden || check.disabled || planCreateSafety.pending(hold)) return;
            try { planCreateSafety.clear(hold); }
            catch (_) { status.textContent = 'Could not clear this safety hold.'; return; }
            showPlanCreateHold(); controls();
            get('new').focus();
        });
        root.append(check, link, matches, reset);
    }
    window.addEventListener('pageshow', () => { showPlanCreateHold(); controls(); });

    const saveUnavailable = () => Boolean(owner?.pending || owner?.extensionPending || owner?.removalPending || owner?.blocked || owner?.row?.kind === 'recorded_work' ||
        (!owner?.row && (owner?.work ? workCreatePending || unconfirmedWork : planCreateSafety.pending() || planCreateHold())));

    function syncPreviewLink() {
        const link = get('preview-link');
        if (!link) return;
        const query = new URLSearchParams({date: activeDate});
        const entry = owner?.row?.id || requestedEntry;
        const timer = window.multipleTimers ? window.multipleTimers.snapshot().selectedTimerId : entryParams.get('timer');
        if (entry) query.set('entry', entry);
        if (timer) query.set('timer', timer);
        const href = `/agenda-preview?${query}`;
        if (link.getAttribute('href') !== href) link.setAttribute('href', href);
    }
    syncPreviewLink();
    window.addEventListener('timetrace:timer-state', syncPreviewLink);

    function controls() {
        syncPreviewLink();
        const row = owner?.row;
        get('form').hidden = !owner || Boolean(row && row.kind !== 'scheduled_session' && !owner.retainedWorkDraft);
        get('attachment').hidden = !owner?.work || !owner?.context;
        get('attach').disabled = Boolean(row || owner?.pending);
        for (const field of fields) get(field).disabled = Boolean(owner?.retainedWorkDraft || owner?.extensionPending || owner?.removalPending);
        get('cancel').disabled = Boolean(owner?.extensionPending || owner?.removalPending);
        if (get('notes-label')) get('notes-label').textContent = owner?.work ? 'Entry note' : 'Plan notes';
        get('metadata').hidden = Boolean(row);
        get('metadata').disabled = Boolean(row || owner?.pending);
        get('save').textContent = owner?.work ? 'Save recorded work' : row ? 'Save current schedule' : 'Add to schedule';
        // Keep the focused submitter in place while the write or conflict read is unsettled.
        get('save').setAttribute('aria-disabled', String(saveUnavailable()));
        get('review').hidden = !(row || owner?.context) || !owner?.blocked;
        get('use-latest').hidden = !owner?.latest || owner?.work;
    }

    function open(row, focus = false, create = false, work = false, context = null) {
        owner = row || create ? { row, pending: false, blocked: false, work, context } : null;
        if (owner) {
            const initial = {
                task: row?.task_id || context?.task_id || '', tags: row?.tags || '', notes: row?.notes || '',
                start: row ? localInput(row.start_time) : `${activeDate}T09:00`,
                end: row?.end_time ? localInput(row.end_time) : `${activeDate}T10:00`,
            };
            for (const key of fields) get(key).value = initial[key];
            get('attach').checked = false;
            owner.baseline = values();
        }
        clear(get('extension'));
        details(row);
        showProgress();
        get('edit-status').textContent = work ? 'Record actual past work. Plan context does not attach work unless explicitly checked.' : create ? 'Scheduling time does not record work.' : '';
        if (work) { get('kind').textContent = 'New manual recorded work'; get('inspector-title').textContent = 'Record what you did.'; }
        clear(get('latest'));
        controls();
        ledger();
        if (focus) get('inspector-title').focus();
    }

    let switchIntent = 0;
    async function switchAllowed() {
        if (owner?.removalPending || owner?.extensionPending || owner?.notePending) return false;
        const dirty = owner && !get('form').hidden && JSON.stringify(values()) !== JSON.stringify(owner.baseline);
        const intent = ++switchIntent, captured = owner, before = JSON.stringify(values());
        if (!(dirty || owner?.noteDirty)) return true;
        const approved = await window.appDialogs.confirm({title:'Leave entry edits?', message:'Leave these unsaved entry edits?', confirmLabel:'Discard changes', danger:true});
        return approved && intent === switchIntent && owner === captured && JSON.stringify(values()) === before &&
            !owner?.pending && !owner?.notePending && !owner?.removalPending && !owner?.extensionPending;
    }

    async function review() {
        const draft = owner;
        if (!(draft?.row || draft?.context) || draft.reviewing) return;
        draft.reviewing = true;
        try {
            const latest = await api.get(`/scheduled-sessions/${encodeURIComponent((draft.row || draft.context).id)}`);
            if (draft !== owner) return;
            draft.latest = latest;
            get('latest').textContent = `Latest saved schedule: ${interval(latest.start_time, latest.end_time)}. Your input is unchanged.${draft.work ? ' Start an explicit new work entry after review; this write is not replayed.' : ''}`;
        } catch (err) {
            if (draft === owner) get('latest').textContent = `Could not read this schedule: ${err.message}. Refresh the ledger to inspect the day.`;
        } finally {
            draft.reviewing = false;
            if (draft === owner) controls();
        }
    }

    async function save(event) {
        event.preventDefault();
        const draft = owner;
        if (!draft || get('form').hidden) return;
        if (!draft.row && !draft.work && (planCreateSafety.pending() || planCreateHold())) { showPlanCreateHold(); controls(); return; }
        if (saveUnavailable()) return;
        const submitted = values();
        const row = draft.row;
        const endpoint = (key, stored) => row && submitted[key] === draft.baseline[key] ? row[stored] : new Date(submitted[key]).toISOString();
        let payload;
        try {
            payload = { start_time: endpoint('start', 'start_time'), end_time: endpoint('end', 'end_time') };
            if (new Date(payload.end_time) <= new Date(payload.start_time)) throw Error();
        } catch {
            get('edit-status').textContent = 'Choose valid times with End after Start.';
            return;
        }
        if (!row) Object.assign(payload, { task_id: submitted.task || null, tags: submitted.tags, notes: submitted.notes });
        if (draft.work && submitted.attach && draft.context) {
            payload.scheduled_session_id = draft.context.id;
            if (draft.context.is_virtual) payload.expected_projection_revision = draft.context.projection_revision;
            else payload.expected_plan_revision = draft.context.revision;
        }
        let attempt = null;
        if (!row && !draft.work) {
            try { attempt = planCreateSafety.begin(payload); }
            catch {
                showPlanCreateHold(); controls();
                get('edit-status').textContent = 'Could not save the safety hold. No plan was sent.';
                return;
            }
        }
        draft.pending = true;
        if (draft.work && !row) workCreatePending = true;
        if (attempt) showPlanCreateHold();
        controls();
        get('edit-status').textContent = 'Saving entry…';
        let saved, clearFailed = false;
        const clearAttempt = () => {
            try { planCreateSafety.clear(attempt); }
            catch { clearFailed = true; }
            showPlanCreateHold();
        };
        try {
            try {
                saved = draft.work ? await api.saveRecordedWork(payload) : await api.saveScheduledSession(row, payload);
                if (attempt && !planCreateSafety.acknowledges(saved, attempt)) throw Error('Missing plan acknowledgement.');
            } finally {
                if (attempt) planCreateSafety.settle(attempt);
            }
        } catch (err) {
            const uncertain = attempt ? !planCreateSafety.rejected(err.status) : !err.status || err.status >= 500;
            if (attempt && !uncertain) clearAttempt();
            if (attempt && uncertain) showPlanCreateHold();
            draft.blocked = uncertain || err.status === 409;
            if (uncertain && draft.work && !row) unconfirmedWork = { day: localDay(payload.start_time), checked: false };
            if (draft === owner) {
                get('edit-status').textContent = uncertain ? (attempt
                    ? 'Save not confirmed. Check the scheduled day before starting a new plan; this write will not be repeated.'
                    : 'Save not confirmed. Check the saved entry or refresh the ledger; do not repeat this write.')
                    : err.status === 409 ? 'Plan association or schedule changed on the server. Review saved times before editing again.' : err.message;
                if (clearFailed) get('edit-status').textContent += ' The plan-create safety hold could not be cleared.';
                if (draft.blocked && (row || draft.context)) void review();
            }
            if (draft.blocked) void refresh();
            return;
        } finally {
            draft.pending = false;
            if (draft.work && !row) workCreatePending = false;
            controls();
        }
        if (attempt) clearAttempt();
        window.dispatchEvent(new CustomEvent('timetrace:history-mutated', {detail:{}}));
        generation++; // Any pre-acknowledgement range response is obsolete.
        rows = rows.filter(item => item.id !== (row?.id || saved.id));
        const [dayStart, dayEnd] = localDayBounds(activeDate);
        if (new Date(saved.start_time) < dayEnd && new Date(saved.end_time) > dayStart) {
            rows.push(saved);
            rows.sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time) || a.id.localeCompare(b.id));
        }
        if (draft === owner) {
            draft.retainedWorkDraft = draft.work && JSON.stringify(values()) !== JSON.stringify(submitted);
            draft.row = saved;
            // Retain later endpoint typing; task/tags/notes are create-only, so preserve any
            // unsent metadata by preventing metadata edits while POST is in flight.
            draft.baseline = submitted;
            details(saved);
            controls();
            get('edit-status').textContent = draft.work ? 'Recorded work saved.' : 'Schedule saved.';
            if (clearFailed) get('edit-status').textContent += ' Its safety hold could not be cleared.';
            if (draft.retainedWorkDraft) get('edit-status').textContent += ' Later input is retained read-only, not saved. Start an explicit new entry to record more work.';
            for (const warning of saved.warnings || []) get('edit-status').textContent += ` Same-task overlap: ${warning.overlap_seconds} seconds with records ${warning.record_ids.join(', ')}. Both raw entries retained.`;
        }
        ledger();
        await refresh();
    }

    date.addEventListener('change', async () => {
        const target = date.value;
        if (!target || !await switchAllowed()) { if (date.value === target) date.value = activeDate; return; }
        if (date.value !== target) return;
        activeDate = target;
        rows = [];
        open(null);
        void refresh();
    });
    get('new').addEventListener('click', async () => {
        if (planCreateSafety.pending() || planCreateHold()) { showPlanCreateHold(); return; }
        if (!await switchAllowed()) return;
        if (planCreateSafety.pending() || planCreateHold()) { showPlanCreateHold(); return; }
        open(null, true, true);
    });
    get('record').addEventListener('click', async () => {
        if (!await switchAllowed()) return;
        if (unconfirmedWork) {
            const captured = unconfirmedWork;
            if (!captured.checked || !await window.appDialogs.confirm({title:'New work entry?', message:'Inspect the ledger first. Start an explicitly new work entry, not a retry?'})) return;
            if (unconfirmedWork !== captured || workCreatePending) return;
            unconfirmedWork = null;
        }
        const context = owner?.row?.kind === 'scheduled_session' ? owner.row : null;
        open(null, true, true, true, context);
    });
    get('retry').addEventListener('click', refresh);
    get('review').addEventListener('click', review);
    get('use-latest').addEventListener('click', async () => {
        const captured = owner, latest = owner?.latest;
        if (latest && await switchAllowed() && owner === captured && owner.latest === latest) open(latest);
    });
    get('cancel').addEventListener('click', () => {
        if (!owner?.blocked) open(owner?.row || null);
        else open(null);
    });
    get('form').addEventListener('submit', save);
    window.addEventListener('beforeunload', event => {
        if (workCreatePending || planCreateSafety.pending() || owner?.pending ||
            (owner && !get('form').hidden && JSON.stringify(values()) !== JSON.stringify(owner.baseline))) {
            event.preventDefault();
            event.returnValue = '';
        }
    });
    function refreshTaskLabels() {
        updateTaskOptions();
        if (owner?.row) get('inspector-title').textContent = taskTitle(owner.row);
        ledger(); void discovery();
    }

    window.addEventListener('timetrace:plan-removal-acknowledged', event => {
        const result = event.detail;
        generation++;
        if (['remove_schedule','delete_everything'].includes(result.action)) {
            rows = rows.filter(row => row.id !== result.plan_id);
            if (owner?.row?.id === result.plan_id) open(null);
        } else if (result.plan) {
            rows = [...rows.filter(row => row.id !== result.plan.id),result.plan];
            if (owner?.row?.id === result.plan.id && !owner?.pending) {
                owner.latest = result.plan; owner.blocked = true; controls();
            }
        }
        void refresh();
    });
    window.addEventListener('timetrace:timer-mutated', event => {
        const result = event.detail;
        const finalPlans = result?.schedule?.parts || (result?.replacement?.plan ? [result.replacement.plan] : []);
        if (finalPlans.length) {
            generation++;
            for (const plan of finalPlans) {
                rows = [...rows.filter(row => row.id !== plan.id),plan];
                if (owner?.row?.id === plan.id) {
                    Object.assign(owner.row,plan);
                    owner.latest = plan; owner.blocked = true;
                    get('edit-status').textContent = 'Stop updated this schedule. Your input is retained; explicitly use saved times before another edit.';
                    controls();
                }
            }
        }
        if (result?.correction?.changed_work_ids?.includes(owner?.row?.id)) {
            owner.invalidateWorkNote?.(`Actual time changed. Your typing is retained, but this note snapshot is stale. Reopen the interval from refreshed history before writing. Affected start days (${result.correction.timezone || 'historical receipt context'}): ${result.correction.affected_local_dates.join(', ')}.`);
        }
        if (result?.captured_plan_id && owner?.row?.id === result.requested_scheduled_session_id) {
            owner.row = {...owner.row, id:result.captured_plan_id, is_virtual:false, revision:result.plan_revision};
            details(owner.row); controls();
        } else if (result?.plan_revision && owner?.row?.id === result.timer?.scheduled_session_id) {
            owner.row.revision = result.plan_revision;
        }
    });
    window.addEventListener('beforeunload', event => {
        if (!agendaPage.hasDraft() && !window.multipleTimers?.hasNoteDraft?.() && !window.multipleTimers?.hasFocusDraft?.()) return;
        event.preventDefault(); event.returnValue = '';
    });
    const readSelectedNote=()=>{if(document.visibilityState!=='hidden')void owner?.refreshSavedWorkNote?.();};
    window.addEventListener('focus',readSelectedNote);
    if(typeof setInterval==='function'){const notePoll=setInterval(readSelectedNote,30000);window.addEventListener('pagehide',()=>clearInterval(notePoll),{once:true});}
    get('filters-open')?.addEventListener('click',()=>get('filters').showModal());
    get('manage-pins')?.addEventListener('click',()=>window.openWorkspacePins?.());
    for(const tab of document.querySelectorAll('[data-activity-tab]'))tab.addEventListener('click',()=>{activityMode=tab.dataset.activityTab;for(const item of document.querySelectorAll('[data-activity-tab]'))item.setAttribute('aria-pressed',String(item===tab));void discovery();if(activityMode==='all')void window.agendaTaskLauncher?.model.focus();});
    window.addEventListener('timetrace:pins-changed',()=>{try{pins=createWorkspacePins(localStorage);get('pin-status').textContent='';}catch(error){get('pin-status').textContent=error.message;}void discovery();});
    document.addEventListener('DOMContentLoaded',async()=>{await window.multipleTimersReady;if(typeof mountTaskLauncher!=='function'||!window.multipleTimers)return;const root=document.getElementById('agenda-launcher');if(!root)return;window.agendaTaskLauncher=mountTaskLauncher(root,window.multipleTimers,{input:get('activity-filter'),filterOnly:true,view:'priority',prioritySelect:get('priority'),resultsRoot:get('activities'),onDetails:id=>{if(typeof openEditTaskModal==='function')void openEditTaskModal(id);},onSuggestions:suggestionCards});void window.agendaTaskLauncher.model.refresh();void discovery();});
    void refresh();
    get('search').addEventListener('input',ledger);
    for (const id of ['filter-tag','filter-note']) get(id).addEventListener('input', () => { discovery(); ledger(); });
    return { refresh, refreshTaskLabels,
        correctionConflicts: ids => Boolean(owner && ids.includes(owner.row?.id) && (owner.noteDirty || owner.notePending || owner.pending || (!get('form').hidden && JSON.stringify(values()) !== JSON.stringify(owner.baseline)))),
        hasDraft: () => Boolean(owner && (!get('form').hidden && JSON.stringify(values()) !== JSON.stringify(owner.baseline) || owner.pending || owner.extensionPending || owner.removalPending || owner.noteDirty || owner.notePending))
    };
})();
