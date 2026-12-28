import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  isLang,
  translate,
  type Lang,
  type TranslationKey,
} from './i18nDict';
import { langFromPathname, siteBasePath } from './site';

export const LANG_STORAGE_KEY = 'openrank:lang';

export type TranslateFn = (
  key: TranslationKey,
  vars?: Record<string, string | number>,
) => string;

export interface I18nContextValue {
  lang: Lang;
  setLang: (next: Lang) => void;
  toggleLang: () => void;
  t: TranslateFn;
}

function readUrlLang(): Lang | null {
  if (typeof window === 'undefined') return null;
  try {
    const searchLang = new URLSearchParams(window.location.search).get('lang');
    if (isLang(searchLang)) return searchLang;
    const hash = window.location.hash || '';
    const queryIndex = hash.indexOf('?');
    if (queryIndex >= 0) {
      const hashLang = new URLSearchParams(hash.slice(queryIndex + 1)).get('lang');
      if (isLang(hashLang)) return hashLang;
    }
    // Language is explicit in SEO paths (e.g. /OpenRank/en/...), which must
    // override localStorage memory. Legacy hash routes keep localStorage.
    const hashRoute = hash.startsWith('#/') && hash !== '#/';
    if (!hashRoute && window.location.pathname) {
      const pathLang = langFromPathname(window.location.pathname, siteBasePath());
      if (pathLang) return pathLang;
    }
  } catch {
    // Ignore malformed URLs.
  }
  return null;
}

function readStoredLang(): Lang | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Startup precedence: URL query/hash ?lang= > explicit SEO path language > localStorage > zh. */
export function detectInitialLang(): Lang {
  return readUrlLang() ?? readStoredLang() ?? 'zh';
}

function writeStoredLang(lang: Lang): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // localStorage unavailable: keep in-memory language only.
  }
}

function applyDocumentLang(lang: Lang): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}

const defaultContext: I18nContextValue = {
  lang: 'zh',
  setLang: () => undefined,
  toggleLang: () => undefined,
  t: (key, vars) => translate('zh', key, vars),
};

const I18nContext = createContext<I18nContextValue>(defaultContext);

export function I18nProvider({
  children,
  initialLang,
}: {
  children: ReactNode;
  initialLang?: Lang;
}) {
  const [lang, setLangState] = useState<Lang>(() => initialLang ?? detectInitialLang());

  useEffect(() => {
    applyDocumentLang(lang);
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    writeStoredLang(next);
    applyDocumentLang(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((previous) => {
      const next: Lang = previous === 'zh' ? 'en' : 'zh';
      writeStoredLang(next);
      applyDocumentLang(next);
      return next;
    });
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      setLang,
      toggleLang,
      t: (key, vars) => translate(lang, key, vars),
    }),
    [lang, setLang, toggleLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
