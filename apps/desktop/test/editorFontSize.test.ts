import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampEditorFontSize,
  DEFAULT_EDITOR_FONT_SIZE,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  stepEditorFontSize
} from "../src/renderer/src/utils/editorFontSize.js";

describe("editorFontSize", () => {
  it("clamps below min, above max, and rounds fractional sizes", () => {
    assert.equal(clampEditorFontSize(8), MIN_EDITOR_FONT_SIZE);
    assert.equal(clampEditorFontSize(30), MAX_EDITOR_FONT_SIZE);
    assert.equal(clampEditorFontSize(15.6), 16);
    assert.equal(clampEditorFontSize(15.2), 15);
  });

  it("falls back to default for non-finite or non-numeric inputs", () => {
    assert.equal(clampEditorFontSize(undefined), DEFAULT_EDITOR_FONT_SIZE);
    assert.equal(clampEditorFontSize(null), DEFAULT_EDITOR_FONT_SIZE);
    assert.equal(clampEditorFontSize(Number.NaN), DEFAULT_EDITOR_FONT_SIZE);
    assert.equal(clampEditorFontSize(Number.POSITIVE_INFINITY), DEFAULT_EDITOR_FONT_SIZE);
    assert.equal(clampEditorFontSize("18"), DEFAULT_EDITOR_FONT_SIZE);
    assert.equal(clampEditorFontSize("invalid", 17), 17);
  });

  it("steps font size within [MIN, MAX] boundaries", () => {
    assert.equal(stepEditorFontSize(14, 1), 15);
    assert.equal(stepEditorFontSize(14, -1), 13);
    assert.equal(stepEditorFontSize(MIN_EDITOR_FONT_SIZE, -1), MIN_EDITOR_FONT_SIZE);
    assert.equal(stepEditorFontSize(MAX_EDITOR_FONT_SIZE, 1), MAX_EDITOR_FONT_SIZE);
    assert.equal(stepEditorFontSize(undefined, 2), 16);
    assert.equal(stepEditorFontSize(16, Number.NaN), 16);
  });
});
