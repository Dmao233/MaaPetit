import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  private listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.get(type)?.delete(listener);
  }

  close() {
    this.readyState = MockWebSocket.CLOSING;
  }

  emitOpen() {
    this.readyState = MockWebSocket.OPEN;
    for (const listener of [...(this.listeners.get('open') ?? [])]) {
      listener({});
    }
  }

  emitClose(code = 1000) {
    this.readyState = MockWebSocket.CLOSED;
    for (const listener of [...(this.listeners.get('close') ?? [])]) {
      listener({ code });
    }
  }

  emitMessage(payload: unknown) {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    for (const listener of [...(this.listeners.get('message') ?? [])]) {
      listener({ data });
    }
  }
}

describe('wsService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('window', {
      location: {
        protocol: 'http:',
        hostname: '127.0.0.1',
        host: '127.0.0.1:12701',
        reload: vi.fn(),
      },
    });
  });

  afterEach(async () => {
    const wsService = await import('@/services/wsService');
    wsService.disconnect();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ignores stale close/message events from a previous socket after disconnect and reconnect', async () => {
    const wsService = await import('@/services/wsService');
    const statuses: boolean[] = [];
    const stateEvents: string[] = [];
    const unsubStatus = wsService.onConnectionStatus((connected) => statuses.push(connected));
    const unsubState = wsService.onStateChanged((id, kind) => stateEvents.push(`${id}:${kind}`));

    wsService.connect();
    expect(MockWebSocket.instances).toHaveLength(1);
    const firstSocket = MockWebSocket.instances[0];
    firstSocket.emitOpen();
    expect(wsService.isConnected()).toBe(true);

    // disconnect() closes asynchronously; reconnect happens before the old socket emits close.
    wsService.disconnect();
    wsService.connect();
    expect(MockWebSocket.instances).toHaveLength(2);
    const secondSocket = MockWebSocket.instances[1];
    secondSocket.emitOpen();
    expect(wsService.isConnected()).toBe(true);

    // Delayed close and stray message from the superseded socket must not affect the active socket.
    firstSocket.emitClose(1000);
    firstSocket.emitMessage({
      type: 'state-changed',
      payload: { instance_id: 'stale', kind: 'status' },
    });

    expect(wsService.isConnected()).toBe(true);
    expect(stateEvents).toEqual([]);

    // No spurious reconnect timer should spawn a third socket.
    vi.advanceTimersByTime(5000);
    expect(MockWebSocket.instances).toHaveLength(2);

    // The active socket continues delivering events normally.
    secondSocket.emitMessage({
      type: 'state-changed',
      payload: { instance_id: 'live', kind: 'status' },
    });
    expect(stateEvents).toEqual(['live:status']);
    expect(statuses.at(-1)).toBe(true);

    unsubStatus();
    unsubState();
  });

  it('isolates subscriber errors so other listeners still receive messages and connection updates', async () => {
    const wsService = await import('@/services/wsService');
    const receivedCallbacks: string[] = [];
    const receivedStatuses: boolean[] = [];

    const unsubBadCb = wsService.onMaaCallback(() => {
      throw new Error('subscriber crash');
    });
    const unsubGoodCb = wsService.onMaaCallback((msg, details) => {
      receivedCallbacks.push(`${msg}|${details}`);
    });
    const unsubBadStatus = wsService.onConnectionStatus(() => {
      throw new Error('status subscriber crash');
    });
    const unsubGoodStatus = wsService.onConnectionStatus((connected) => {
      receivedStatuses.push(connected);
    });

    wsService.connect();
    const socket = MockWebSocket.instances[0];
    expect(() => socket.emitOpen()).not.toThrow();
    expect(receivedStatuses).toEqual([true]);

    expect(() =>
      socket.emitMessage({
        type: 'maa-callback',
        payload: { message: 'Task.Succeeded', details: '{}' },
      }),
    ).not.toThrow();
    expect(receivedCallbacks).toEqual(['Task.Succeeded|{}']);

    unsubBadCb();
    unsubGoodCb();
    unsubBadStatus();
    unsubGoodStatus();
  });
});
