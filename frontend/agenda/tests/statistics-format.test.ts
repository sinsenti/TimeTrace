import assert from "node:assert/strict";
import test from "node:test";
import { formatReportCell, formatTileValue } from "../src/statistics/format.ts";

test("structured data cells keep the current two-decimal, unitless display", () => {
  assert.equal(formatReportCell(1 / 60), "0.02");
  assert.equal(formatReportCell(1 / 30), "0.03");
  assert.equal(formatReportCell(1.005), "1.01");
  assert.equal(formatReportCell(2.5), "2.5");
  assert.equal(formatReportCell(1_234.567), "1234.57");
});

test("comparison cells keep the sign of small changes and distinguish zero from missing", () => {
  assert.equal(formatReportCell(1 / 60, "delta"), "+0.02");
  assert.equal(formatReportCell(-1 / 60, "delta"), "-0.02");
  assert.equal(formatReportCell(-100 / 3, "percent"), "-33.33%");
  for (const zero of [0, -0]) {
    assert.equal(formatReportCell(zero), "0");
    assert.equal(formatReportCell(zero, "delta"), "0");
    assert.equal(formatReportCell(zero, "percent"), "0%");
    assert.equal(formatTileValue(zero, "hours"), "0h");
  }
  for (const missing of [null, undefined, Infinity, -Infinity, NaN]) {
    assert.equal(formatReportCell(missing), "n/a");
    assert.equal(formatReportCell(missing, "delta"), "n/a");
    assert.equal(formatReportCell(missing, "percent"), "n/a");
    assert.equal(formatTileValue(missing, "minutes"), "n/a");
  }
});

test("compact tiles keep the current precision and suffix for each measure unit", () => {
  assert.equal(formatTileValue(1.247, "hours"), "1.2h");
  assert.equal(formatTileValue(12.345, "minutes"), "12.3m");
  assert.equal(formatTileValue(64.26, "percent"), "64.3%");
  assert.equal(formatTileValue(12.6, "count"), "13");
  assert.equal(formatTileValue(1.247, "score"), "1.25");
  assert.equal(formatTileValue(1.247), "1.25");
  assert.equal(formatTileValue(1.25, "hours", true), "+1.3h");
  assert.equal(formatTileValue(-1.25, "hours", true), "-1.3h");
});
