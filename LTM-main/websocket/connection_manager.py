import asyncio
from collections import defaultdict
from typing import DefaultDict, Set

from fastapi import WebSocket, WebSocketDisconnect


class DocumentConnectionManager:
    def __init__(self) -> None:
        """Khởi tạo danh sách socket đang kết nối theo tài liệu."""
        self._connections: DefaultDict[str, Set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def connect(self, document_id: str, websocket: WebSocket) -> None:
        """Đăng ký socket vào nhóm kết nối của tài liệu."""
        async with self._lock:
            self._connections[document_id].add(websocket)

    async def disconnect(self, document_id: str, websocket: WebSocket) -> None:
        """Gỡ socket và xóa nhóm tài liệu khi không còn kết nối."""
        async with self._lock:
            clients = self._connections.get(document_id)
            if clients is None:
                return
            clients.discard(websocket)
            if not clients:
                self._connections.pop(document_id, None)

    async def clients(self, document_id: str) -> list[WebSocket]:
        """Trả về bản chụp danh sách socket đang kết nối."""
        async with self._lock:
            return list(self._connections.get(document_id, set()))

    async def count(self, document_id: str) -> int:
        """Đếm số socket hiện đang kết nối tới tài liệu."""
        async with self._lock:
            return len(self._connections.get(document_id, set()))

    async def _remove_failed_client(self, document_id: str, client: WebSocket) -> None:
        """Gỡ socket không còn gửi dữ liệu được."""
        await self.disconnect(document_id, client)

    async def broadcast(
        self,
        document_id: str,
        payload: bytes,
        sender: WebSocket,
    ) -> None:
        """Gửi dữ liệu nhị phân tới mọi socket trừ socket gửi."""
        clients = await self.clients(document_id)
        failed: list[WebSocket] = []
        for client in clients:
            if client is sender:
                continue
            try:
                await client.send_bytes(payload)
            except (WebSocketDisconnect, RuntimeError, OSError):
                failed.append(client)

        for client in failed:
            await self._remove_failed_client(document_id, client)

    async def broadcast_text(
        self,
        document_id: str,
        payload: str,
        sender: WebSocket,
    ) -> None:
        """Gửi thông điệp văn bản tới mọi socket trừ socket gửi."""
        clients = await self.clients(document_id)
        failed: list[WebSocket] = []
        for client in clients:
            if client is sender:
                continue
            try:
                await client.send_text(payload)
            except (WebSocketDisconnect, RuntimeError, OSError):
                failed.append(client)

        for client in failed:
            await self._remove_failed_client(document_id, client)
