export const FORMATTING_KEY = "giay_formatting_preferences";

export const DEFAULT_FORMATTING = {
  fontFamily: "Arial",
  fontSize: "11",
  color: "#202124",
  bold: false,
  italic: false,
  underline: false,
};

export function loadFormattingPreferences() {
  /** Đọc tùy chọn định dạng trong phiên và chuyển cấu hình mặc định cũ. */
  try {
    const saved = JSON.parse(sessionStorage.getItem(FORMATTING_KEY) || "{}");
    const migrateOldDefault = (
      saved.fontFamily === "Times New Roman"
      && String(saved.fontSize) === "16"
    );
    return {
      ...DEFAULT_FORMATTING,
      ...saved,
      fontFamily: migrateOldDefault
        ? DEFAULT_FORMATTING.fontFamily
        : saved.fontFamily || DEFAULT_FORMATTING.fontFamily,
      fontSize: migrateOldDefault
        ? DEFAULT_FORMATTING.fontSize
        : String(saved.fontSize || DEFAULT_FORMATTING.fontSize),
    };
  } catch {
    return DEFAULT_FORMATTING;
  }
}
