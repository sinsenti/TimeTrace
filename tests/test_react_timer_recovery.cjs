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
