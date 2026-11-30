import assert from "node:assert/strict";
import test from "node:test";
import { completeTaskTag, taskTagCatalog } from "../src/tasks/tag-completion.ts";

const tags = taskTagCatalog([{ tags: "#backend #café #review-notes" }, { tags: "#backend #review #other" }, {}]);

test("task tag catalog uses existing saved defaults, not duplicate or untagged words", () => {
  assert.deepEqual(taskTagCatalog([{ tags: "#work no-tag #" }, { tags: "#work   #personal" }]), ["#personal", "#work"]);
});

test("title completion replaces the hashtag at the caret and leaves other quick-add syntax intact", () => {
  assert.equal(completeTaskTag("Check café", 10, tags, true), undefined);
  assert.deepEqual(completeTaskTag("Check #", 7, tags, true)?.options, ["#backend", "#café", "#other", "#review"]);
  const draft = "Check #bzzz [30m] #other";
  assert.deepEqual(completeTaskTag(draft, "Check #b".length, tags, true)?.apply("#backend"), {
    value: "Check #backend [30m] #other", caret: "Check #backend ".length,
  });
});

test("default tags complete a bare token without suggesting tags already entered", () => {
  const draft = "#review RE #backend";
  assert.deepEqual(completeTaskTag(draft, "#review RE".length, tags, false)?.options, ["#review-notes"]);
  assert.deepEqual(completeTaskTag(draft, "#review RE".length, tags, false)?.apply("#review-notes"), {
    value: "#review #review-notes #backend", caret: "#review #review-notes ".length,
  });
});
