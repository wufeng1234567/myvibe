import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampFloatingSize,
  computeFloatingMaxSize,
  computeNextFloatingSize,
  type FloatingRectBounds
} from "../src/renderer/src/utils/floatingResizeMath.js";

const STAGE_BOUNDS: FloatingRectBounds = {
  stageWidth: 1000,
  stageHeight: 700,
  topOffset: 50,
  leftOffset: 12,
  margin: 12,
  minWidth: 300,
  minHeight: 220
};

describe("floatingResizeMath", () => {
  it("clamps e-axis width resize and preserves auto height when requested", () => {
    const res = computeNextFloatingSize(
      {
        axis: "e",
        startX: 452,
        startY: 300,
        startWidth: 440,
        startHeight: 560,
        bounds: STAGE_BOUNDS
      },
      612,
      480,
      true
    );

    assert.equal(res.width, 600);
    assert.equal(res.height, null);
  });

  it("keeps fixed height on e-axis resize when custom height already exists", () => {
    const res = computeNextFloatingSize(
      {
        axis: "e",
        startX: 452,
        startY: 300,
        startWidth: 440,
        startHeight: 420,
        bounds: STAGE_BOUNDS
      },
      512,
      360,
      false
    );

    assert.equal(res.width, 500);
    assert.equal(res.height, 420);
  });

  it("resizes s-axis height within [minHeight, maxHeight] while preserving width", () => {
    const grow = computeNextFloatingSize(
      {
        axis: "s",
        startX: 220,
        startY: 400,
        startWidth: 480,
        startHeight: 350,
        bounds: STAGE_BOUNDS
      },
      300,
      5000,
      true
    );
    assert.equal(grow.width, 480);
    assert.equal(grow.height, 638); // 700 - 50 - 12

    const shrink = computeNextFloatingSize(
      {
        axis: "s",
        startX: 220,
        startY: 400,
        startWidth: 480,
        startHeight: 350,
        bounds: STAGE_BOUNDS
      },
      220,
      100,
      true
    );
    assert.equal(shrink.width, 480);
    assert.equal(shrink.height, 220);
  });

  it("resizes both width and height on se-axis and enforces upper/lower bounds", () => {
    const maxCorner = computeNextFloatingSize(
      {
        axis: "se",
        startX: 452,
        startY: 450,
        startWidth: 440,
        startHeight: 400,
        bounds: STAGE_BOUNDS
      },
      1200,
      1200,
      true
    );
    assert.equal(maxCorner.width, 976); // 1000 - 12 - 12
    assert.equal(maxCorner.height, 638); // 700 - 50 - 12

    const minCorner = computeNextFloatingSize(
      {
        axis: "se",
        startX: 452,
        startY: 450,
        startWidth: 440,
        startHeight: 400,
        bounds: STAGE_BOUNDS
      },
      100,
      100,
      true
    );
    assert.equal(minCorner.width, 300);
    assert.equal(minCorner.height, 220);
  });

  it("shrinks effective minimum cleanly when stage is narrower or shorter than minWidth/minHeight", () => {
    const tightBounds: FloatingRectBounds = {
      stageWidth: 260,
      stageHeight: 210,
      topOffset: 50,
      leftOffset: 12,
      margin: 12,
      minWidth: 300,
      minHeight: 220
    };
    const limits = computeFloatingMaxSize(tightBounds);
    assert.equal(limits.maxWidth, 236);
    assert.equal(limits.minWidth, 236);
    assert.equal(limits.maxHeight, 148);
    assert.equal(limits.minHeight, 148);

    const res = computeNextFloatingSize(
      {
        axis: "se",
        startX: 248,
        startY: 198,
        startWidth: 236,
        startHeight: 148,
        bounds: tightBounds
      },
      400,
      400,
      true
    );
    assert.equal(res.width, 236);
    assert.equal(res.height, 148);
  });

  it("handles non-finite values safely in clampFloatingSize and computeNextFloatingSize", () => {
    assert.equal(clampFloatingSize(Number.NaN, 300, 600, 440), 440);
    assert.equal(clampFloatingSize(Number.POSITIVE_INFINITY, 300, 600, Number.NaN), 300);

    const res = computeNextFloatingSize(
      {
        axis: "se",
        startX: 452,
        startY: 400,
        startWidth: 440,
        startHeight: 350,
        bounds: STAGE_BOUNDS
      },
      Number.NaN,
      Number.NaN,
      true
    );
    assert.equal(res.width, 440);
    assert.equal(res.height, 350);
  });
});
