import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sqlalchemy.orm import sessionmaker
from y_py import YDoc, apply_update, encode_state_as_update

from backend import models
from backend.database import Base, create_database_engine
from websocket import sync_manager as sync_module
from websocket import websocket as websocket_module
from websocket.session_manager import SessionManager
from websocket.sync_manager import YjsDocumentStore


class FakeWebSocket:
    def __init__(self, token, client_id, messages=None):
        self.query_params = {"token": token, "client_id": str(client_id)}
        self.messages = list(messages or [])
        self.sent_bytes = []
        self.sent_json = []
        self.sent_text = []
        self.closed = None

    async def accept(self):
        return None

    async def receive(self):
        if self.messages:
            return self.messages.pop(0)
        from fastapi import WebSocketDisconnect

        raise WebSocketDisconnect(code=1000)

    async def send_bytes(self, payload):
        self.sent_bytes.append(payload)

    async def send_json(self, payload):
        self.sent_json.append(payload)

    async def send_text(self, payload):
        self.sent_text.append(payload)

    async def close(self, code=1000, reason=None):
        self.closed = (code, reason)


class WebSocketReconnectTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        database_path = Path(self.temporary_directory.name) / "reconnect.db"
        self.engine = create_database_engine(
            f"sqlite:///{database_path.as_posix()}"
        )
        Base.metadata.create_all(self.engine)
        self.session_factory = sessionmaker(
            autocommit=False,
            autoflush=False,
            bind=self.engine,
        )
        with self.session_factory() as session:
            session.add(models.Document(
                id="document-id",
                title="Reconnect test",
                content="",
                owner_id="owner-id",
            ))
            session.commit()

        self.patches = [
            patch.object(websocket_module, "SessionLocal", self.session_factory),
            patch.object(sync_module, "SessionLocal", self.session_factory),
            patch.object(
                websocket_module,
                "_authorize",
                return_value=("owner-id", "owner", True),
            ),
            patch.object(websocket_module, "session_manager", SessionManager()),
            patch.object(websocket_module, "document_store", YjsDocumentStore()),
        ]
        self.store_patches = []
        for active_patch in self.patches:
            active_patch.start()

    def tearDown(self):
        for active_patch in reversed(self.store_patches):
            active_patch.stop()
        for active_patch in reversed(self.patches):
            active_patch.stop()
        self.engine.dispose()
        self.temporary_directory.cleanup()

    async def test_offline_client_update_is_persisted_after_reconnect(self):
        client_document = YDoc()
        with client_document.begin_transaction() as transaction:
            client_document.get_text("content").insert(
                transaction,
                0,
                "synced",
            )

        first_connection = FakeWebSocket(
            "valid-token",
            1,
            messages=[{
                "bytes": bytes(encode_state_as_update(client_document)),
                "text": None,
            }],
        )
        await websocket_module.document_websocket(
            first_connection,
            "document-id",
        )
        self.assertEqual(len(first_connection.sent_bytes), 1)

        with client_document.begin_transaction() as transaction:
            client_document.get_text("content").insert(
                transaction,
                6,
                " offline",
            )

        store_patch = patch.object(
            websocket_module,
            "document_store",
            YjsDocumentStore(),
        )
        store_patch.start()
        self.store_patches.append(store_patch)
        second_connection = FakeWebSocket(
            "valid-token",
            1,
            messages=[{
                "bytes": bytes(encode_state_as_update(client_document)),
                "text": None,
            }],
        )
        await websocket_module.document_websocket(
            second_connection,
            "document-id",
        )

        store_patch = patch.object(
            websocket_module,
            "document_store",
            YjsDocumentStore(),
        )
        store_patch.start()
        self.store_patches.append(store_patch)
        restored_connection = FakeWebSocket("valid-token", 1)
        await websocket_module.document_websocket(
            restored_connection,
            "document-id",
        )

        restored_document = YDoc()
        apply_update(restored_document, restored_connection.sent_bytes[0])
        restored_content = json.loads(
            restored_document.get_text("content").to_json()
        )
        self.assertEqual(restored_content, "synced offline")

    async def test_permission_change_closes_revoked_collaborators_socket(self):
        with self.session_factory() as session:
            owner = models.User(
                id="owner-id",
                username="owner",
                hashed_password="unused",
            )
            collaborator = models.User(
                id="collaborator-id",
                username="collaborator",
                hashed_password="unused",
            )
            document = session.query(models.Document).filter_by(
                id="document-id"
            ).one()
            session.add_all([owner, collaborator])
            session.flush()
            session.add(models.DocumentShare(
                document_id=document.id,
                user_id=collaborator.id,
                role="editor",
            ))
            session.commit()
            session.delete(
                session.query(models.DocumentShare).filter_by(
                    document_id=document.id,
                    user_id=collaborator.id,
                ).one()
            )
            session.commit()

        manager = websocket_module.session_manager
        collaborator_socket = FakeWebSocket("collaborator-token", 2)
        await manager.connect(
            "document-id",
            collaborator_socket,
            2,
            "collaborator-id",
            "collaborator",
        )
        owner_socket = FakeWebSocket(
            "owner-token",
            1,
            messages=[{
                "text": json.dumps({
                    "type": "permissions-changed",
                    "username": "collaborator",
                }),
                "bytes": None,
            }],
        )

        await websocket_module.document_websocket(
            owner_socket,
            "document-id",
        )

        self.assertEqual(
            collaborator_socket.closed,
            (1008, "Document access revoked"),
        )


if __name__ == "__main__":
    unittest.main()
