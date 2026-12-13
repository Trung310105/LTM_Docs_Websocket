import logging
from pathlib import Path

from sqlalchemy import Engine, inspect, text

from .database import engine as default_engine

logger = logging.getLogger(__name__)
BACKEND_DIRECTORY = Path(__file__).resolve().parent
LEGACY_IMAGE_DIRECTORY = (BACKEND_DIRECTORY / "uploads").resolve()


def _legacy_image_path(storage_path: str) -> Path:
    """Phân giải đường dẫn ảnh cũ và từ chối đường dẫn ngoài uploads."""
    image_path = (BACKEND_DIRECTORY / storage_path).resolve()
    if image_path.parent != LEGACY_IMAGE_DIRECTORY:
        raise RuntimeError(
            f"Legacy image path is outside the uploads directory: {storage_path}"
        )
    return image_path


def migrate_image_assets_to_database(database_engine: Engine = default_engine) -> None:
    """Chuyển dữ liệu ảnh cũ từ tệp sang BLOB trong SQLite một lần."""
    if database_engine.dialect.name != "sqlite":
        raise RuntimeError("Image BLOB migration currently supports SQLite only")

    column_names = {
        column["name"] for column in inspect(database_engine).get_columns("image_assets")
    }
    if "image_data" in column_names:
        return
    if "storage_path" not in column_names:
        raise RuntimeError(
            "Cannot migrate image_assets: neither image_data nor storage_path exists"
        )

    migrated_files: list[Path] = []
    with database_engine.begin() as connection:
        rows = connection.execute(text(
            "SELECT id, document_id, uploader_id, filename, storage_path, "
            "content_type, size_bytes, created_at FROM image_assets"
        )).mappings().all()

        connection.exec_driver_sql(
            "CREATE TABLE image_assets_replacement ("
            "id VARCHAR NOT NULL PRIMARY KEY, "
            "document_id VARCHAR NOT NULL, "
            "uploader_id VARCHAR NOT NULL, "
            "filename VARCHAR NOT NULL, "
            "image_data BLOB, "
            "content_type VARCHAR NOT NULL, "
            "size_bytes INTEGER NOT NULL, "
            "created_at DATETIME NOT NULL, "
            "FOREIGN KEY(document_id) REFERENCES documents (id), "
            "FOREIGN KEY(uploader_id) REFERENCES users (id)"
            ")"
        )

        insert_image = text(
            "INSERT INTO image_assets_replacement "
            "(id, document_id, uploader_id, filename, image_data, content_type, "
            "size_bytes, created_at) "
            "VALUES (:id, :document_id, :uploader_id, :filename, :image_data, "
            ":content_type, :size_bytes, :created_at)"
        )
        for row in rows:
            image_data = None
            storage_path = row["storage_path"]
            if storage_path:
                image_path = _legacy_image_path(storage_path)
                if image_path.is_file():
                    image_data = image_path.read_bytes()
                    migrated_files.append(image_path)
                else:
                    logger.warning(
                        "Legacy image file is missing; migrated image metadata only "
                        "for asset %s",
                        row["id"],
                    )

            connection.execute(
                insert_image,
                {
                    "id": row["id"],
                    "document_id": row["document_id"],
                    "uploader_id": row["uploader_id"],
                    "filename": row["filename"],
                    "image_data": image_data,
                    "content_type": row["content_type"],
                    "size_bytes": row["size_bytes"],
                    "created_at": row["created_at"],
                },
            )

        connection.exec_driver_sql("DROP TABLE image_assets")
        connection.exec_driver_sql(
            "ALTER TABLE image_assets_replacement RENAME TO image_assets"
        )
        connection.exec_driver_sql(
            "CREATE INDEX ix_image_assets_document_id ON image_assets (document_id)"
        )

    for image_path in migrated_files:
        try:
            image_path.unlink()
        except OSError:
            logger.exception(
                "Could not remove migrated legacy image file: %s",
                image_path,
            )
