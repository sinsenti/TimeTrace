const assert = require('node:assert/strict');
const test = require('node:test');
const { createTimerController } = require('../src/timetrace/interfaces/api/static/js/multiple_timers.js');

function workspace({refuseJournal = false} = {}) {
    const timers = ['a', 'b'].map(id => ({id, state:'paused', revision:1}));
    const saved = new Map();
    const journal = {
        getItem: key => saved.get(key),
        setItem: (key, value) => {
            if (refuseJournal && key === 'timetrace_timer_v2_operation') throw Error('Storage disabled');
            saved.set(key, value);
        },
        removeItem: key => saved.delete(key),
    };
    const sent = [];
    let lookup;
    const open = () => createTimerController({storage:journal, onState:()=>{}, operationId:()=> 'fixed-start',
        preserveRecoverySelection:true,
        api:{
            get: async path => path === '/timers' ? {timers, revision:1} : lookup,
            post: async (path, body) => {
                sent.push([path, body]);
                assert.ok([...saved.values()].some(value => value.includes(body.operation_id)), 'journal before HTTP');
                lookup = {operation_id:body.operation_id, status:'finalized', result:{operation_id:body.operation_id, timer:timers[0]}};
                if (sent.length === 1) throw Error('Lost response');
                return lookup.result;
            },
        },
    });
    return {controller:open(), open, sent};
}

test('same-operation retry cannot replace timer selected after the uncertain Start', async () => {
    const {controller, sent} = workspace();
    await controller.refresh();
    assert.equal(await controller.start({task_id:'task-a'}), false);
    controller.select('b');
    assert.equal(await controller.start({task_id:'task-b'}), false);
    assert.equal(await controller.retry(), true);
    assert.deepEqual(sent, Array(2).fill(['/timers', {task_id:'task-a', operation_id:'fixed-start'}]));
    assert.equal(controller.snapshot().selectedTimerId, 'b');
});

test('read-only recovery adopts Start for its owner when no newer selection intervened', async () => {
    const {controller, sent} = workspace();
    await controller.refresh();
    controller.select('b');
    assert.equal(await controller.start({task_id:'task-a'}), false);
    await controller.recover();
    assert.equal(controller.snapshot().selectedTimerId, 'a');
    assert.equal(sent.length, 1);
});

test('reload can recover a receipt without replacing the restored timer selection', async () => {
    const {controller, open, sent} = workspace();
    await controller.refresh();
    assert.equal(await controller.start({task_id:'task-a'}), false);
    controller.select('b');
    const reloaded = open();
    await reloaded.refresh();
    await reloaded.recover();
    assert.equal(reloaded.snapshot().selectedTimerId, 'b');
    assert.equal(sent.length, 1);
});

test('journal storage failure blocks the request rather than sending untracked Start', async () => {
    const {controller, sent} = workspace({refuseJournal:true});
    await controller.refresh();
    assert.equal(await controller.start({task_id:'task-a'}), false);
    assert.match(controller.snapshot().message, /storage unavailable; no write sent/i);
    assert.deepEqual(sent, []);
});

test('a pre-commit list received after Start intent cannot override the recovered selection', async () => {
    const a = {id:'a', state:'running', revision:1};
    const b = {id:'b', state:'running', revision:1};
    let reading = {timers:[a], revision:1};
    const saved = new Map();
    let writes = 0;
    const controller = createTimerController({
        storage:{getItem:key=>saved.get(key), setItem:(key,value)=>saved.set(key,value), removeItem:key=>saved.delete(key)},
        operationId:()=> 'start-b', onState:()=>{}, preserveRecoverySelection:true,
        api:{
            get:async path=>path === '/timers' ? reading : {status:'finalized', timer_store_revision:2, result:{
                operation_id:'start-b', timer:b,
            }},
            post:async()=>{ writes++; throw Error('Lost Start response'); },
        },
    });
    await controller.refresh();
    controller.select('a');
    await controller.start({task_id:'task-b'});
    await controller.refresh(); // This display GET observed the store before B was committed.
    reading = {timers:[a,b], revision:2};
    await controller.recover();
    assert.equal(controller.snapshot().selectedTimerId, 'b');
    assert.equal(writes, 1);
});

function receiptWorkspace({pauseLost = true, waitForPause = null} = {}) {
    const timer = {id:'a', state:'running', revision:1, elapsed_seconds:10};
    const operation = {operation_id:'fixed-pause', timer_store_revision:2, timer:{id:'a', state:'paused', revision:2}};
    let reading = {timers:[timer], revision:1, observed_at:'2026-11-28T12:00:00Z'};
    const writes = [];
    const saved = new Map();
    const controller = createTimerController({
        storage:{getItem:key=>saved.get(key), setItem:(key,value)=>saved.set(key,value), removeItem:key=>saved.delete(key)},
        operationId:()=>operation.operation_id,
        onState:()=>{},
        preserveRecoverySelection:true,
        api:{
            get:async path=>{
                if (path === '/operations/fixed-pause') return {operation_id:operation.operation_id, status:'finalized', result:operation};
                assert.equal(path, '/timers');
                if (!reading) throw Error('Timer list unavailable');
                return reading;
            },
            post:async (path, body)=>{
                writes.push([path, body]);
                if (pauseLost && writes.length === 1) throw Error('Lost Pause response');
                if (waitForPause) await waitForPause;
                return operation;
            },
        },
    });
    return {controller, operation, writes, server: value => {reading = value;}};
}

for (const method of ['recover', 'retry']) {
    test(`saved Pause ${method} settles the receipt without rewinding newer running status`, async () => {
        const {controller, operation, writes, server} = receiptWorkspace();
        await controller.refresh();
        assert.equal(await controller.act('a', 'pause', {expected_revision:1}), false);
        const running = {id:'a', state:'running', revision:3, elapsed_seconds:31};
        const observed = '2026-11-28T12:00:31Z';
        server({timers:[running], revision:3, observed_at:observed});
        await controller.refresh();
        server(null);
        await controller[method]();
        const state = controller.snapshot();
        assert.deepEqual(state.timers, [running]);
        assert.equal(state.observed_at, observed);
        assert.equal(state.fresh, false);
        assert.equal(state.receipt.outcome, 'acknowledged');
        assert.equal(state.lastResult.operation_id, operation.operation_id);
        assert.deepEqual(writes, Array(method === 'retry' ? 2 : 1).fill(['/timers/a/pause', {
            expected_revision:1, operation_id:'fixed-pause',
        }]));
    });
}

test('delayed direct Pause acknowledgement does not rewind a newer display read', async () => {
    const pending = Promise.withResolvers();
    const {controller, operation, server} = receiptWorkspace({pauseLost:false, waitForPause:pending.promise});
    await controller.refresh();
    const result = controller.act('a', 'pause', {expected_revision:1});
    const running = {id:'a', state:'running', revision:3, elapsed_seconds:31};
    server({timers:[running], revision:3, observed_at:'2026-11-28T12:00:31Z'});
    await controller.refresh();
    server(null);
    pending.resolve();
    assert.equal(await result, true);
    assert.deepEqual(controller.snapshot().timers, [running]);
    assert.equal(controller.snapshot().lastResult.operation_id, operation.operation_id);
    assert.equal(controller.snapshot().fresh, false);
});

test('read-only recovery keeps measured fields for an equal revision', async () => {
    const {controller, operation, server} = receiptWorkspace();
    await controller.refresh();
    await controller.act('a', 'pause', {expected_revision:1});
    const measured = {...operation.timer, elapsed_seconds:21};
    server({timers:[measured], revision:2, observed_at:'2026-11-28T12:00:21Z'});
    await controller.refresh();
    server(null);
    await controller.recover();
    assert.deepEqual(controller.snapshot().timers, [measured]);
    assert.equal(controller.snapshot().receipt.outcome, 'acknowledged');
});

test('older receipt cannot restore a timer missing from a post-intent list', async () => {
    const {controller, server} = receiptWorkspace();
    await controller.refresh();
    await controller.act('a', 'pause', {expected_revision:1});
    server({timers:[], revision:3, observed_at:'2026-11-28T12:00:31Z'});
    await controller.refresh();
    server(null);
    await controller.recover();
    assert.deepEqual(controller.snapshot().timers, []);
    assert.equal(controller.snapshot().receipt.outcome, 'acknowledged');
});

test('ordinary recovery before a newer read adopts the acknowledged state, not the old clock', async () => {
    const {controller, operation, server} = receiptWorkspace();
    await controller.refresh();
    await controller.act('a', 'pause', {expected_revision:1});
    server(null);
    await controller.recover();
    assert.deepEqual(controller.snapshot().timers, [operation.timer]);
    assert.equal(controller.snapshot().observed_at, null);
    assert.equal(controller.snapshot().receipt.outcome, 'acknowledged');
});
