import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend import models
from backend.crud import get_document_access_role
from backend.database import Base
from backend.routers.documents import revoke_document_share


class ShareRevocationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.session = sessionmaker(bind=self.engine)()

        self.owner = models.User(
            id="owner-id",
            username="owner",
            hashed_password="unused",
        )
        self.collaborator = models.User(
            id="collaborator-id",
            username="collaborator",
            hashed_password="unused",
        )
        self.document = models.Document(
            id="document-id",
            title="Test document",
            owner_id=self.owner.id,
        )
        self.share = models.DocumentShare(
            document_id=self.document.id,
            user_id=self.collaborator.id,
            role="editor",
        )
        self.session.add_all(
            [self.owner, self.collaborator, self.document, self.share]
        )
        self.session.commit()

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def test_owner_can_revoke_share_and_collaborator_loses_access(self):
        result = revoke_document_share(
            self.document.id,
            self.collaborator.username,
            self.session,
            self.owner,
        )

        self.assertIsNone(result)
        self.assertIsNone(
            get_document_access_role(self.document, self.collaborator.id)
        )
        self.assertIsNone(
            self.session.query(models.DocumentShare)
            .filter_by(
                document_id=self.document.id,
                user_id=self.collaborator.id,
            )
            .first()
        )

    def test_non_owner_cannot_revoke_share(self):
        with self.assertRaises(HTTPException) as raised:
            revoke_document_share(
                self.document.id,
                self.collaborator.username,
                self.session,
                self.collaborator,
            )

        self.assertEqual(raised.exception.status_code, 403)
        self.assertIsNotNone(
            self.session.query(models.DocumentShare)
            .filter_by(
                document_id=self.document.id,
                user_id=self.collaborator.id,
            )
            .first()
        )

    def test_owner_gets_not_found_when_share_is_already_revoked(self):
        self.session.delete(self.share)
        self.session.commit()

        with self.assertRaises(HTTPException) as raised:
            revoke_document_share(
                self.document.id,
                self.collaborator.username,
                self.session,
                self.owner,
            )

        self.assertEqual(raised.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
