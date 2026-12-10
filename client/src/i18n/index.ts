import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import zhCN from './locales/zh-CN';

/**
 * 支持的语言配置
 * - key: MXU 使用的语言代码（BCP 47 格式）
 * - interfaceKey: interface.json 翻译文件中使用的语言键（ProjectInterface V2 协议规范）
 */
export const SUPPORTED_LANGUAGES = {
  'zh-CN': { interfaceKey: 'zh_cn' },
  'zh-TW': { interfaceKey: 'zh_tw' },
  'en-US': { interfaceKey: 'en_us' },
  'ja-JP': { interfaceKey: 'ja_jp' },
  'ko-KR': { interfaceKey: 'ko_kr' },
} as const;

export type SupportedLanguage = keyof typeof SUPPORTED_LANGUAGES;
export type LanguagePreference = SupportedLanguage | 'system';

const DEFAULT_BUNDLED_LANGUAGE: SupportedLanguage = 'zh-CN';

const LOCALE_LOADERS: Record<
  Exclude<SupportedLanguage, typeof DEFAULT_BUNDLED_LANGUAGE>,
  () => Promise<{ default: Record<string, unknown> }>
> = {
  'zh-TW': () => import('./locales/zh-TW'),
  'en-US': () => import('./locales/en-US'),
  'ja-JP': () => import('./locales/ja-JP'),
  'ko-KR': () => import('./locales/ko-KR'),
};

const inFlightLoads = new Map<SupportedLanguage, Promise<void>>();
let languageSwitchSeq = 0;
let lastApplyPromise: Promise<boolean> = Promise.resolve(true);

/** 获取所有支持的语言列表 */
export const getSupportedLanguages = (): SupportedLanguage[] => {
  return Object.keys(SUPPORTED_LANGUAGES) as SupportedLanguage[];
};

/** 尝试从浏览器/系统语言推断一个支持的语言 */
export const detectSystemLanguage = (): SupportedLanguage => {
  const candidates: string[] = [];

  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages)) candidates.push(...navigator.languages);
    if (navigator.language) candidates.push(navigator.language);
  }

  for (const c of candidates) {
    if (c in SUPPORTED_LANGUAGES) return c as SupportedLanguage;
  }

  for (const c of candidates) {
    const prefix = c.split('-')[0];
    const matched = getSupportedLanguages().find((lang) => lang.startsWith(prefix));
    if (matched) return matched;
  }

  return 'en-US';
};

/** 将语言偏好解析为实际使用的语言（i18n/label 等需要具体语言） */
export const resolveLanguagePreference = (pref: LanguagePreference): SupportedLanguage => {
  return pref === 'system' ? detectSystemLanguage() : pref;
};

/** 获取 interface.json 翻译键（用于 ProjectInterface 国际化） */
export const getInterfaceLangKey = (lang: LanguagePreference | string): string => {
  const resolved = resolveLanguagePreference(
    (lang === 'system' ? 'system' : (lang as SupportedLanguage)) as LanguagePreference,
  );
  const config = SUPPORTED_LANGUAGES[resolved];
  return config?.interfaceKey ?? SUPPORTED_LANGUAGES['en-US'].interfaceKey;
};

/** 从 localStorage 读取语言偏好（可能为 system） */
export const getStoredLanguagePreference = (): LanguagePreference | null => {
  if (typeof localStorage === 'undefined') return null;
  try {
    const stored = localStorage.getItem('mxu-language');
    if (!stored) return null;
    if (stored === 'system') return 'system';
    if (stored in SUPPORTED_LANGUAGES) return stored as SupportedLanguage;
  } catch {
    return null;
  }
  return null;
};

/** 按需加载并注册目标语言包（并发去重，已加载则直接返回） */
export const ensureLanguageLoaded = async (lang: SupportedLanguage): Promise<void> => {
  if (lang === DEFAULT_BUNDLED_LANGUAGE || i18n.hasResourceBundle(lang, 'translation')) {
    return;
  }
  const existing = inFlightLoads.get(lang);
  if (existing) return existing;

  const loader = LOCALE_LOADERS[lang];
  if (!loader) return;

  const task = loader()
    .then((mod) => {
      i18n.addResourceBundle(lang, 'translation', mod.default, true, true);
    })
    .finally(() => {
      inFlightLoads.delete(lang);
    });

  inFlightLoads.set(lang, task);
  return task;
};

const getInitialLanguage = (): SupportedLanguage => {
  const storedPref = getStoredLanguagePreference();
  if (storedPref) return resolveLanguagePreference(storedPref);
  return detectSystemLanguage();
};

const initialLanguage = getInitialLanguage();

i18n.use(initReactI18next).init({
  resources: {
    [DEFAULT_BUNDLED_LANGUAGE]: { translation: zhCN },
  },
  lng: DEFAULT_BUNDLED_LANGUAGE,
  fallbackLng: DEFAULT_BUNDLED_LANGUAGE,
  interpolation: {
    escapeValue: false,
  },
});

const applyLanguage = (
  resolved: SupportedLanguage,
  persistPref?: LanguagePreference,
): Promise<boolean> => {
  const seq = ++languageSwitchSeq;
  const task = (async (): Promise<boolean> => {
    try {
      await ensureLanguageLoaded(resolved);
      if (seq !== languageSwitchSeq) return true;
      await i18n.changeLanguage(resolved);
      if (seq !== languageSwitchSeq) return true;
      if (persistPref !== undefined && typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('mxu-language', persistPref);
        } catch {
          // Ignore storage quota / privacy mode failures.
        }
      }
      return true;
    } catch (err) {
      console.warn('[i18n] failed to load locale', resolved, err);
      return seq !== languageSwitchSeq;
    }
  })();
  lastApplyPromise = task;
  return task;
};

/** 等待最近一次语言切换请求完成（无论成功或回退） */
export const whenLanguageSettled = async (): Promise<void> => {
  while (true) {
    const current = lastApplyPromise;
    await current;
    if (current === lastApplyPromise) return;
  }
};

/** 首屏语言就绪 Promise（默认中文立即就绪，其他语言按需加载对应单包） */
export const i18nReady: Promise<void> =
  initialLanguage === DEFAULT_BUNDLED_LANGUAGE
    ? Promise.resolve()
    : applyLanguage(initialLanguage).then(() => undefined);

export const setLanguage = (pref: LanguagePreference): Promise<boolean> => {
  return applyLanguage(resolveLanguagePreference(pref), pref);
};

export default i18n;
