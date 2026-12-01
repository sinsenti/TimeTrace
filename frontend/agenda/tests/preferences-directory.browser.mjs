// Run with an externally supplied Playwright browser and a disposable loopback daemon.
// Only provider-list/catalog reads are faked. No credential, probe, model or Google calls.
import assert from "node:assert/strict";

export async function checkPreferencesDirectory(browser, baseURL) {
  const origin = new URL(baseURL).origin;
  assert.equal(origin, "http://127.0.0.1:18409", "Use the assigned isolated daemon, not personal storage");
  const results = [];
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const errors = [], writes = [], providerReads = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (!["GET", "HEAD"].includes(request.method())) writes.push(`${request.method()} ${request.url()}`);
    });
    await context.addInitScript(expectedOrigin => {
      if (location.origin !== expectedOrigin || localStorage.getItem("timetrace_user_settings")) return;
      localStorage.setItem("timetrace_user_settings", JSON.stringify({ idleDetectorEnabled: false }));
    }, origin);
    await context.route("**/api/ai/providers**", async route => {
      const request = route.request();
      assert.equal(request.method(), "GET", "No provider action is authorized by this probe");
      const path = new URL(request.url()).pathname;
      providerReads.push(path);
      assert.ok(["/api/ai/providers", "/api/ai/providers/catalog"].includes(path));
      const body = path.endsWith("/catalog") ? { openai: [{ id: "synthetic-model", label: "Synthetic model" }] } : [{
        id: "00000000-0000-7000-8000-000000000134", name: "Synthetic provider", provider: "openai",
        model: "synthetic-model", is_active: true, api_key_set: true, api_key_last4: "1234",
      }];
      await route.fulfill({ json: body });
    });
    const mobile = width === 390;
    const directory = page.getByRole("navigation", { name: "Preferences categories", exact: true });
    const back = page.getByRole("link", { name: "Back to Preferences", exact: true });
    const heading = name => page.getByRole("heading", { name, exact: true });
    const shown = async locator => { await locator.waitFor({ state: "visible" }); assert.ok(await locator.isVisible()); };
    const hidden = async locator => assert.equal(await locator.isVisible(), false);
    const navigate = async path => {
      await page.goto(origin + path);
      await page.locator(".preferences-workspace").waitFor();
    };
    const cancelNativeDeparture = async action => {
      const question = page.waitForEvent("dialog");
      const navigation = action();
      const dialog = await question;
      assert.equal(dialog.type(), "beforeunload");
      await dialog.dismiss();
      await navigation;
    };
    try {
      await navigate("/settings?provider=synthetic&search=retained&search=second");
      if (mobile) {
        await shown(directory);
        assert.equal(await directory.getByRole("link").count(), 4);
        await hidden(heading("Browser preferences"));
        await hidden(heading("Google Calendar"));
        for (const link of await directory.getByRole("link").all()) {
          const box = await link.boundingBox();
          assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width, "Readable, bounded touch rows");
        }
        await directory.getByRole("link", { name: /^Browser preferences/ }).click();
      } else {
        await hidden(directory);
        await shown(page.getByRole("navigation", { name: "Settings categories", exact: true }));
        await shown(heading("Google Calendar"));
        await hidden(back);
      }
      await shown(heading("Browser preferences"));
      const originalStorage = await page.evaluate(() => localStorage.getItem("timetrace_user_settings"));
      const density = page.locator('select[name="calendarDensity"]');
      const originalDensity = await density.inputValue();
      const changedDensity = originalDensity === "56" ? "72" : "56";
      await density.selectOption(changedDensity);
      await page.setViewportSize({ width: mobile ? 1440 : 390, height: 900 });
      if (!mobile) {
        await shown(directory);
        await directory.getByRole("link", { name: /^Google Calendar/ }).click();
        await shown(heading("Google Calendar"));
        await back.click();
        await shown(directory);
      }
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await density.inputValue(), changedDensity, "Resizing retains the mounted Browser draft");
      const browserLeave = mobile ? back : page.getByRole("link", { name: "AI behavior", exact: true });
      await browserLeave.focus();
      await page.keyboard.press("Enter");
      const confirmation = page.getByRole("dialog", { name: "Leave editor?", exact: true });
      await shown(confirmation);
      await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(await density.inputValue(), changedDensity, "Canceled departure retains Browser draft");
      assert.equal(await browserLeave.evaluate(node => node === document.activeElement), true, "Cancel restores launcher focus");
      assert.equal(await page.evaluate(() => localStorage.getItem("timetrace_user_settings")), originalStorage, "Cancel does not save");
      await browserLeave.click();
      await confirmation.getByRole("button", { name: "Confirm", exact: true }).click();
      if (mobile) {
        await shown(directory);
        assert.equal(await directory.getByRole("link", { name: /^Browser preferences/ }).evaluate(node => node === document.activeElement), true, "Back restores directory row focus");
        assert.equal(new URL(page.url()).searchParams.get("provider"), "synthetic");
        assert.deepEqual(new URL(page.url()).searchParams.getAll("search"), ["retained", "second"]);
        await directory.getByRole("link", { name: /^Browser preferences/ }).click();
        assert.equal(await density.inputValue(), originalDensity, "Explicit departure discards only unsaved Browser changes");
        await density.selectOption(changedDensity);
        await page.getByRole("button", { name: "Save browser preferences", exact: true }).click();
        await page.getByRole("status").filter({ hasText: "Browser preferences saved." }).waitFor();
        await back.click();
        await shown(directory);
        await directory.getByRole("link", { name: /^Browser preferences/ }).click();
        assert.equal(await density.inputValue(), changedDensity, "Browser Save remains browser-local across Back");
      } else await shown(heading("AI behavior"));

      await navigate("/settings/ai?provider=synthetic&search=retained");
      await shown(heading("AI behavior"));
      const instructions = page.getByRole("textbox", { name: /^Instructions for the Assistant/ });
      await instructions.waitFor();
      const originalInstructions = await instructions.inputValue();
      const habits = page.getByLabel("Habits", { exact: true });
      const originalHabits = await habits.isChecked();
      await instructions.fill("Synthetic unsaved instructions");
      await habits.setChecked(!originalHabits);
      const aiLeave = mobile ? back : page.getByRole("link", { name: "Providers", exact: true });
      await cancelNativeDeparture(() => aiLeave.click());
      assert.equal(await instructions.inputValue(), "Synthetic unsaved instructions", "Canceled AI departure retains its draft");
      assert.equal(await habits.isChecked(), !originalHabits, "Data access intent remains unsaved");
      assert.equal(await aiLeave.evaluate(node => node === document.activeElement), true, "Native Cancel retains AI departure focus");
      await page.getByRole("button", { name: "Cancel changes", exact: true }).click();
      assert.equal(await instructions.inputValue(), originalInstructions);
      assert.equal(await habits.isChecked(), originalHabits, "Cancel restores acknowledged consent");
      if (mobile) {
        await back.click();
        await shown(directory);
        assert.equal(await directory.getByRole("link", { name: /^AI behavior/ }).evaluate(node => node === document.activeElement), true);
        await directory.getByRole("link", { name: /^Providers/ }).click();
      } else await aiLeave.click();
      await shown(heading("Providers"));
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      const key = page.getByLabel("API key", { exact: true });
      assert.equal(await key.inputValue(), "", "Masked saved key never enters the password field");
      assert.equal(await key.getAttribute("placeholder"), "Blank keeps saved key");
      await key.fill("synthetic-unsaved-key");
      await page.getByLabel("Name", { exact: true }).fill("Synthetic unsaved provider");
      const providerLeave = mobile ? back : page.getByRole("link", { name: "AI behavior", exact: true });
      await cancelNativeDeparture(() => providerLeave.click());
      assert.equal(await key.inputValue(), "synthetic-unsaved-key");
      assert.equal(await page.getByLabel("Name", { exact: true }).inputValue(), "Synthetic unsaved provider");
      assert.equal(await providerLeave.evaluate(node => node === document.activeElement), true, "Native Cancel retains provider departure focus");
      await page.locator(".ai-provider-form").getByRole("button", { name: "Cancel", exact: true }).click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      assert.equal(await key.inputValue(), "", "Provider Cancel disposes the typed password");
      await page.getByLabel("Clear saved key on Save", { exact: true }).check();
      await page.locator(".ai-provider-form").getByRole("button", { name: "Cancel", exact: true }).click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      assert.equal(await page.getByLabel("Clear saved key on Save", { exact: true }).isChecked(), false, "Provider Cancel disposes explicit clear intent");
      await page.locator(".ai-provider-form").getByRole("button", { name: "Cancel", exact: true }).click();
      if (mobile) {
        await back.click();
        await shown(directory);
        assert.equal(await directory.getByRole("link", { name: /^Providers/ }).evaluate(node => node === document.activeElement), true);
        await directory.getByRole("link", { name: /^Google Calendar/ }).click();
      } else await navigate("/settings-preview#google-calendar");
      await shown(heading("Google Calendar"));
      await shown(page.getByRole("button", { name: "Connect Google Calendar", exact: true }));
      if (mobile) {
        await hidden(heading("Browser preferences"));
        await back.click();
        await shown(directory);
        assert.equal(await directory.getByRole("link", { name: /^Google Calendar/ }).evaluate(node => node === document.activeElement), true);
        await page.goBack();
        await shown(heading("Google Calendar"));
        await page.goForward();
        await shown(directory);
        await navigate("/settings-preview?google=failed#google-calendar");
        await shown(page.getByRole("alert").filter({ hasText: "Google consent did not complete" }));
        await hidden(directory);
      } else await shown(heading("Browser preferences"));
      await navigate("/settings?category=providers&provider=synthetic&search=retained");
      await shown(heading("Providers"));
      assert.equal(new URL(page.url()).searchParams.get("provider"), "synthetic");
      assert.equal(new URL(page.url()).searchParams.get("search"), "retained");
      assert.deepEqual(writes, [], "Directory, Back, canceled drafts and non-idle Browser Save make no daemon writes");
      assert.deepEqual(errors, []);
      results.push({ width, passed: true, writes, errors, providerReads });
    } finally { await context.close(); }
  }
  return results;
}
