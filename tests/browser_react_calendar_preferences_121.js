// Orca eval probe on a populated Calendar day. Change preferences in a second tab.
async ({ slot, scroll, day }) => {
  const wait = async (check, description) => {
    for (let i = 0; i < 150; i++) {
      const result = check();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw Error(description);
  };
  const equal = (actual, expected, label) => { if (actual !== expected) throw Error(`${label}: ${actual} != ${expected}`); };
  const slots = await wait(() => {
    const rows = document.querySelectorAll('.fc-timegrid-slot-lane[data-time]');
    return rows.length > 1 && [...rows].map(row => row.dataset.time);
  }, 'No calendar slots rendered');
  const time = slots[1].split(':').map(Number);
  equal(time[0] * 60 + time[1], slot, 'Grid slot minutes');
  equal(document.querySelector('.day-field input').value, day, 'Selected day');
  const lanes = [...document.querySelectorAll('.fc-timegrid-slot-lane')];
  const scrollRegion = [...document.querySelectorAll('.fc-scroller')].find(el => el.contains(lanes[0]));
  const hour = scroll ? Math.max(new Date().getHours() - 1, 0) : 8;
  const expectedLane = lanes.find(el => el.dataset.time === `${String(hour).padStart(2, '0')}:00:00`);
  if (expectedLane && hour <= 16) await wait(() => Math.abs(expectedLane.getBoundingClientRect().top - scrollRegion.getBoundingClientRect().top) < 12, `Grid did not scroll to hour ${hour}`);
  [...document.querySelectorAll('button')].find(el => el.textContent === 'Plan session').click();
  const values = await wait(() => {
    const dates = [...document.querySelectorAll('dialog .calendar-endpoint input[type=date]')];
    const clocks = [...document.querySelectorAll('dialog .calendar-endpoint input[type=text]')];
    return dates.length === 2 && clocks.length === 2 && dates.map((date, index) => `${date.value}T${clocks[index].value}`);
  }, 'No generic plan time inputs');
  equal(values[0].slice(0, 16), `${day}T09:00`, 'Default start on selected day');
  equal((Date.parse(values[1]) - Date.parse(values[0])) / 60000, slot, 'Default duration');
  [...document.querySelectorAll('[role=dialog] button, dialog button')].find(el => el.textContent === 'Cancel').click();
  return { slot, scroll, day, values, scrollTop: scrollRegion.scrollTop };
}
