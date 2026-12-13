# Image storage changes

## What changed

Image bytes are now stored directly in the SQLite `image_assets.image_data`
column as binary data (BLOB). New uploads no longer create image files or save
file paths. The document body continues to reference an image by its asset ID;
it does not contain the binary image or a Base64 data URL.

## New upload and display flow

1. The editor uploads an image to `POST /api/documents/{document_id}/images`.
2. The API checks document edit access, image signature, MIME type, and the
   existing 2 MiB size limit.
3. The API stores the original bytes and image metadata in one database row,
   then returns the asset ID.
4. The editor inserts the asset ID into the image node.
5. To display the image, the frontend requests `GET /api/images/{image_id}`.
   The API checks viewer access and returns the stored bytes with the original
   content type. The frontend continues to display the response using a Blob
   URL.

## Existing database migration

At API startup, `migrate_image_assets_to_database` detects the legacy
`storage_path` schema. It copies each available image into the database,
rebuilds the image table without the path column, and removes each migrated
source file after the database transaction commits.

If a referenced legacy file is already missing, its metadata is retained with
empty image data and a warning is logged. Requests for that image return 404
instead of failing the entire application startup. The missing bytes cannot be
recovered by this migration.

The migration is idempotent: after the table contains `image_data`, subsequent
startup does not repeat the conversion.

## Operational notes

- Database backups now include image bytes. Store and protect backups
  accordingly.
- BLOB storage avoids Base64's size overhead and filesystem path management,
  but increases SQLite database size and write activity.
- The API keeps image bytes separate from collaborative document content, so
  normal text edits do not copy image data into document or Yjs updates.
- The current 2 MiB upload limit remains in place.
