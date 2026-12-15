export const FORMATTING_KEY = "giay_formatting_preferences";

export const DEFAULT_FORMATTING = {
  fontFamily: "Arial",
  fontSize: "14",
  color: "#202124",
  bold: false,
  italic: false,
  underline: false,
};

// Chức năng: Lấy hoặc đọc `loadFormattingPreferences` (load Formatting Preferences) trong ứng dụng.
export function loadFormattingPreferences() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(FORMATTING_KEY) || "{}");
    return {
      ...DEFAULT_FORMATTING,
      ...saved,
      fontFamily: saved.fontFamily || DEFAULT_FORMATTING.fontFamily,
      fontSize: saved.fontSize === "11"
        ? DEFAULT_FORMATTING.fontSize
        : saved.fontSize || DEFAULT_FORMATTING.fontSize,
    };
  } catch {
    return DEFAULT_FORMATTING;
  }
}
