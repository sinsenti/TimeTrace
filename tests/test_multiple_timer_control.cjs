const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createTimerController} = require('../src/timetrace/interfaces/api/static/js/multiple_timers.js');

test('taskless start journals stable operation, ACK survives failed refresh, retry only reads', async () => {
    const storage = new Map();
    let failRefresh = false;
    const posts = [];
    const control = createTimerController({
        api: {get: async path => {
            if (failRefresh) throw Error('refresh failed');
            return {timers: [{id: 'timer-a', state: 'running'}]};
        }, post: async (path, payload) => {
            assert.equal(JSON.parse(storage.get('timetrace_timer_v2_operation')).payload.operation_id, payload.operation_id);
            posts.push([path, payload]);
            failRefresh = true;
            return {operation_id: payload.operation_id, timer: {id: 'timer-a', state: 'running'}};
        }},
        storage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)},
        operationId: () => 'stable-op', onState: () => {}
    });
    assert.equal(await control.start({}), true);
    assert.equal(posts.length, 1);
    assert.equal(control.snapshot().receipt.outcome, 'acknowledged');
    failRefresh = false;
    const postCount = posts.length;
    await control.retry();
    assert.equal(posts.length, postCount, 'acknowledged retry must not POST');
    assert.equal(control.snapshot().receipt, null);
    assert.equal(posts.length, 1);
});

test('definite stale-target rejection is released only after operation-not-found, never replayed', async () => {
    let posts = 0;
    const control = createTimerController({api: {
        get: async () => { throw Object.assign(Error('Not found'), {status:404}); },
        post: async () => { posts++; throw Object.assign(Error('Timer changed'), {status:409, code:'revision_stale'}); }
    }, storage: {getItem: () => null, setItem() {}, removeItem() {}}, operationId: () => 'stale-op', onState() {}});
    assert.equal(await control.act('a','pause',{expected_revision:1}), false);
    assert.equal(control.snapshot().receipt, null);
    assert.match(control.snapshot().message, /Timer changed/);
    assert.equal(posts, 1);
});

test('an uncertain legacy timer hold releases only after explicit review, without replay', async () => {
    const values = new Map([['timetrace_timer_receipt', JSON.stringify({operation:'stop', outcome:'uncertain'})]]);
    let posts = 0, failRead = false;
    const storage = {getItem: key => values.get(key), setItem: (key,value) => values.set(key,value), removeItem: key => values.delete(key)};
    const control = createTimerController({api: {
        get: async () => { if (failRead) throw Error('offline'); return {timers:[]}; },
        post: async (path,payload) => { posts++; return {operation_id:payload.operation_id,timer:{id:'new',state:'running'}}; }
    }, storage, operationId: () => 'new-op', onState() {}});
    await control.refresh();
    assert.equal(await control.start({}), false);
    assert.equal(posts, 0);
    const review = control.inspectLegacyHold();
    assert.equal(review.operation, 'stop');
    assert.equal(await control.retry(), undefined);
    assert.equal(values.has('timetrace_timer_receipt'), true, 'inspection and recovery checks cannot clear a hold');
    failRead = true;
    assert.equal(review.release(), true);
    await control.refresh();
    assert.equal(values.has('timetrace_timer_receipt'), false);
    assert.equal(await control.start({}), false, 'a failed status read leaves writes blocked');
    failRead = false;
    await control.refresh();
    assert.equal(control.snapshot().receipt, null);
    assert.equal(posts, 0, 'clearing a hold never submits a write');
    assert.equal(await control.start({}), true);
    assert.equal(posts, 1);
});

test('an old hold review cannot clear a changed value, a newer journal, or a stale timer state', async () => {
    const old = 'timetrace_timer_receipt', current = 'timetrace_timer_v2_operation';
    const original = JSON.stringify({operation: 'stop', outcome: 'uncertain', start: '2026-01-01T10:00:00Z'});
    const changed = JSON.stringify({operation: 'resolve', outcome: 'uncertain'});
    const values = new Map([[old, original]]);
    let failRead = false, failRemove = false;
    const control = createTimerController({api: {
        get: async () => { if (failRead) throw Error('offline'); return {timers:[]}; },
        post: async () => assert.fail('legacy hold review must not write'),
    }, storage: {
        getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
        removeItem: key => { if (failRemove) throw Error('storage is unavailable'); values.delete(key); },
    }, onState() {}});
    assert.equal(control.inspectLegacyHold(), null, 'no review before the current timer read');
    await control.refresh();
    const review = control.inspectLegacyHold();
    assert.equal(review.start, '2026-01-01T10:00:00Z');
    values.set(old, changed);
    assert.equal(review.release(), false);
    assert.equal(values.get(old), changed);
    const currentReview = control.inspectLegacyHold();
    values.set(current, 'newer operation journal');
    assert.equal(currentReview.release(), false);
    assert.equal(values.get(current), 'newer operation journal');
    values.delete(current);
    failRemove = true;
    assert.equal(currentReview.release(), false);
    assert.equal(values.get(old), changed);
    failRead = true;
    await control.refresh();
    assert.equal(currentReview.release(), false);
    assert.equal(values.get(old), changed);
    assert.equal(control.snapshot().receipt.outcome, 'legacy');
});

test('uncertain capture recovery retains committed identities after a failed refresh without another POST', async () => {
    const values = new Map();
    let posts = 0;
    const ack = {operation_id:'capture-op', captured_plan_id:'real-plan', requested_scheduled_session_id:'virt:plan', timer:{id:'timer-a',state:'running',scheduled_session_id:'real-plan'}};
    const control = createTimerController({api: {
        get: async path => {
            if (path.startsWith('/operations/')) return {status:'finalized',result:ack};
            throw Error('held read');
        },
        post: async () => { posts++; throw Error('lost response'); }
    }, storage: {getItem:key=>values.get(key), setItem:(key,value)=>values.set(key,value), removeItem:key=>values.delete(key)},
    operationId:()=> 'capture-op', onState() {}});
    assert.equal(await control.start({scheduled_session_id:'virt:plan'}), false);
    await control.recover();
    assert.equal(control.snapshot().lastResult.captured_plan_id, 'real-plan');
    assert.equal(control.snapshot().timers[0].id, 'timer-a');
    assert.equal(control.snapshot().receipt.outcome, 'acknowledged');
    assert.equal(posts, 1);
});

test('uncertain retry after reload keeps the saved operation and leaves the other timer untouched', async () => {
    const values = new Map(), posts = [];
    const storage = {getItem:k=>values.get(k), setItem:(k,v)=>values.set(k,v), removeItem:k=>values.delete(k)};
    const other = {id:'b', state:'frozen', scheduled_session_id:'other-plan'};
    const api = {get:async () => ({timers:[{id:'a',state:'paused'}, other], revision:5}),
        post:async (url,payload) => {
            posts.push([url, JSON.stringify(payload)]);
            if (posts.length === 1) throw Error('lost ACK');
            return {operation_id:payload.operation_id, timer:{id:'a',state:'paused'}};
        }};
    const first = createTimerController({api,storage,operationId:()=> 'fixed-key',onState(){}});
    await first.act('a','pause',{expected_revision:4});
    const reloaded = createTimerController({api,storage,operationId:()=> 'must-not-use',onState(){}});
    assert.equal(await reloaded.start({scheduled_session_id:'another-plan'}), false);
    assert.equal(await reloaded.retry(), true);
    assert.deepEqual(posts, [['/timers/a/pause','{"expected_revision":4,"operation_id":"fixed-key"}'],
        ['/timers/a/pause','{"expected_revision":4,"operation_id":"fixed-key"}']]);
    assert.deepEqual(reloaded.snapshot().timers.find(t=>t.id==='b'), other);
});

test('targeted pause never falls back to a global action', async () => {
    const posts = [];
    const control = createTimerController({api: {
        get: async () => ({timers: [{id:'a', state:'running'}, {id:'b', state:'running'}]}),
        post: async (path, payload) => {posts.push(path); return {timer:{id:'a'}, operation_id: payload.operation_id};}
    }, storage: {getItem: () => null, setItem() {}, removeItem() {}}, operationId: () => 'op', onState() {}});
    await control.act('a', 'pause');
    assert.deepEqual(posts, ['/timers/a/pause']);
});
