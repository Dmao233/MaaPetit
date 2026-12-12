import { describe, expect, it } from 'vitest';

import { defaultWindowSize } from '@/types/config';
import {
  resolveRestoredWindowBounds,
  type MonitorLike,
} from '@/utils/windowBounds';

function makeMonitor(params: {
  x?: number;
  y?: number;
  width: number;
  height: number;
  workAreaX?: number;
  workAreaY?: number;
  workAreaWidth?: number;
  workAreaHeight?: number;
  scaleFactor?: number;
  omitWorkArea?: boolean;
}): MonitorLike {
  const x = params.x ?? 0;
  const y = params.y ?? 0;
  const base: MonitorLike = {
    name: 'display',
    position: { x, y },
    size: { width: params.width, height: params.height },
    scaleFactor: params.scaleFactor ?? 1,
  };
  if (!params.omitWorkArea) {
    base.workArea = {
      position: { x: params.workAreaX ?? x, y: params.workAreaY ?? y },
      size: {
        width: params.workAreaWidth ?? params.width,
        height: params.workAreaHeight ?? params.height,
      },
    };
  }
  return base;
}

describe('resolveRestoredWindowBounds', () => {
  it('fixes #320 repro: window hidden behind 48px right-side taskbar on 1280x720 RDP screen', () => {
    const rdpMonitor = makeMonitor({
      width: 1280,
      height: 720,
      workAreaX: 0,
      workAreaY: 0,
      workAreaWidth: 1232,
      workAreaHeight: 720,
      scaleFactor: 1,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 1311, height: 822 },
      savedPosition: { x: 1241, y: 521 },
      defaultSize: defaultWindowSize,
      monitors: [rdpMonitor],
      primaryMonitor: rdpMonitor,
    });

    expect(result.size).toEqual({ width: 1232, height: 720 });
    expect(result.position).toEqual({ x: 0, y: 0 });
    expect(result.sizeAdjusted).toBe(true);
    expect(result.positionAdjusted).toBe(true);
    expect(result.centered).toBe(true);
  });

  it('rejects windows with only 1px inside workArea and centers them', () => {
    const monitor = makeMonitor({
      width: 1280,
      height: 720,
      workAreaWidth: 1232,
      workAreaHeight: 720,
      scaleFactor: 1,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 900, height: 600 },
      savedPosition: { x: 1231, y: 521 },
      defaultSize: defaultWindowSize,
      monitors: [monitor],
      primaryMonitor: monitor,
    });

    expect(result.centered).toBe(true);
    expect(result.size).toEqual({ width: 900, height: 600 });
    expect(result.position).toEqual({ x: 166, y: 60 });
  });

  it('respects bottom taskbar, left taskbar, and top macOS menu bar offsets', () => {
    // Bottom taskbar (48px)
    const bottomBar = makeMonitor({
      width: 1280,
      height: 720,
      workAreaX: 0,
      workAreaY: 0,
      workAreaWidth: 1280,
      workAreaHeight: 672,
    });
    const bottomResult = resolveRestoredWindowBounds({
      savedSize: { width: 1000, height: 700 },
      savedPosition: { x: 100, y: 200 },
      defaultSize: defaultWindowSize,
      monitors: [bottomBar],
      primaryMonitor: bottomBar,
    });
    expect(bottomResult.size).toEqual({ width: 1000, height: 672 });
    expect(bottomResult.position).toEqual({ x: 100, y: 0 });

    // Left taskbar (64px)
    const leftBar = makeMonitor({
      width: 1280,
      height: 720,
      workAreaX: 64,
      workAreaY: 0,
      workAreaWidth: 1216,
      workAreaHeight: 720,
    });
    const leftResult = resolveRestoredWindowBounds({
      savedSize: { width: 1000, height: 600 },
      savedPosition: { x: 10, y: 50 },
      defaultSize: defaultWindowSize,
      monitors: [leftBar],
      primaryMonitor: leftBar,
    });
    expect(leftResult.centered).toBe(false);
    expect(leftResult.position).toEqual({ x: 64, y: 50 });

    // Top menu bar (32px) + bottom dock (68px)
    const macScreen = makeMonitor({
      width: 1440,
      height: 900,
      workAreaX: 0,
      workAreaY: 32,
      workAreaWidth: 1440,
      workAreaHeight: 800,
    });
    const macResult = resolveRestoredWindowBounds({
      savedSize: { width: 1000, height: 700 },
      savedPosition: { x: 200, y: 0 },
      defaultSize: defaultWindowSize,
      monitors: [macScreen],
      primaryMonitor: macScreen,
    });
    expect(macResult.centered).toBe(false);
    expect(macResult.position).toEqual({ x: 200, y: 32 });
  });

  it('converts logical window size against physical workArea across 125%, 150%, and 200% DPI', () => {
    // 1920x1080 @ 150% DPI with 60px bottom taskbar -> workArea 1920x1020 physical = 1280x680 logical
    const hidpi150 = makeMonitor({
      width: 1920,
      height: 1080,
      workAreaWidth: 1920,
      workAreaHeight: 1020,
      scaleFactor: 1.5,
    });
    const res150 = resolveRestoredWindowBounds({
      savedSize: { width: 1280, height: 800 },
      savedPosition: { x: 0, y: 0 },
      defaultSize: defaultWindowSize,
      monitors: [hidpi150],
      primaryMonitor: hidpi150,
    });
    expect(res150.size).toEqual({ width: 1280, height: 680 });
    expect(res150.position).toEqual({ x: 0, y: 0 });
    expect(res150.sizeAdjusted).toBe(true);

    // 1920x1080 @ 125% DPI with 50px bottom taskbar -> workArea 1920x1030 physical = 1536x824 logical
    const hidpi125 = makeMonitor({
      width: 1920,
      height: 1080,
      workAreaWidth: 1920,
      workAreaHeight: 1030,
      scaleFactor: 1.25,
    });
    const res125 = resolveRestoredWindowBounds({
      savedSize: { width: 1280, height: 800 },
      savedPosition: { x: 500, y: 200 },
      defaultSize: defaultWindowSize,
      monitors: [hidpi125],
      primaryMonitor: hidpi125,
    });
    // 1280 * 1.25 = 1600 physW -> maxX = 1920 - 1600 = 320; 800 * 1.25 = 1000 physH -> maxY = 1030 - 1000 = 30
    expect(res125.size).toEqual({ width: 1280, height: 800 });
    expect(res125.position).toEqual({ x: 320, y: 30 });
    expect(res125.positionAdjusted).toBe(true);

    // 2560x1600 @ 200% DPI with 64px top bar -> workArea 2560x1536 physical = 1280x768 logical
    const hidpi200 = makeMonitor({
      width: 2560,
      height: 1600,
      workAreaY: 64,
      workAreaWidth: 2560,
      workAreaHeight: 1536,
      scaleFactor: 2,
    });
    const res200 = resolveRestoredWindowBounds({
      savedSize: { width: 1280, height: 800 },
      savedPosition: undefined,
      defaultSize: defaultWindowSize,
      monitors: [hidpi200],
      primaryMonitor: hidpi200,
    });
    expect(res200.size).toEqual({ width: 1280, height: 768 });
    expect(res200.position).toEqual({ x: 0, y: 64 });
    expect(res200.centered).toBe(true);
  });

  it('handles mixed-DPI dual monitors accurately', () => {
    const primary = makeMonitor({
      x: 0,
      y: 0,
      width: 2560,
      height: 1440,
      workAreaWidth: 2560,
      workAreaHeight: 1380,
      scaleFactor: 1.5,
    });
    const secondary = makeMonitor({
      x: 2560,
      y: 0,
      width: 1280,
      height: 720,
      workAreaX: 2560,
      workAreaY: 0,
      workAreaWidth: 1280,
      workAreaHeight: 680,
      scaleFactor: 1,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 1280, height: 800 },
      savedPosition: { x: 2600, y: 100 },
      defaultSize: defaultWindowSize,
      monitors: [primary, secondary],
      primaryMonitor: primary,
    });

    // Clamped to secondary monitor's 100% DPI workArea (1280x680)
    expect(result.size).toEqual({ width: 1280, height: 680 });
    expect(result.position).toEqual({ x: 2560, y: 0 });
    expect(result.centered).toBe(false);
  });

  it('preserves valid position on a left-side negative-coordinate secondary monitor', () => {
    const leftMonitor = makeMonitor({
      x: -1920,
      y: 0,
      width: 1920,
      height: 1080,
      workAreaX: -1920,
      workAreaY: 0,
      workAreaWidth: 1920,
      workAreaHeight: 1040,
      scaleFactor: 1,
    });
    const primary = makeMonitor({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      workAreaWidth: 1920,
      workAreaHeight: 1040,
      scaleFactor: 1,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 1200, height: 800 },
      savedPosition: { x: -1600, y: 120 },
      defaultSize: defaultWindowSize,
      monitors: [leftMonitor, primary],
      primaryMonitor: primary,
    });

    expect(result.size).toEqual({ width: 1200, height: 800 });
    expect(result.position).toEqual({ x: -1600, y: 120 });
    expect(result.sizeAdjusted).toBe(false);
    expect(result.positionAdjusted).toBe(false);
    expect(result.centered).toBe(false);
  });

  it('centers window on primary workArea for Windows minimized ghost coordinates (-32000, -32000)', () => {
    const primary = makeMonitor({
      width: 1920,
      height: 1080,
      workAreaWidth: 1920,
      workAreaHeight: 1040,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 1280, height: 800 },
      savedPosition: { x: -32000, y: -32000 },
      defaultSize: defaultWindowSize,
      monitors: [primary],
      primaryMonitor: primary,
    });

    expect(result.size).toEqual({ width: 1280, height: 800 });
    expect(result.position).toEqual({ x: 320, y: 120 });
    expect(result.centered).toBe(true);
    expect(result.positionAdjusted).toBe(true);
  });

  it('clamps partially overflowing right/bottom edges back into workArea so top-right controls stay visible', () => {
    const monitor = makeMonitor({
      width: 1280,
      height: 720,
      workAreaWidth: 1232,
      workAreaHeight: 720,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 900, height: 600 },
      savedPosition: { x: 600, y: 300 },
      defaultSize: defaultWindowSize,
      monitors: [monitor],
      primaryMonitor: monitor,
    });

    expect(result.centered).toBe(false);
    expect(result.size).toEqual({ width: 900, height: 600 });
    expect(result.position).toEqual({ x: 332, y: 120 });
    expect(result.position!.x + result.size.width).toBeLessThanOrEqual(1232);
    expect(result.position!.y + result.size.height).toBeLessThanOrEqual(720);
  });

  it('preserves normal in-bounds window size and position unchanged', () => {
    const monitor = makeMonitor({
      width: 1920,
      height: 1080,
      workAreaWidth: 1920,
      workAreaHeight: 1040,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 1280, height: 800 },
      savedPosition: { x: 240, y: 100 },
      defaultSize: defaultWindowSize,
      monitors: [monitor],
      primaryMonitor: monitor,
    });

    expect(result).toEqual({
      size: { width: 1280, height: 800 },
      position: { x: 240, y: 100 },
      sizeAdjusted: false,
      positionAdjusted: false,
      centered: false,
    });
  });

  it('clamps default size and centers on first launch when workArea is smaller than defaultSize', () => {
    const smallMonitor = makeMonitor({
      width: 1280,
      height: 720,
      workAreaWidth: 1232,
      workAreaHeight: 720,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: undefined,
      savedPosition: undefined,
      defaultSize: defaultWindowSize,
      monitors: [smallMonitor],
      primaryMonitor: smallMonitor,
    });

    expect(result.size).toEqual({ width: 1232, height: 720 });
    expect(result.position).toEqual({ x: 0, y: 0 });
    expect(result.sizeAdjusted).toBe(true);
    expect(result.centered).toBe(true);
  });

  it('clamps cleanly to workArea even when workArea is smaller than MIN_WINDOW_WIDTH/HEIGHT', () => {
    const tinyMonitor = makeMonitor({
      width: 720,
      height: 480,
      workAreaWidth: 720,
      workAreaHeight: 440,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 1000, height: 700 },
      savedPosition: { x: 50, y: 50 },
      defaultSize: defaultWindowSize,
      monitors: [tinyMonitor],
      primaryMonitor: tinyMonitor,
    });

    expect(result.size).toEqual({ width: 720, height: 440 });
    expect(result.position).toEqual({ x: 0, y: 0 });
    expect(result.sizeAdjusted).toBe(true);
  });

  it('falls back to monitor position and size when workArea is absent', () => {
    const legacyMonitor = makeMonitor({
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
      omitWorkArea: true,
    });

    const result = resolveRestoredWindowBounds({
      savedSize: { width: 1311, height: 822 },
      savedPosition: { x: 1500, y: 400 },
      defaultSize: defaultWindowSize,
      monitors: [legacyMonitor],
      primaryMonitor: legacyMonitor,
    });

    expect(result.size).toEqual({ width: 1280, height: 720 });
    expect(result.position).toEqual({ x: 0, y: 0 });
    expect(result.centered).toBe(true);
  });

  it('falls back to defaultSize when savedSize is invalid and handles empty monitors safely', () => {
    const result = resolveRestoredWindowBounds({
      savedSize: { width: 0, height: Number.NaN },
      savedPosition: { x: 100, y: 100 },
      defaultSize: defaultWindowSize,
      monitors: [],
      primaryMonitor: null,
    });

    expect(result.size).toEqual(defaultWindowSize);
    expect(result.position).toEqual({ x: 100, y: 100 });
    expect(result.sizeAdjusted).toBe(true);
  });
});
