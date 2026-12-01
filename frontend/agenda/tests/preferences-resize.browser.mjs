// Built-browser review regressions; use only the assigned disposable daemon, never personal storage.
import assert from "node:assert/strict";

export async function checkPreferencesResize(browser, baseURL) {
  const origin = new URL(baseURL).origin;
  assert.equal(origin, "http://127.0.0.1:18409");
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(expectedOrigin => {
    if (location.origin === expectedOrigin && !localStorage.getItem("timetrace_user_settings")) {
      localStorage.setItem("timetrace_user_settings", JSON.stringify({ idleDetectorEnabled: false }));
    }
  }, origin);
  const page = await context.newPage();
  const errors = [], writes = [], checks = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (!["GET", "HEAD"].includes(request.method())) writes.push(`${request.method()} ${request.url()}`);
  });
  const resize = width => page.setViewportSize({ width, height: 900 });
  const focused = async (selector, label) => {
    await page.waitForFunction(selector => {
      const target = document.querySelector(selector);
      return target === document.activeElement && target.getClientRects().length > 0;
    }, selector);
    checks.push(label);
  };
  const directory = page.getByRole("navigation", { name: "Preferences categories", exact: true });
  const back = page.getByRole("link", { name: "Back to Preferences", exact: true });
  const density = page.locator('select[name="calendarDensity"]');
  const densitySelector = 'select[name="calendarDensity"]';
  try {
    await page.goto(origin + "/settings-preview");
    await density.waitFor();
    const storage = await page.evaluate(() => localStorage.getItem("timetrace_user_settings"));
    const original = await density.inputValue();
    const draft = original === "56" ? "72" : "56";
    await density.selectOption(draft);
    await density.evaluate(node => { window.resizeDensity = node; });
    await density.focus();
    await resize(390);
    await focused("#preferences-category-browser", "Shrinking default desktop hands hidden Browser focus to its directory row");
    await resize(1440);
    await focused('.preferences-categories [data-preferences-category="browser"]', "Widening hands hidden directory focus to the matching desktop category");
    assert.equal(await density.evaluate(node => node === window.resizeDensity), true, "Same mounted draft owner survives both directions");
    assert.equal(await density.inputValue(), draft);
    assert.equal(await page.evaluate(() => localStorage.getItem("timetrace_user_settings")), storage);

    await page.locator("#appearance_toggle").focus();
    await resize(390);
    await focused("#appearance_toggle", "Shrinking does not steal focus from a still-visible control");
    await resize(1440);
    await focused("#appearance_toggle", "Widening does not steal focus from a still-visible control");

    await page.getByRole("link", { name: "AI behavior", exact: true }).click();
    const modal = page.getByRole("dialog", { name: "Leave editor?", exact: true });
    await modal.waitFor();
    await modal.evaluate(node => { window.resizeModal = node; });
    await resize(390);
    await focused("dialog.app-dialog button", "Shrinking retains native confirmation focus");
    assert.equal(await modal.evaluate(node => node === window.resizeModal && node.matches(":modal")), true);
    await resize(1440);
    await focused("dialog.app-dialog button", "Widening retains native confirmation focus");
    assert.equal(await modal.evaluate(node => node === window.resizeModal && node.matches(":modal")), true);
    await modal.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await density.inputValue(), draft);
    assert.equal(await density.evaluate(node => node === window.resizeDensity), true);
    await page.getByRole("button", { name: "Cancel changes", exact: true }).click();
    assert.equal(await density.inputValue(), original, "Browser draft is explicitly canceled before testing another scope");

    await page.goto(origin + "/settings-preview?category=browser");
    await density.selectOption(draft);
    await density.focus();
    await resize(390);
    await focused(densitySelector, "Scoped Browser field stays focused when it remains visible on phone");
    await resize(1440);
    await focused(densitySelector, "Scoped Browser field stays focused when it remains visible on desktop");
    assert.equal(await density.inputValue(), draft);
    await page.getByRole("button", { name: "Cancel changes", exact: true }).click();
    assert.equal(await density.inputValue(), original);
    assert.equal(await page.evaluate(() => localStorage.getItem("timetrace_user_settings")), storage, "Resizing and Cancel do not save browser settings");

    await resize(390);
    await page.goto(origin + "/settings-preview?google=failed");
    const feedback = page.getByRole("alert").filter({ hasText: "Google consent did not complete" });
    await feedback.waitFor();
    await page.waitForFunction(() => !new URL(location.href).searchParams.has("google"));
    assert.equal(new URL(page.url()).hash, "", "Callback test has no Google hash");
    await page.locator("#google-calendar").evaluate(node => { window.callbackGoogle = node; });
    // Real clean-preference synchronization rerenders the parent; count both the read and child render.
    await page.evaluate(() => {
      const read = window.getUserSettings;
      window.callbackSettingsRead = read;
      window.callbackReads = 0;
      window.getUserSettings = (...args) => { window.callbackReads++; return read(...args); };
      document.dispatchEvent(new Event("timetrace:appearance"));
    });
    await page.waitForFunction(() => window.callbackReads >= 2);
    await page.evaluate(() => { window.getUserSettings = window.callbackSettingsRead; });
    assert.equal(await page.locator(".preferences-workspace").getAttribute("data-mobile-category"), "google");
    assert.equal(await feedback.isVisible(), true, "Callback feedback remains visible after URL cleanup and actual clean parent rerender");
    assert.equal(await page.locator("#google-calendar").evaluate(node => node === window.callbackGoogle), true);
    assert.equal(await directory.isVisible(), false);
    assert.equal(new URL(page.url()).search, "", "Repair does not insert or change real route parameters");
    assert.equal(new URL(page.url()).hash, "");
    checks.push("Callback-only Google scope and feedback survive cleanup and clean parent rerender without dirty work or URL repair");
    await back.click();
    await directory.waitFor();
    await focused("#preferences-category-google", "Real Back fragment navigation still leaves the retained callback scope");
    await resize(1440);
    await focused('.preferences-categories [data-preferences-category="google"]', "Google directory row widens to its own desktop category");
    assert.equal(await page.evaluate(() => localStorage.getItem("timetrace_user_settings")), storage);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    return { passed: true, checks, writes, errors };
  } finally { await context.close(); }
}
