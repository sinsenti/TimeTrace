/** Stop approvals use only server preview policies and the shared durable timer journal. */
async function mountStopReview({document, control, id, launcher = document.activeElement, returnFocus = () => null, timerLabel}) {
    const timer = control.snapshot().timers.find(t => t.id === id);
    if (!timer?.stop_review) return null;
    const previousFocus = launcher;
    const make = (tag, text) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node; };
    const dialog = make('dialog'); dialog.className = 'app-dialog app-dialog-wide stop-review-dialog';
    dialog.setAttribute('aria-label', 'Review Stop');
    const header = make('header'); header.className = 'stop-review-header';
    const heading = make('h2', 'Review Stop');
    const timerName = make('p', timerLabel || 'Timer'); timerName.className = 'stop-review-timer';
    const paused = make('span', 'Paused'); paused.className = 'stop-review-state';
    header.append(heading, timerName, paused);
    const content = make('div'); content.className = 'stop-review-content';
    const status = make('p', 'Reading actual work and eligible plans…'); status.setAttribute('role', 'status');
    status.className = 'stop-review-status';
    const body = make('section'); body.className = 'stop-review-evidence';
    const footer = make('footer'); footer.className = 'stop-review-footer';
    const actions = make('div'); actions.className = 'stop-review-actions';
    const cancel = make('button', 'Cancel — leave paused'); cancel.type = 'button'; cancel.className = 'stop-review-cancel';
    const explanation = make('p', 'Cancel leaves the timer paused without saving.'); explanation.className = 'stop-review-explanation';
    let closed = false, pending = false, generation = 0, request = null;
    function close(authoritative = false) {
        if (closed || (pending && !authoritative)) return;
        const ownedFocus = dialog.contains(document.activeElement);
        closed = true; generation++; dialog.close(); dialog.remove();
        if (ownedFocus) (previousFocus?.isConnected && !previousFocus.disabled ? previousFocus : returnFocus())?.focus();
    }
    cancel.addEventListener('click', () => close());
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => close());
    dialog.addEventListener('keydown', event => event.stopPropagation());
    content.append(body, status);
    footer.append(explanation, actions);
    actions.append(cancel);
    dialog.append(header, content, footer);
    document.body.append(dialog); dialog.showModal(); cancel.focus();
    // Manifest work is naive DB UTC; typed plans/actual segments already carry an offset.
    const date = value => new Date(/(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : `${value}Z`).toLocaleString();
    const interval = part => `${date(part.start_time)} — ${date(part.end_time)}`;
    async function preview(selection = null) {
        const version = ++generation;
        body.replaceChildren();
        for (const child of [...actions.children]) if (child !== cancel) child.remove();
        status.textContent = 'Reading review…';
        const current = control.snapshot().timers.find(t => t.id === id);
        request = {review_id:timer.stop_review.id, expected_revision:current?.revision,
            scheduled_session_id:selection?.id || null, expected_plan_revision:selection?.revision ?? null};
        try {
            const approval = await control.previewStop(id, request);
            if (closed || version !== generation) return;
            const count = approval.actual_parts.length;
            const actual = make('section'); actual.className = 'stop-review-actual';
            actual.append(make('h3', `${count} actual work ${count === 1 ? 'part' : 'parts'}`), make('p', 'Pauses excluded'));
            if (count) {
                const parts = make('ul');
                for (const part of approval.actual_parts) parts.append(make('li', interval(part)));
                actual.append(parts);
            }
            body.append(actual);
            const entries = make('details');
            entries.className = 'stop-review-disclosure';
            entries.append(make('summary', 'Entry details'));
            if (timer.stop_review.cutoff) entries.append(make('p', `Stop cutoff: ${date(timer.stop_review.cutoff)}`));
            for (const segment of approval.unsaved_segments || []) entries.append(make('p', `Unsaved actual segment: ${interval(segment)} · Entry note: ${segment.notes || 'None'} · Tags: ${segment.tags || 'None'}`));
            if (timer.scheduled_session_id) entries.append(make('p', 'The existing linked plan is retained. This review cannot reassign it.'));
            body.append(entries);
            for (const work of approval.manifest?.matching_work || []) body.append(make('p', `Already recorded / matching work ${work.id}: ${interval(work)}. Matching is not ownership.`));
            const schedule = make('details'); schedule.className = 'stop-review-disclosure';
            const scheduleSummary = make('summary', 'Schedule options');
            if (!approval.candidates.length) {
                const hint = make('span', 'No eligible plans'); hint.className = 'stop-review-hint';
                scheduleSummary.append(' ', hint);
            }
            schedule.append(scheduleSummary);
            schedule.open = Boolean(approval.selected_plan_id);
            const label = make('label', 'Choose a plan');
            const select = make('select'); select.setAttribute('aria-label', 'Plan for optional Stop action');
            const none = make('option', 'No schedule action'); none.value = ''; select.append(none);
            for (const plan of approval.candidates) {
                const option = make('option', `${plan.id.slice(-8)} · ${interval(plan)}`); option.value = plan.id; select.append(option);
            }
            select.value = approval.selected_plan_id || ''; label.append(select); schedule.append(label);
            select.addEventListener('change', () => void preview(approval.candidates.find(p => p.id === select.value)));
            const selected = approval.candidates.find(p => p.id === approval.selected_plan_id);
            if (selected) {
                schedule.append(make('p', `Original plan: ${interval({start_time:selected.original_start,end_time:selected.original_end})}`),
                    make('p', `Current schedule: ${interval(selected)}`),
                    make('p', `Fit/split changes the current schedule to the actual parts above. The source original remains unchanged; split parts have their own originals, not an additive group original.`),
                    make('p', `Record as scheduled replaces only the approved unsaved work with exact current endpoints: ${interval(approval.effects.scheduled.interval)}. It does not append work or change the schedule.`));
            }
            const scheduleActions = make('div'); scheduleActions.className = 'stop-review-schedule-actions';
            const buttons = [];
            for (const [policy, text] of [['actual','Save actual time'],['continue','Continue timing'],['fit','Save work and fit schedule'],['split','Save work and split schedule'],['scheduled','Record as scheduled']]) {
                const reasons = approval.blocked[policy] || [];
                const button = make('button', text); button.type = 'button'; button.disabled = reasons.length > 0;
                if (policy === 'actual') button.className = 'stop-review-primary';
                const isPrimary = policy === 'actual' || policy === 'continue';
                if (reasons.length) {
                    const reason = make('p', `${text}: ${reasons.join(' ')}`);
                    reason.className = 'stop-review-reason';
                    (policy === 'continue' ? entries : isPrimary ? body : schedule).append(reason);
                }
                button.addEventListener('click', async () => {
                    if (pending || closed) return;
                    if (control.hasNoteDraft?.(id)) { status.textContent = 'Save or discard the Entry note draft before approving Stop.'; return; }
                    pending = true; cancel.disabled = true;
                    paused.textContent = 'Approval sent';
                    explanation.textContent = 'Stop approval is being sent. Wait for its outcome; dismissal cannot undo a dispatched mutation.';
                    buttons.forEach(b => { b.disabled = true; }); select.disabled = true;
                    try {
                        const ok = await control.commitStop(id, {...request, consent_token:approval.consent_token, policy});
                        if (closed) return;
                        if (ok) close(true);
                        else {
                            status.textContent = control.snapshot().message || 'Not confirmed. Inspect the saved operation; never repeat an uncertain write.';
                            const read = make('button', 'Check operation (read only)'); read.type = 'button';
                            read.addEventListener('click', async () => {
                                const operationId = control.snapshot().receipt?.payload?.operation_id;
                                read.disabled = true;
                                await control.recover();
                                if (closed) return;
                                const {message, lastResult} = control.snapshot();
                                if (operationId && lastResult?.operation_id === operationId) {
                                    const count = lastResult.recorded_work_ids?.length || 0;
                                    status.textContent = lastResult.timer?.state === 'running' ? 'Continue timing confirmed.' :
                                        count ? `Stop confirmed. Saved ${count} recorded ${count === 1 ? 'interval' : 'intervals'}.` :
                                            'Stop confirmed. No new intervals were recorded.';
                                    paused.textContent = lastResult.timer?.state === 'running' ? 'Running' : 'Stop confirmed';
                                    explanation.textContent = 'The daemon confirmed this operation. No write was repeated.';
                                } else {
                                    read.disabled = false;
                                    status.textContent = message || 'Status read. Close and reopen Stop to review the current timer.';
                                }
                            });
                            actions.insertBefore(read, cancel);
                            read.focus();
                        }
                    } catch (err) { if (!closed) status.textContent = `Not confirmed: ${err.message}. Use timer operation recovery; no automatic retry.`; }
                    finally {
                        pending = false; cancel.disabled = false;
                        cancel.textContent = 'Close — inspect operation';
                        explanation.textContent = 'Approval was dispatched. Closing does not cancel or undo it. Keep the saved operation and inspect its outcome; do not repeat the write.';
                    }
                });
                buttons.push(button);
                if (policy === 'continue' && reasons.length) entries.append(button);
                else if (isPrimary) actions.insertBefore(button, cancel);
                else scheduleActions.append(button);
            }
            schedule.append(scheduleActions);
            body.append(schedule);
            status.textContent = 'Save actual time keeps notes, tags and links. It does not change the schedule.';
        } catch (err) {
            if (closed || version !== generation) return;
            status.textContent = `Could not preview: ${err.message}. Timer remains paused. Refresh status, then reopen Stop.`;
        }
    }
    await preview(); return dialog;
}
if (typeof module !== 'undefined') module.exports = {mountStopReview};
