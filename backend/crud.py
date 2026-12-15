
from sqlalchemy.orm import Session
from datetime import datetime, timezone
from . import models, schemas


# Chức năng: Thực hiện `_utc_now_naive` (utc now naive) trong ứng dụng.
def _utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


# Chức năng: Tạo hoặc thiết lập `create_document` (create document) trong ứng dụng.
def create_document(
    db: Session, doc: schemas.DocumentCreate, owner_id: str
) -> models.Document:
    db_doc = models.Document(title=doc.title, owner_id=owner_id)
    db.add(db_doc)
    db.commit()
    db.refresh(db_doc)
    return db_doc


# Chức năng: Lấy hoặc đọc `get_all_documents` (get all documents) trong ứng dụng.
def get_all_documents(db: Session) -> list[models.Document]:
    return db.query(models.Document).order_by(models.Document.updated_at.desc()).all()


# Chức năng: Lấy hoặc đọc `get_document` (get document) trong ứng dụng.
def get_document(db: Session, document_id: str) -> models.Document | None:
    return db.query(models.Document).filter(models.Document.id == document_id).first()


# Chức năng: Lấy hoặc đọc `get_document_access_role` (get document access role) trong ứng dụng.
def get_document_access_role(
    document: models.Document, user_id: str
) -> models.AccessRole | None:
    if document.owner_id == user_id:
        return "editor"

    collaborator = next(
        (share for share in document.collaborators if share.user_id == user_id),
        None,
    )
    if collaborator is not None:
        return collaborator.role

    return None


# Chức năng: Cập nhật hoặc áp dụng `update_document` (update document) trong ứng dụng.
def update_document(
    db: Session, document_id: str, doc_update: schemas.DocumentUpdate
) -> models.Document | None:
    db_doc = db.query(models.Document).filter(models.Document.id == document_id).first()
    if db_doc is not None:
        if doc_update.title is not None:
            db_doc.title = doc_update.title
        if doc_update.content is not None:
            db_doc.content = doc_update.content

        db_doc.updated_at = _utc_now_naive()
        db.commit()
        db.refresh(db_doc)
    return db_doc


# Chức năng: Xóa, đóng hoặc giải phóng `delete_document` (delete document) trong ứng dụng.
def delete_document(db: Session, document_id: str) -> bool:
    db_doc = db.query(models.Document).filter(models.Document.id == document_id).first()
    if db_doc is not None:
        db.delete(db_doc)
        db.commit()
        return True
    return False


# Chức năng: Lấy hoặc đọc `get_user_documents` (get user documents) trong ứng dụng.
def get_user_documents(
    db: Session, user_id: str
) -> dict[str, list[models.Document]]:
    owned_docs = db.query(models.Document).filter(models.Document.owner_id == user_id).all()
    shared_links = (
        db.query(models.DocumentShare)
        .filter(models.DocumentShare.user_id == user_id)
        .all()
    )
    shared_docs = [
        link.document for link in shared_links if link.document is not None
    ]
    return {"owned": owned_docs, "shared": shared_docs}


# Chức năng: Lấy hoặc đọc `get_document_versions` (get document versions) trong ứng dụng.
def get_document_versions(
    db: Session, document_id: str
) -> list[models.DocumentVersion]:
    return (
        db.query(models.DocumentVersion)
        .filter(models.DocumentVersion.document_id == document_id)
        .order_by(models.DocumentVersion.created_at.desc())
        .all()
    )


# Chức năng: Lưu hoặc ghi `save_document_version` (save document version) trong ứng dụng.
def save_document_version(
    db: Session, document_id: str, user_id: str, current_content: str
) -> models.DocumentVersion:
    version = models.DocumentVersion(
        document_id=document_id,
        user_id=user_id,
        content_snapshot=current_content,
    )
    db.add(version)
    doc = db.query(models.Document).filter(models.Document.id == document_id).first()
    if doc is not None:
        doc.content = current_content
        doc.updated_at = _utc_now_naive()

    db.commit()
    db.refresh(version)
    return version


# Chức năng: Xử lý `restore_version` (restore version) trong ứng dụng.
def restore_version(
    db: Session,
    document_id: str,
    version_id: str,
    user_id: str,
) -> models.Document | None:
    old_version = db.query(models.DocumentVersion).filter(
        models.DocumentVersion.id == version_id,
        models.DocumentVersion.document_id == document_id,
    ).first()
    if old_version is None:
        return None
    doc = db.query(models.Document).filter(models.Document.id == document_id).first()
    if doc is not None:
        current_content = doc.content or ""
        if current_content != old_version.content_snapshot:
            db.add(models.DocumentVersion(
                document_id=document_id,
                user_id=user_id,
                content_snapshot=current_content,
            ))
        doc.content = old_version.content_snapshot
        doc.updated_at = _utc_now_naive()
        db.commit()
        db.refresh(doc)
    return doc


# Chức năng: Lấy hoặc đọc `get_user_by_username` (get user by username) trong ứng dụng.
def get_user_by_username(db: Session, username: str) -> models.User | None:
    return db.query(models.User).filter(models.User.username == username).first()


# Chức năng: Tạo hoặc thiết lập `create_user` (create user) trong ứng dụng.
def create_user(db: Session, user: schemas.UserCreate) -> models.User:
    db_user = models.User(username=user.username)
    db.add(db_user)
    db.commit()
    db.refresh(db_user)
    return db_user


# Chức năng: Gửi, chia sẻ hoặc xuất `share_document` (share document) trong ứng dụng.
def share_document(
    db: Session,
    document_id: str,
    target_user_id: str,
    role: models.AccessRole,
) -> models.DocumentShare:
    existing_share = db.query(models.DocumentShare).filter(
        models.DocumentShare.document_id == document_id,
        models.DocumentShare.user_id == target_user_id,
    ).first()

    if existing_share is not None:
        existing_share.role = role
        db.commit()
        db.refresh(existing_share)
        return existing_share

    new_share = models.DocumentShare(
        document_id=document_id,
        user_id=target_user_id,
        role=role,
    )
    db.add(new_share)
    db.commit()
    db.refresh(new_share)
    return new_share


# Chức năng: Xóa, đóng hoặc giải phóng `revoke_document_share` (revoke document share) trong ứng dụng.
def revoke_document_share(
    db: Session,
    document_id: str,
    target_user_id: str,
) -> bool:
    existing_share = db.query(models.DocumentShare).filter(
        models.DocumentShare.document_id == document_id,
        models.DocumentShare.user_id == target_user_id,
    ).first()
    if existing_share is None:
        return False

    db.delete(existing_share)
    db.commit()
    return True


# Chức năng: Lấy hoặc đọc `get_document_shares` (get document shares) trong ứng dụng.
def get_document_shares(
    db: Session, document_id: str
) -> list[dict[str, str]]:
    shares = (
        db.query(models.DocumentShare, models.User.username)
        .join(models.User, models.User.id == models.DocumentShare.user_id)
        .filter(models.DocumentShare.document_id == document_id)
        .all()
    )
    return [{"username": username, "role": share.role} for share, username in shares]

