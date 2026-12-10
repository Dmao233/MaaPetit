import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockMaaService = {
  stopTask: vi.fn(),
  isRunning: vi.fn(),
  stopAgent: vi.fn(),
};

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
  isTauri: () => false,
}));

describe('taskStopService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    mockMaaService.stopTask.mockReset();
    mockMaaService.isRunning.mockReset();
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
});
