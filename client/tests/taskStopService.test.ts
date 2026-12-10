import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockMaaService = {
  stopTask: vi.fn(),
  isRunning: vi.fn(),
  getAllStates: vi.fn(),
  stopAgent: vi.fn(),
};

const mockIsTauri = vi.fn(() => true);

const mockStoreState = {
  projectInterface: { agent: { child_exec: 'python' } },
  updateInstance: vi.fn(),
  setInstanceTaskStatus: vi.fn(),
  setInstanceCurrentTaskId: vi.fn(),
  clearScheduleExecution: vi.fn(),
};

vi.mock('../src/services/maaService', () => ({
  maaService: mockMaaService,
}));

vi.mock('@/stores/appStore', () => ({
  useAppStore: {
    getState: () => mockStoreState,
  },
}));

vi.mock('@/utils/paths', () => ({
  isTauri: () => mockIsTauri(),
}));

describe('taskStopService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    mockIsTauri.mockReset();
    mockIsTauri.mockReturnValue(true);
    mockMaaService.stopTask.mockReset();
    mockMaaService.isRunning.mockReset();
    mockMaaService.getAllStates.mockReset();
    mockMaaService.stopAgent.mockReset();
    mockStoreState.updateInstance.mockReset();
    mockStoreState.setInstanceTaskStatus.mockReset();
    mockStoreState.setInstanceCurrentTaskId.mockReset();
    mockStoreState.clearScheduleExecution.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries polling when maaService.isRunning throws transiently and completes stop cleanly', async () => {
    mockMaaService.stopTask.mockResolvedValue(undefined);
    mockMaaService.isRunning
      .mockRejectedValueOnce(new Error('transient IPC glitch'))
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    mockMaaService.stopAgent.mockResolvedValue(undefined);

    const { stopInstanceTasks, consumeManualStopRequested } = await import(
      '@/services/taskStopService'
    );

    const promise = stopInstanceTasks('inst-1');
    await vi.advanceTimersByTimeAsync(300);
    await expect(promise).resolves.toBe(true);

    expect(mockMaaService.isRunning).toHaveBeenCalledTimes(3);
    expect(mockMaaService.stopAgent).toHaveBeenCalledWith('inst-1');
    expect(mockStoreState.updateInstance).toHaveBeenCalledWith('inst-1', { isRunning: false });
    expect(consumeManualStopRequested('inst-1')).toBe(true);
  });

  it('still cleans up UI task state if stopAgent fails after backend task already stopped', async () => {
    mockMaaService.stopTask.mockResolvedValue(undefined);
    mockMaaService.isRunning.mockResolvedValue(false);
    mockMaaService.stopAgent.mockRejectedValue(new Error('agent already exited'));

    const { stopInstanceTasks, consumeManualStopRequested } = await import(
      '@/services/taskStopService'
    );

    await expect(stopInstanceTasks('inst-2')).resolves.toBe(true);

    expect(mockStoreState.updateInstance).toHaveBeenCalledWith('inst-2', { isRunning: false });
    expect(mockStoreState.setInstanceTaskStatus).toHaveBeenCalledWith('inst-2', null);
    expect(mockStoreState.setInstanceCurrentTaskId).toHaveBeenCalledWith('inst-2', null);
    expect(mockStoreState.clearScheduleExecution).toHaveBeenCalledWith('inst-2');
    expect(consumeManualStopRequested('inst-2')).toBe(true);
  });

  it('clears manualStopRequests when polling never recovers before timeout', async () => {
    mockMaaService.stopTask.mockResolvedValue(undefined);
    mockMaaService.isRunning.mockRejectedValue(new Error('backend unreachable'));

    const { stopInstanceTasks, consumeManualStopRequested } = await import(
      '@/services/taskStopService'
    );

    const promise = stopInstanceTasks('inst-3');
    await vi.advanceTimersByTimeAsync(9000);
    await expect(promise).resolves.toBe(false);

    expect(mockStoreState.updateInstance).not.toHaveBeenCalled();
    expect(consumeManualStopRequested('inst-3')).toBe(false);
  });

  it('rethrows stopTask error and skips cleanup in Tauri when isRunning rejects', async () => {
    mockIsTauri.mockReturnValue(true);
    mockMaaService.stopTask.mockRejectedValue(new Error('IPC stop failed'));
    mockMaaService.isRunning.mockRejectedValue(new Error('IPC status failed'));

    const { stopInstanceTasks, consumeManualStopRequested } = await import(
      '@/services/taskStopService'
    );

    await expect(stopInstanceTasks('inst-tauri-err')).rejects.toThrow('IPC stop failed');

    expect(mockMaaService.isRunning).toHaveBeenCalledWith('inst-tauri-err');
    expect(mockMaaService.stopAgent).not.toHaveBeenCalled();
    expect(mockStoreState.updateInstance).not.toHaveBeenCalled();
    expect(mockStoreState.setInstanceTaskStatus).not.toHaveBeenCalled();
    expect(mockStoreState.setInstanceCurrentTaskId).not.toHaveBeenCalled();
    expect(mockStoreState.clearScheduleExecution).not.toHaveBeenCalled();
    expect(consumeManualStopRequested('inst-tauri-err')).toBe(false);
  });

  it('rethrows stopTask error and skips cleanup in WebUI when getAllStates returns null', async () => {
    mockIsTauri.mockReturnValue(false);
    mockMaaService.stopTask.mockRejectedValue(new Error('Failed to fetch'));
    mockMaaService.getAllStates.mockResolvedValue(null);
    mockMaaService.stopAgent.mockRejectedValue(new Error('Failed to fetch'));

    const { stopInstanceTasks, consumeManualStopRequested } = await import(
      '@/services/taskStopService'
    );

    await expect(stopInstanceTasks('inst-web-err')).rejects.toThrow('Failed to fetch');

    expect(mockMaaService.getAllStates).toHaveBeenCalledTimes(1);
    expect(mockMaaService.isRunning).not.toHaveBeenCalled();
    expect(mockMaaService.stopAgent).not.toHaveBeenCalled();
    expect(mockStoreState.updateInstance).not.toHaveBeenCalled();
    expect(mockStoreState.setInstanceTaskStatus).not.toHaveBeenCalled();
    expect(mockStoreState.setInstanceCurrentTaskId).not.toHaveBeenCalled();
    expect(mockStoreState.clearScheduleExecution).not.toHaveBeenCalled();
    expect(consumeManualStopRequested('inst-web-err')).toBe(false);
  });

  it('retries polling in WebUI when getAllStates returns null instead of falsely marking stopped', async () => {
    mockIsTauri.mockReturnValue(false);
    mockMaaService.stopTask.mockResolvedValue(undefined);
    mockMaaService.getAllStates
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        instances: { 'inst-web-poll': { isRunning: true } },
      })
      .mockResolvedValueOnce({
        instances: { 'inst-web-poll': { isRunning: false } },
      });
    mockMaaService.stopAgent.mockResolvedValue(undefined);

    const { stopInstanceTasks, consumeManualStopRequested } = await import(
      '@/services/taskStopService'
    );

    const promise = stopInstanceTasks('inst-web-poll');
    await vi.advanceTimersByTimeAsync(300);
    await expect(promise).resolves.toBe(true);

    expect(mockMaaService.getAllStates).toHaveBeenCalledTimes(3);
    expect(mockMaaService.stopAgent).toHaveBeenCalledWith('inst-web-poll');
    expect(mockStoreState.updateInstance).toHaveBeenCalledWith('inst-web-poll', {
      isRunning: false,
    });
    expect(consumeManualStopRequested('inst-web-poll')).toBe(true);
  });
});
