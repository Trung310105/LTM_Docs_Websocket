import os
from typing import Callable

MAX_IMAGE_SIZE_BYTES = 2 * 1024 * 1024
ImageSignature = Callable[[bytes], bool]
IMAGE_FORMATS: dict[str, tuple[str, ImageSignature]] = {
    "image/png": (".png", lambda data: data.startswith(b"\x89PNG\r\n\x1a\n")),
    "image/jpeg": (".jpg", lambda data: data.startswith(b"\xff\xd8\xff")),
    "image/webp": (
        ".webp",
        lambda data: data.startswith(b"RIFF") and data[8:12] == b"WEBP",
    ),
}


# Chức năng: Chuẩn bị hoặc chuyển đổi `detect_image_type` (detect image type) trong ứng dụng.
def detect_image_type(contents: bytes) -> str | None:
    for content_type, (_, matches_signature) in IMAGE_FORMATS.items():
        if matches_signature(contents):
            return content_type
    return None


# Chức năng: Chuẩn bị hoặc chuyển đổi `safe_image_filename` (safe image filename) trong ứng dụng.
def safe_image_filename(filename: str | None) -> str:
    sanitized = os.path.basename((filename or "image").replace("\\", "/"))[:255]
    return sanitized or "image"
