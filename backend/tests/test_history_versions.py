import unittest

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend import models
from backend.crud import restore_version
from backend.database import Base


class VersionHistoryTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.session = sessionmaker(bind=self.engine)()
        self.user = models.User(
            id="owner-id",
            username="owner",
            hashed_password="unused",
        )
        self.document = models.Document(
            id="document-id",
            title="History test",
            content="<p>Current content</p>",
            owner_id=self.user.id,
        )
        self.version = models.DocumentVersion(
            id="version-id",
            document_id=self.document.id,
            user_id=self.user.id,
            content_snapshot="<p>Saved content</p>",
        )
        self.session.add_all([self.user, self.document, self.version])
        self.session.commit()

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def test_restore_saves_current_content_as_a_new_version(self):
        restored = restore_version(
            self.session,
            self.document.id,
            self.version.id,
            self.user.id,
        )

        self.assertEqual(restored.content, "<p>Saved content</p>")
        versions = (
            self.session.query(models.DocumentVersion)
            .filter_by(document_id=self.document.id)
            .all()
        )
        self.assertEqual(len(versions), 2)
        self.assertIn(
            ("<p>Current content</p>", self.user.id),
            {(version.content_snapshot, version.user_id) for version in versions},
        )

    def test_restoring_identical_content_does_not_create_duplicate_snapshot(self):
        self.document.content = self.version.content_snapshot
        self.session.commit()

        restore_version(
            self.session,
            self.document.id,
            self.version.id,
            self.user.id,
        )

        version_count = (
            self.session.query(models.DocumentVersion)
            .filter_by(document_id=self.document.id)
            .count()
        )
        self.assertEqual(version_count, 1)


if __name__ == "__main__":
    unittest.main()
