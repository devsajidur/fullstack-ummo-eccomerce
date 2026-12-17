import React, { createContext, useContext, useEffect, useMemo, useCallback, useState } from "react";
import { TRANSLATIONS } from "./translations";

const LOCALE_STORAGE_KEY = "ummo_v3_locale";

const LocalizationContext = createContext({
  lang: "en",
  language: "en",
  locale: "en-US",
  currency: "USD",
  setLang: () => {},
  toggleLang: () => {},
  t: (key, fallback) => fallback || key,
  formatPrice: (amount) => `$${Number(amount || 0).toFixed(2)}`,
  formatNumber: (num) => String(num ?? 0),
  formatDate: (dateInput) => String(dateInput || ""),
});

export function LocalizationProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    try {
      if (typeof localStorage !== "undefined") {
        const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
        if (stored === "bn" || stored === "en") return stored;
      }
    } catch {
      // ignore storage errors
    }
    return "en";
  });

  const setLang = useCallback((next) => {
    const normalized = next === "bn" ? "bn" : "en";
    setLangState(normalized);
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(LOCALE_STORAGE_KEY, normalized);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === "bn" ? "en" : "bn");
  }, [lang, setLang]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = lang === "bn" ? "bn" : "en";
    }
  }, [lang]);

  const t = useCallback(
    (key, fallback) => {
      const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
      if (dict && dict[key] !== undefined) return dict[key];
      if (TRANSLATIONS.en[key] !== undefined) return TRANSLATIONS.en[key];
      return fallback !== undefined ? fallback : key;
    },
    [lang]
  );

  // Gate 23.8 & Gate 32 — Authoritative store currency is USD ($). Never silently relabel or convert USD to BDT.
  const formatPrice = useCallback((amount) => {
    const num = Number(amount || 0);
    if (!Number.isFinite(num)) return "$0.00";
    return `$${num.toFixed(2)}`;
  }, []);

  const formatNumber = useCallback(
    (num) => {
      const n = Number(num ?? 0);
      if (!Number.isFinite(n)) return "0";
      try {
        return new Intl.NumberFormat(lang === "bn" ? "bn-BD" : "en-US").format(n);
      } catch {
        return String(n);
      }
    },
    [lang]
  );

  const formatDate = useCallback(
    (dateInput) => {
      if (!dateInput) return "";
      const d = new Date(dateInput);
      if (Number.isNaN(d.getTime())) return String(dateInput);
      try {
        return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
        }).format(d);
      } catch {
        return d.toLocaleDateString("en-US");
      }
    },
    [lang]
  );

  const value = useMemo(
    () => ({
      lang,
      language: lang,
      locale: lang === "bn" ? "bn-BD" : "en-US",
      currency: "USD",
      setLang,
      toggleLang,
      t,
      formatPrice,
      formatNumber,
      formatDate,
    }),
    [lang, setLang, toggleLang, t, formatPrice, formatNumber, formatDate]
  );

  return (
    <LocalizationContext.Provider value={value}>
      {children}
    </LocalizationContext.Provider>
  );
}

export function useLocalization() {
  return useContext(LocalizationContext);
}
