import { describe, expect, it } from 'vitest';
import {
  formatNarrowLogBadge,
  resolveNarrowAddPanelToggle,
  resolveToolbarStartState,
} from '@/utils/narrowLayout';
import {
  isValidWindowSize,
  MIN_LEFT_PANEL_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} from '@/utils/windowUtils';

describe('narrowLayout helpers', () => {
  it('formats log count badges cleanly and caps above 99', () => {
    expect(formatNarrowLogBadge(0)).toBeNull();
    expect(formatNarrowLogBadge(-5)).toBeNull();
    expect(formatNarrowLogBadge(Number.NaN)).toBeNull();
    expect(formatNarrowLogBadge(7)).toBe('7');
    expect(formatNarrowLogBadge(99)).toBe('99');
    expect(formatNarrowLogBadge(100)).toBe('99+');
    expect(formatNarrowLogBadge(420)).toBe('99+');
  });

  it('resolves toolbar start/stop button state in priority order', () => {
    const labels = {
      stopping: 'Stopping...',
      stop: 'Stop',
      starting: 'Connecting...',
      start: 'Start',
    };

    expect(
      resolveToolbarStartState({
        isStopping: true,
        isRunning: true,
        isStarting: true,
        isDisabled: false,
        labels,
      }),
    ).toEqual({ tone: 'warning', icon: 'spinner', label: 'Stopping...', disabled: true });

    expect(
      resolveToolbarStartState({
        isStopping: false,
        isRunning: true,
        isStarting: true,
        isDisabled: true,
        labels,
      }),
    ).toEqual({ tone: 'error', icon: 'stop', label: 'Stop', disabled: false });

    expect(
      resolveToolbarStartState({
        isStopping: false,
        isRunning: false,
        isStarting: true,
        isDisabled: false,
        labels,
      }),
    ).toEqual({ tone: 'success', icon: 'spinner', label: 'Connecting...', disabled: true });

    expect(
      resolveToolbarStartState({
        isStopping: false,
        isRunning: false,
        isStarting: false,
        isDisabled: true,
        labels,
      }),
    ).toEqual({ tone: 'disabled', icon: 'play', label: 'Start', disabled: true });

    expect(
      resolveToolbarStartState({
        isStopping: false,
        isRunning: false,
        isStarting: false,
        isDisabled: false,
        labels,
      }),
    ).toEqual({ tone: 'accent', icon: 'play', label: 'Start', disabled: false });
  });

  it('switches to tasks and opens add panel from non-task tabs without closing an open panel', () => {
    expect(resolveNarrowAddPanelToggle('tasks', false)).toEqual({
      nextTab: 'tasks',
      nextShowAddPanel: true,
    });
    expect(resolveNarrowAddPanelToggle('tasks', true)).toEqual({
      nextTab: 'tasks',
      nextShowAddPanel: false,
    });
    expect(resolveNarrowAddPanelToggle('logs', false)).toEqual({
      nextTab: 'tasks',
      nextShowAddPanel: true,
    });
    expect(resolveNarrowAddPanelToggle('logs', true)).toEqual({
      nextTab: 'tasks',
      nextShowAddPanel: true,
    });
    expect(resolveNarrowAddPanelToggle('assist', true)).toEqual({
      nextTab: 'tasks',
      nextShowAddPanel: true,
    });
  });

  it('accepts narrow side-monitor desktop window widths down to 480px and keeps desktop split safe', () => {
    expect(MIN_WINDOW_WIDTH).toBe(480);
    expect(isValidWindowSize(480, MIN_WINDOW_HEIGHT)).toBe(true);
    expect(isValidWindowSize(520, 720)).toBe(true);
    expect(isValidWindowSize(479, MIN_WINDOW_HEIGHT)).toBe(false);
    expect(isValidWindowSize(520, MIN_WINDOW_HEIGHT - 1)).toBe(false);
    // Desktop split-pane (>= 768px): left min + 4px resizer + 240px right min must fit
    expect(MIN_LEFT_PANEL_WIDTH + 4 + 240).toBeLessThanOrEqual(768);
  });
});
