import asyncio
from dataclasses import dataclass

from y_py import YDoc, encode_state_as_update

from backend import models
from backend.database import SessionLocal
from .realtime_persistence import (
    get_saved_state,
    save_state,
)


@dataclass
class DocumentSyncState:
    snapshot: bytes | None
    lock: asyncio.Lock


SNAPSHOT_PREFIX = b"IDOCSNAP"


class YjsDocumentStore:
    """Keeps active YDocs in memory and persists their binary Yjs state."""

    # Chức năng: Khởi tạo trạng thái và tài nguyên cần thiết cho đối tượng.
    def __init__(self) -> None:
        self._documents: dict[str, DocumentSyncState] = {}
        self._lock = asyncio.Lock()

    # Chức năng: Lấy hoặc đọc `get_or_load` (get or load) trong ứng dụng.
    async def get_or_load(self, document_id: str) -> DocumentSyncState:
        async with self._lock:
            current = self._documents.get(document_id)
            if current is not None:
                return current

            db = SessionLocal()
            try:
                state_bytes = get_saved_state(db, document_id)
                if state_bytes is None:
                    source = db.query(models.Document).filter_by(id=document_id).first()
                    if source is None:
                        raise ValueError("Document does not exist")
            finally:
                db.close()

            current = DocumentSyncState(snapshot=state_bytes, lock=asyncio.Lock())
            self._documents[document_id] = current
            return current

    # Chức năng: Chuẩn bị hoặc chuyển đổi `initial_update` (initial update) trong ứng dụng.
    async def initial_update(self, document_id: str) -> bytes:
        state = await self.get_or_load(document_id)
        async with state.lock:
            if state.snapshot is not None:
                return state.snapshot
            return bytes(encode_state_as_update(YDoc()))

    # Chức năng: Cập nhật hoặc áp dụng `apply_and_persist` (apply and persist) trong ứng dụng.
    async def apply_and_persist(self, document_id: str, update: bytes) -> bytes:
        state = await self.get_or_load(document_id)
        async with state.lock:
            if not update.startswith(SNAPSHOT_PREFIX):
                return update

            snapshot = update[len(SNAPSHOT_PREFIX):]
            if not snapshot:
                return update
            state.snapshot = snapshot

            db = SessionLocal()
            try:
                save_state(db, document_id, snapshot)
            finally:
                db.close()
            return snapshot

    # Chức năng: Xóa, đóng hoặc giải phóng `unload` (unload) trong ứng dụng.
    async def unload(self, document_id: str) -> None:
        async with self._lock:
            self._documents.pop(document_id, None)
