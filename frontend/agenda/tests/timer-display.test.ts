import assert from "node:assert/strict";
import test from "node:test";
import { formatTimerElapsed } from "../src/timer-display.ts";

test("a receipt without display measurements does not make up elapsed time", () => {
  assert.equal(formatTimerElapsed(undefined, false), "Elapsed unavailable");
});

test("only a successful current display read shows an unqualified measured clock", () => {
  assert.equal(formatTimerElapsed(92.8, false), "1:32 elapsed · last known");
  assert.equal(formatTimerElapsed(92.8, true), "1:32 elapsed");
});
