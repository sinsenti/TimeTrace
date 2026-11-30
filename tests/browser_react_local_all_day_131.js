// Playwright probe. Start the real daemon on 8313 with a disposable DB in
// /tmp/timetrace-all-day-131.XXXXXX, then pass this function to the browser runner.
async (page) => {
  const origin = "http://127.0.0.1:8313";
  const health = await (await page.request.get(origin + "/health")).json();
  if (!/^\/tmp\/timetrace-all-day-131\.[\w]+\/browser\.db$/.test(health.db_file)) {
    throw Error("The browser probe requires the isolated #131 database.");
  }
  const browser = page.context().browser();
  const west = await browser.newContext({ timezoneId: "America/Los_Angeles" });
  const east = await browser.newContext({ timezoneId: "Pacific/Kiritimati" });
  const suffix = Date.now();
  const overnight = `Date-only browser probe ${suffix}`;
  const recycling = `Scope browser probe ${suffix}`;
  const dates = async (target, title, start, end) => {
    const response = await target.request.get(`${origin}/all-day-events?start=${start}&end=${end}`);
    if (!response.ok()) throw Error("Could not check the saved range.");
    return (await response.json()).filter(row => row.title === title).map(row => row.start_date);
  };
  const requireDates = (actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(`Expected ${expected}; got ${actual}`);
  };

  try {
    const calendar = await west.newPage();
    const agenda = await east.newPage();
    calendar.setDefaultTimeout(5000);
    agenda.setDefaultTimeout(5000);
    const dialog = () => agenda.getByRole("dialog");
    const region = () => agenda.getByRole("region", { name: "All day", exact: true });
    const row = title => region().getByRole("button", { name: new RegExp(title) });
    const click = name => dialog().getByRole("button", { name, exact: true }).click();
    const select = (name, value) => dialog().getByRole("combobox", { name, exact: true }).selectOption(value);
    const show = day => agenda.goto(`${origin}/agenda-preview?date=${day}`);

    await calendar.goto(origin + "/calendar-preview?date=2026-03-07&view=timeGridDay");
    await calendar.getByRole("button", { name: "Add all-day event" }).click();
    await calendar.getByRole("textbox", { name: "Title" }).fill(overnight);
    await calendar.getByLabel("Last day").fill("2026-03-09");
    await calendar.getByRole("button", { name: "Save event" }).click();
    await calendar.getByRole("link", { name: new RegExp(overnight) }).waitFor();

    await show("2026-03-09");
    await row(overnight).click();
    await dialog().getByText("TimeTrace · All day · 2026-03-07 – 2026-03-09", { exact: true }).waitFor();
    await click("Edit");
    await dialog().getByRole("textbox", { name: "Notes" }).fill("Keeps its dates");
    await click("Save event");
    await dialog().waitFor({ state: "detached" });
    await agenda.reload();
    await row(overnight).click();
    await dialog().getByText("Keeps its dates").waitFor();
    await click("Delete");
    await click("Delete event");
    await dialog().waitFor({ state: "detached" });
    requireDates(await dates(agenda, overnight, "2026-03-07", "2026-03-10"), []);

    await show("2026-05-04");
    await region().getByRole("button", { name: "Add all-day event" }).click();
    await dialog().getByRole("textbox", { name: "Title" }).fill(recycling);
    await select("Repeat", "weekly");
    await click("Save event");
    await row(recycling).waitFor();

    await show("2026-05-18");
    await row(recycling).click();
    await click("Edit");
    await dialog().getByLabel("Start date").fill("2026-05-20");
    await click("Save event");
    await dialog().waitFor({ state: "detached" });
    await show("2026-05-25");
    await row(recycling).click();
    await click("Delete");
    await click("Delete event");
    await dialog().waitFor({ state: "detached" });

    await show("2026-05-11");
    await row(recycling).click();
    await click("Edit");
    await select("Apply to", "following");
    await dialog().getByLabel("Start date").fill("2026-05-12");
    await click("Save event");
    await dialog().waitFor({ state: "detached" });
    const expected = ["2026-05-04", "2026-05-12", "2026-05-20"];
    const may = () => dates(agenda, recycling, "2026-05-01", "2026-06-01");
    requireDates(await may(), expected);

    await show("2026-05-12");
    await row(recycling).click();
    await click("Edit");
    await select("Apply to", "following");
    await select("Repeat", "");
    await click("Save event");
    await dialog().getByRole("heading", { name: "Review repeat change" }).waitFor();
    await click("Back");
    await click("Cancel");
    requireDates(await may(), expected);
    return { dateOnlyAcrossTimezones: true, calendarToAgenda: true, reload: true,
      moveAndSkipSurvived: true, cancelPreservedSeries: true };
  } finally {
    await west.close();
    await east.close();
  }
};
