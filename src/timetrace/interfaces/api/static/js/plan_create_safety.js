// Parse the whole second with its offset; Date alone discards the microseconds
// stored by the backend. A receipt must match the instant, not its ISO spelling.
function planInstantMicros(value) {
    const parts = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
    if (!parts) return null;
    const ms = Date.parse(parts[1] + parts[3]);
    return Number.isFinite(ms) ? BigInt(ms) * 1000n + BigInt((parts[2] || '').padEnd(6, '0')) : null;
}
function samePlanInstant(a, b) {
    const instant = planInstantMicros(a);
    return instant !== null && instant === planInstantMicros(b);
}

/* Same-origin, same-tab hold for Agenda's non-idempotent plan creation. Not a receipt. */
const planCreateSafety = (() => {
    // Retain the key and intent fields from the original React preview.
    const key = 'timetrace_react_plan_create_attempt';
    // Owned by the document, not by an editor that can close or be replaced.
    let live = null;
    function pending(attempt = live) {
        return live !== null && attempt?.raw === live.raw;
    }
    function settle(attempt) {
        if (pending(attempt)) live = null;
    }
    function intent({start_time, end_time, task_id = null}) {
        const start = planInstantMicros(start_time), end = planInstantMicros(end_time);
        if (start === null || end === null || end <= start ||
            (task_id !== null && typeof task_id !== 'string')) throw Error('Unreadable plan-create hold.');
        return {start_time, end_time, task_id};
    }
    function read() {
        const raw = sessionStorage.getItem(key);
        return raw === null ? null : {raw, intent: intent(JSON.parse(raw))};
    }
    function begin(fields) {
        if (pending() || read()) throw Error('A previous plan save is pending or unconfirmed.');
        const fixed = intent(fields);
        // Distinguish two attempts with identical inputs so late responses cannot clear a newer hold.
        const nonce = crypto.getRandomValues(new Uint32Array(4)).join('-');
        const raw = JSON.stringify({...fixed, nonce});
        sessionStorage.setItem(key, raw);
        live = {raw, intent: fixed};
        return live;
    }
    function clear(attempt) {
        if (pending(attempt)) throw Error('The plan save is still pending.');
        if (sessionStorage.getItem(key) !== attempt.raw) throw Error('The plan-create hold changed.');
        sessionStorage.removeItem(key);
    }
    function acknowledges(saved, attempt) {
        const {start_time, end_time, task_id} = attempt.intent;
        return saved?.kind === 'scheduled_session' && saved.is_virtual === false &&
            typeof saved.id === 'string' && Boolean(saved.id) && Number.isInteger(saved.revision) && saved.revision > 0 &&
            samePlanInstant(saved.start_time, start_time) && samePlanInstant(saved.original_start, start_time) &&
            samePlanInstant(saved.end_time, end_time) && samePlanInstant(saved.original_end, end_time) &&
            (saved.task_id ?? null) === task_id;
    }
    // This POST's domain validation, missing-task check and request-schema validation precede commit.
    const rejected = status => [400, 404, 422].includes(status);
    function possibleMatches(rows, {intent: {start_time, end_time, task_id}}) {
        return rows.filter(row => row.kind === 'scheduled_session' && row.is_virtual === false &&
            samePlanInstant(row.original_start, start_time) && samePlanInstant(row.original_end, end_time) &&
            (row.task_id ?? null) === task_id);
    }
    function verificationMessage(matches) {
        return matches.length ? 'Review possible matches before planning again. They do not confirm which plan, if any, the earlier save created.'
            : 'No visible plan with those original times and task was found. This does not prove the earlier save did not happen.';
    }
    return {read, begin, pending, settle, clear, acknowledges, rejected, possibleMatches, verificationMessage};
})();
