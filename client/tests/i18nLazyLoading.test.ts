import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
  };
}

describe('i18n lazy locale loading', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('navigator', { language: 'zh-CN', languages: ['zh-CN'] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps only zh-CN bundled initially and loads other locales on demand', async () => {
    const mod = await import('../src/i18n/index');
    const i18n = mod.default;
    await mod.i18nReady;

    expect(i18n.language).toBe('zh-CN');
    expect(i18n.hasResourceBundle('zh-CN', 'translation')).toBe(true);
    expect(i18n.hasResourceBundle('en-US', 'translation')).toBe(false);
    expect(i18n.hasResourceBundle('ja-JP', 'translation')).toBe(false);

    await mod.setLanguage('en-US');
    expect(i18n.language).toBe('en-US');
    expect(i18n.hasResourceBundle('en-US', 'translation')).toBe(true);
    expect(localStorage.getItem('mxu-language')).toBe('en-US');
    expect(i18n.t('common.confirm')).not.toBe('common.confirm');
  });

  it('honors the latest language choice when switching rapidly in succession', async () => {
    const mod = await import('../src/i18n/index');
    const i18n = mod.default;
    await mod.i18nReady;

    const first = mod.setLanguage('ja-JP');
    const second = mod.setLanguage('ko-KR');
    await Promise.all([first, second]);

    expect(i18n.language).toBe('ko-KR');
    expect(localStorage.getItem('mxu-language')).toBe('ko-KR');
  });

  it('preloads stored non-default locale before i18nReady resolves', async () => {
    localStorage.setItem('mxu-language', 'en-US');
    const mod = await import('../src/i18n/index');
    await mod.i18nReady;

    expect(mod.default.language).toBe('en-US');
    expect(mod.default.hasResourceBundle('en-US', 'translation')).toBe(true);
  });
});
