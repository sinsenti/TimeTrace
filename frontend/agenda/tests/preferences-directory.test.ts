import assert from "node:assert/strict";
import { test } from "node:test";
import { mobilePreferencesCategory, preferencesCategories, preferencesCategoryHref, preferencesDirectoryHref } from "../src/preferences/directory.ts";

test("phone Preferences defaults to the directory and resolves existing category and Google links", () => {
  assert.equal(mobilePreferencesCategory("", ""), "directory");
  assert.equal(mobilePreferencesCategory("?search=synthetic&provider=fake", ""), "directory");
  assert.equal(mobilePreferencesCategory("?category=browser", ""), "browser");
  assert.equal(mobilePreferencesCategory("?category=old-browser", ""), "browser");
  assert.equal(mobilePreferencesCategory("?category=ai&provider=fake&search=synthetic", ""), "ai");
  assert.equal(mobilePreferencesCategory("?category=providers&provider=fake", ""), "providers");
  assert.equal(mobilePreferencesCategory("", "#google-calendar"), "google");
  assert.equal(mobilePreferencesCategory("?google=complete", "#google-calendar"), "google");
  assert.equal(mobilePreferencesCategory("?google=failed", ""), "google");
  assert.equal(mobilePreferencesCategory("?category=google", ""), "google");
  assert.equal(mobilePreferencesCategory("", "#preferences-category-ai"), "directory");
});

test("category and explicit Back links retain unrelated and repeated query parameters", () => {
  const search = "?provider=fake&search=synthetic&search=second&assistant_chat=synthetic-chat";
  for (const { id } of preferencesCategories) {
    const editor = new URL(preferencesCategoryHref(search, id), "https://example.test");
    assert.equal(mobilePreferencesCategory(editor.search, editor.hash), id);
    assert.equal(editor.searchParams.get("provider"), "fake");
    assert.deepEqual(editor.searchParams.getAll("search"), ["synthetic", "second"]);
    assert.equal(editor.searchParams.get("assistant_chat"), "synthetic-chat");
    const back = new URL(preferencesDirectoryHref(editor.search, id), editor);
    assert.equal(mobilePreferencesCategory(back.search, back.hash), "directory");
    assert.equal(back.hash, `#preferences-category-${id}`);
    assert.equal(back.search, search);
  }
});

test("navigation does not replay a Google consent callback or inherit a previous category", () => {
  assert.equal(preferencesCategoryHref("?category=ai&google=complete", "google"), "/settings-preview#google-calendar");
  assert.equal(preferencesCategoryHref("?category=ai&google=failed", "browser"), "/settings-preview?category=browser");
  assert.equal(preferencesDirectoryHref("?category=providers&google=failed", "providers"), "/settings-preview#preferences-category-providers");
});
