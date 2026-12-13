export function documentDate(value) {
  /** Định dạng ngày cập nhật tài liệu theo thiết lập tiếng Việt. */
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

export function documentPreview(content) {
  /** Chuyển HTML tài liệu thành văn bản thuần để làm phần xem trước. */
  if (!content) return "";
  return new DOMParser().parseFromString(content, "text/html").body.textContent || "";
}
