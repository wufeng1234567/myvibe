import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeTrayPopoverBounds,
  detectTaskbarEdge,
  TRAY_POPOVER_GAP,
  TRAY_POPOVER_SIZE,
  type TrayRect
} from "../src/shared/trayBounds.js";

const WORK_AREA: TrayRect = { x: 0, y: 0, width: 1920, height: 1032 };

describe("tray popover bounds positioning", () => {
  it("pins centered above tray icon with 8px gap for bottom taskbar", () => {
    const tray: TrayRect = { x: 1600, y: 1040, width: 32, height: 32 };
    const result = computeTrayPopoverBounds(tray, { x: 1616, y: 1056 }, WORK_AREA);

    assert.equal(result.edge, "bottom");
    assert.equal(result.width, TRAY_POPOVER_SIZE.width);
    assert.equal(result.height, TRAY_POPOVER_SIZE.height);
    assert.equal(result.x, 1616 - TRAY_POPOVER_SIZE.width / 2);
    assert.equal(result.y, WORK_AREA.height - TRAY_POPOVER_SIZE.height - TRAY_POPOVER_GAP);
  });

  it("pins below tray icon for top taskbar", () => {
    const workArea: TrayRect = { x: 0, y: 40, width: 1920, height: 1040 };
    const tray: TrayRect = { x: 1500, y: 4, width: 28, height: 32 };
    const result = computeTrayPopoverBounds(tray, { x: 1514, y: 20 }, workArea);

    assert.equal(result.edge, "top");
    assert.equal(result.x, 1514 - TRAY_POPOVER_SIZE.width / 2);
    assert.equal(result.y, workArea.y + TRAY_POPOVER_GAP);
  });

  it("pins right of tray icon for left taskbar and left of tray icon for right taskbar", () => {
    const leftWorkArea: TrayRect = { x: 64, y: 0, width: 1856, height: 1080 };
    const leftTray: TrayRect = { x: 16, y: 920, width: 32, height: 32 };
    const leftResult = computeTrayPopoverBounds(leftTray, { x: 32, y: 936 }, leftWorkArea);

    assert.equal(leftResult.edge, "left");
    assert.equal(leftResult.x, leftWorkArea.x + TRAY_POPOVER_GAP);
    assert.equal(leftResult.y, leftWorkArea.height - TRAY_POPOVER_SIZE.height - TRAY_POPOVER_GAP);

    const rightWorkArea: TrayRect = { x: 0, y: 0, width: 1856, height: 1080 };
    const rightTray: TrayRect = { x: 1868, y: 500, width: 32, height: 32 };
    const rightResult = computeTrayPopoverBounds(rightTray, { x: 1884, y: 516 }, rightWorkArea);

    assert.equal(rightResult.edge, "right");
    assert.equal(rightResult.x, rightWorkArea.width - TRAY_POPOVER_SIZE.width - TRAY_POPOVER_GAP);
    assert.equal(rightResult.y, 516 - TRAY_POPOVER_SIZE.height / 2);
  });

  it("clamps cleanly inside workArea near corners and on small screens", () => {
    const cornerTray: TrayRect = { x: 1900, y: 1040, width: 20, height: 32 };
    const clamped = computeTrayPopoverBounds(cornerTray, { x: 1910, y: 1056 }, WORK_AREA);

    assert.equal(
      clamped.x,
      WORK_AREA.width - TRAY_POPOVER_SIZE.width - TRAY_POPOVER_GAP
    );
    assert.ok(clamped.y >= WORK_AREA.y + TRAY_POPOVER_GAP);

    const tinyWorkArea: TrayRect = { x: 100, y: 50, width: 300, height: 400 };
    const tinyResult = computeTrayPopoverBounds(null, { x: 250, y: 440 }, tinyWorkArea);
    assert.equal(tinyResult.width, 300);
    assert.equal(tinyResult.height, 400);
    assert.equal(tinyResult.x, 100);
    assert.equal(tinyResult.y, 50);
  });

  it("detects nearest edge for auto-hidden taskbars and falls back to cursor on invalid trayBounds", () => {
    assert.equal(detectTaskbarEdge({ x: 500, y: 1020 }, WORK_AREA), "bottom");
    assert.equal(detectTaskbarEdge({ x: 500, y: 10 }, WORK_AREA), "top");
    assert.equal(detectTaskbarEdge({ x: 10, y: 500 }, WORK_AREA), "left");
    assert.equal(detectTaskbarEdge({ x: 1910, y: 500 }, WORK_AREA), "right");

    const invalidTray: TrayRect = { x: 10, y: 10, width: 0, height: 0 };
    const fromCursor = computeTrayPopoverBounds(invalidTray, { x: 1700, y: 1025 }, WORK_AREA);
    assert.equal(fromCursor.edge, "bottom");
    assert.equal(
      fromCursor.x,
      1700 - TRAY_POPOVER_SIZE.width / 2
    );
    assert.equal(fromCursor.y, 1025 - TRAY_POPOVER_SIZE.height - TRAY_POPOVER_GAP);
  });
});
