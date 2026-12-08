export const LANGUAGES = [
  { value: "zh-CN", label: "简体中文" },
  { value: "zh-TW", label: "繁體中文" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
] as const;

export type Language = (typeof LANGUAGES)[number]["value"];

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language.value === value);
}

export type LanguagePreference = Language | "system";

export function isLanguagePreference(
  value: unknown,
): value is LanguagePreference {
  return value === "system" || isLanguage(value);
}

// Shared by browsers and native WebViews on macOS, Windows, Linux, iOS and Android.
export function systemLanguage(
  preferred: readonly string[] = typeof navigator === "undefined"
    ? []
    : navigator.languages?.length
      ? navigator.languages
      : [navigator.language],
): Language {
  for (const tag of preferred) {
    try {
      const locale = new Intl.Locale(tag.replace(/_/g, "-"));
      if (locale.language === "zh")
        return locale.maximize().script === "Hant" ? "zh-TW" : "zh-CN";
      if (locale.language === "en" || locale.language === "ja")
        return locale.language;
    } catch {
      // Ignore invalid OS/browser locale identifiers and try the next preference.
    }
  }
  return "en";
}

export function resolveLanguage(preference: LanguagePreference): Language {
  return preference === "system" ? systemLanguage() : preference;
}
