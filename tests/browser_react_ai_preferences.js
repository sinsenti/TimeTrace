// Run only on a disposable daemon with a fake provider probe (never a real model).
async function probeReactAI(phase) {
  const wait = async (test, label) => {
    for (let i = 0; i < 160; i++) {
      const result = test();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(`Missing ${label}`);
  };
  const button = (text, within = document) => [...within.querySelectorAll('button')].find(el =>
    (el.getAttribute('aria-label') ?? el.textContent).trim() === text && !el.matches(':disabled') && el.getClientRects().length);
  const click = async (text, within) => (await wait(() => button(text, within), text)).click();
  const visible = (text, within = document.body) => wait(() => within.innerText.includes(text), text);
  const field = (text, within = document) => [...within.querySelectorAll('label')].find(el =>
    el.textContent.trim() === text || [...el.childNodes].filter(node => node.nodeType === Node.TEXT_NODE)
      .map(node => node.textContent).join('').trim() === text)?.control;
  function type(el, text) {
    const ctor = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(ctor.prototype, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function get(path) {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw Error(`Read failed (${response.status})`);
    return response.json();
  }
  const check = (condition, message) => { if (!condition) throw Error(message); };
  if (phase === 'launcher') {
    const launcher = await wait(() => document.querySelector('.preview-app-bar .assistant-launcher'), 'Assistant launcher');
    const appearance = document.querySelector('.preview-app-bar #appearance_toggle');
    const height = launcher.getBoundingClientRect().height;
    check(height === appearance.getBoundingClientRect().height, 'Assistant and appearance controls must use the same height');
    check(!matchMedia('(max-width: 50rem), (pointer: coarse)').matches || height >= 44, 'Assistant needs a 44px touch target');
    return { phase, width: innerWidth, height };
  } else if (phase === 'behavior') {
    const instructions = await wait(() => field('Instructions for the Assistant'), 'instructions');
    const original = instructions.value;
    type(instructions, 'Discard this change');
    await click('Cancel changes');
    check(instructions.value === original, 'Cancel must restore saved instructions');
    type(instructions, 'Use the synthetic test workspace.');
    field('Habits').click();
    await click('Save behavior settings');
    await visible('AI settings saved.');
    const result = await get('/api/ai/settings');
    check(result.custom_instructions === 'Use the synthetic test workspace.' && result.data_scope.habits, 'Behavior did not persist');
  } else if (phase === 'provider') {
    await click('Add provider');
    const form = await wait(() => document.querySelector('.ai-provider-form'), 'provider form');
    type(field('Name', form), 'Synthetic provider');
    type(field('Model ID', form), 'synthetic-model');
    type(field('API key', form), 'synthetic-key-1234');
    await click('Test connection', form);
    await visible('Connection succeeded.', form);
    check((await get('/api/ai/providers')).length === 0, 'Connection test must not save a provider');
    await click('Save provider', form);
    await visible('Provider saved.');
    let [saved] = await get('/api/ai/providers');
    check(saved.api_key_set && saved.api_key_last4 === '1234' && !JSON.stringify(saved).includes('synthetic-key-1234'), 'Saved key was not masked');
    await click('Edit');
    const editor = await wait(() => document.querySelector('.ai-provider-form'), 'provider editor');
    check(field('API key', editor).value === '', 'Saved key must not be loaded into the editor');
    type(field('Name', editor), 'Renamed synthetic provider');
    await click('Save provider', editor);
    await visible('Renamed synthetic provider');
    [saved] = await get('/api/ai/providers');
    check(saved.name === 'Renamed synthetic provider' && saved.api_key_set, 'Blank API key must preserve the saved key');
    if (!saved.is_active) { await click('Activate'); await visible('Provider activated.'); }
  } else if (phase === 'chat') {
    if (document.querySelector('#assistant-drawer:not([hidden])')) await click('Close Assistant');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', ctrlKey: true, shiftKey: true, cancelable: true }));
    const drawer = await wait(() => document.querySelector('#assistant-drawer:not([hidden])'), 'drawer');
    const conversation = () => drawer.querySelector('[data-conversation]')?.dataset.conversation;
    const previous = conversation();
    await click('New chat', drawer);
    const composer = await wait(() => conversation() && conversation() !== previous && field('Message', drawer), 'new conversation composer');
    type(composer, 'Hello from the isolated browser');
    await click('Send', drawer);
    await visible('Hello from the fake Assistant.', drawer);
    await wait(() => !button('Stop response', drawer), 'saved turn');
    const persisted = await get(`/api/ai/conversations/${conversation()}`);
    check(persisted.messages.some(row => row.role === 'assistant' && row.content === 'Hello from the fake Assistant.'), 'History was not saved');
    await click('Insights', drawer);
    await visible('Future scheduled time', drawer);
    await click('Insights', drawer);
    await click('History', drawer);
    const current = await wait(() => drawer.querySelector('.assistant-history button[aria-current]'), 'current conversation in History');
    current.click();
    await visible('Hello from the fake Assistant.', drawer);
    check(!drawer.querySelector('.assistant-history'), 'Reopening selected history should return to chat');
  } else if (phase === 'continued') {
    const drawer = await wait(() => document.querySelector('#assistant-drawer:not([hidden])'), 'same-tab drawer');
    await visible('Hello from the fake Assistant.', drawer);
    check(drawer.getBoundingClientRect().width <= innerWidth, 'Drawer overflows viewport');
  }
  return { phase, width: innerWidth };
}
