import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  batchSetValues,
  readStoredNumber,
  readStoredStringSet,
  toggleSetValue,
} from '@/components/workbench/WorkbenchPrimitives';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

describe('WorkbenchPrimitives helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('toggleSetValue', () => {
    it('adds missing value and removes existing value without mutating original set', () => {
      const initial = new Set(['a', 'b']);

      const added = toggleSetValue(initial, 'c');
      expect(Array.from(added)).toEqual(['a', 'b', 'c']);
      expect(Array.from(initial)).toEqual(['a', 'b']);

      const removed = toggleSetValue(initial, 'a');
      expect(Array.from(removed)).toEqual(['b']);
      expect(Array.from(initial)).toEqual(['a', 'b']);
    });
  });

  describe('batchSetValues', () => {
    it('adds or removes multiple values immutably', () => {
      const initial = new Set(['a', 'b']);

      const added = batchSetValues(initial, ['b', 'c', 'd'], true);
      expect(Array.from(added)).toEqual(['a', 'b', 'c', 'd']);
      expect(Array.from(initial)).toEqual(['a', 'b']);

      const removed = batchSetValues(added, ['a', 'c', 'missing'], false);
      expect(Array.from(removed)).toEqual(['b', 'd']);
      expect(Array.from(added)).toEqual(['a', 'b', 'c', 'd']);
    });
  });

  describe('readStoredNumber', () => {
    it('returns parsed integer within bounds', () => {
      localStorage.setItem('maxCount', '42');
      expect(readStoredNumber('maxCount', 20, 4, 300)).toBe(42);
    });

    it('clamps out-of-range values to [min, max]', () => {
      localStorage.setItem('tooLow', '1');
      localStorage.setItem('tooHigh', '999');
      localStorage.setItem('negative', '-15');

      expect(readStoredNumber('tooLow', 20, 4, 300)).toBe(4);
      expect(readStoredNumber('tooHigh', 20, 4, 300)).toBe(300);
      expect(readStoredNumber('negative', 20, 4, 300)).toBe(4);
    });

    it('returns fallback when key is missing, non-numeric, or storage throws', () => {
      expect(readStoredNumber('missing', 24, 4, 300)).toBe(24);

      localStorage.setItem('bad', 'not-a-number');
      expect(readStoredNumber('bad', 24, 4, 300)).toBe(24);

      vi.stubGlobal('localStorage', {
        getItem: () => {
          throw new Error('storage unavailable');
        },
      });
      expect(readStoredNumber('bad', 24, 4, 300)).toBe(24);
    });
  });

  describe('readStoredStringSet', () => {
    const validIds = new Set(['daisy:red', 'daisy:pastel_pink', 'rose:blue']);

    it('filters non-string items and unknown IDs while preserving valid entries', () => {
      localStorage.setItem(
        'owned',
        JSON.stringify(['daisy:red', 123, null, { id: 'rose:blue' }, 'unknown:id', 'rose:blue']),
      );

      const result = readStoredStringSet('owned', validIds);
      expect(Array.from(result)).toEqual(['daisy:red', 'rose:blue']);
    });

    it('applies legacy ID migration before validating against validIds', () => {
      const migrate = (id: string) => {
        if (id === 'daisy:champagne') return 'daisy:pastel_pink';
        if (id === 'daisy:obsolete') return 'daisy:removed_color';
        return id;
      };
      localStorage.setItem(
        'owned',
        JSON.stringify(['daisy:champagne', 'daisy:pastel_pink', 'daisy:obsolete', 'daisy:red']),
      );

      const result = readStoredStringSet('owned', validIds, () => new Set(['fallback']), migrate);
      expect(Array.from(result)).toEqual(['daisy:pastel_pink', 'daisy:red']);
    });

    it('returns fallback when stored JSON is corrupt, non-array, missing, or storage throws', () => {
      const fallback = () => new Set(['daisy:red']);

      expect(Array.from(readStoredStringSet('missing', validIds, fallback))).toEqual(['daisy:red']);

      localStorage.setItem('corrupt', '{not-valid-json');
      expect(Array.from(readStoredStringSet('corrupt', validIds, fallback))).toEqual(['daisy:red']);

      localStorage.setItem('notArray', JSON.stringify({ ids: ['daisy:red'] }));
      expect(Array.from(readStoredStringSet('notArray', validIds, fallback))).toEqual(['daisy:red']);

      vi.stubGlobal('localStorage', {
        getItem: () => {
          throw new Error('storage unavailable');
        },
      });
      expect(Array.from(readStoredStringSet('corrupt', validIds, fallback))).toEqual(['daisy:red']);
    });
  });
});
