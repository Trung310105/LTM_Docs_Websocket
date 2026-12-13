
from sqlalchemy.orm import Session, load_only
from datetime import datetime, timezone
from . import models, schemas


def _utc_now_naive() -> datetime:
    """Lấy thời điểm UTC dạng naive để lưu nhất quán trong SQLite."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def create_document(
    db: Session, doc: schemas.DocumentCreate, owner_id: str
) -> models.Document:
    """Tạo tài liệu mới thuộc về người dùng chỉ định."""
    db_doc = models.Document(title=doc.title, owner_id=owner_id)
    db.add(db_doc)
    db.commit()
    db.refresh(db_doc)
    return db_doc


def get_all_documents(db: Session) -> list[models.Document]:
    """Lấy toàn bộ tài liệu theo thứ tự cập nhật gần nhất."""
    return db.query(models.Document).order_by(models.Document.updated_at.desc()).all()


def get_document(db: Session, document_id: str) -> models.Document | None:
    """Tìm một tài liệu theo mã định danh."""
    return db.query(models.Document).filter(models.Document.id == document_id).first()


def get_document_access_role(
    document: models.Document, user_id: str
) -> models.AccessRole | None:
    """Trả về quyền truy cập của người dùng trên tài liệu, nếu có."""
    if document.owner_id == user_id:
        return "editor"

    collaborator = next(
        (share for share in document.collaborators if share.user_id == user_id),
        None,
    )
    if collaborator is not None:
        return collaborator.role

    return None


def update_document(
    db: Session, document_id: str, doc_update: schemas.DocumentUpdate
) -> models.Document | None:
    """Cập nhật tiêu đề hoặc nội dung và thời điểm sửa tài liệu."""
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


def delete_document(db: Session, document_id: str) -> bool:
    """Xóa tài liệu nếu tồn tại và báo kết quả thao tác."""
    db_doc = db.query(models.Document).filter(models.Document.id == document_id).first()
    if db_doc is not None:
        db.delete(db_doc)
        db.commit()
        return True
    return False


def get_user_documents(
    db: Session, user_id: str
) -> dict[str, list[models.Document]]:
    """Tải metadata tài liệu sở hữu/chia sẻ mà không nạp nội dung."""
    summary_columns = (
        models.Document.id,
        models.Document.title,
        models.Document.owner_id,
        models.Document.visibility,
        models.Document.public_role,
        models.Document.created_at,
        models.Document.updated_at,
    )
    owned_docs = (
        db.query(models.Document)
        .options(load_only(*summary_columns))
        .filter(models.Document.owner_id == user_id)
        .all()
    )
    shared_docs = (
        db.query(models.Document)
        .join(
            models.DocumentShare,
            models.DocumentShare.document_id == models.Document.id,
        )
        .options(load_only(*summary_columns))
        .filter(models.DocumentShare.user_id == user_id)
        .distinct()
        .all()
    )
    return {"owned": owned_docs, "shared": shared_docs}


def get_document_versions(
    db: Session, document_id: str
) -> list[models.DocumentVersion]:
    """Lấy các phiên bản của tài liệu theo thứ tự mới nhất trước."""
    return (
        db.query(models.DocumentVersion)
        .filter(models.DocumentVersion.document_id == document_id)
        .order_by(models.DocumentVersion.created_at.desc())
        .all()
    )


def save_document_version(
    db: Session, document_id: str, user_id: str, current_content: str
) -> models.DocumentVersion:
    """Lưu snapshot phiên bản và đồng bộ nội dung hiện tại của tài liệu."""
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


def restore_version(
    db: Session,
    document_id: str,
    version_id: str,
    user_id: str,
) -> models.Document | None:
    """Khôi phục snapshot đã chọn và lưu nội dung hiện tại thành phiên bản."""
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


def get_user_by_username(db: Session, username: str) -> models.User | None:
    """Tìm tài khoản theo tên đăng nhập."""
    return db.query(models.User).filter(models.User.username == username).first()


def create_user(db: Session, user: schemas.UserCreate) -> models.User:
    """Tạo bản ghi người dùng từ dữ liệu đăng ký."""
    db_user = models.User(username=user.username)
    db.add(db_user)
    db.commit()
    db.refresh(db_user)
    return db_user


def share_document(
    db: Session,
    document_id: str,
    target_user_id: str,
    role: models.AccessRole,
) -> models.DocumentShare:
    """Tạo quyền chia sẻ mới hoặc cập nhật quyền đã tồn tại."""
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


def revoke_document_share(
    db: Session,
    document_id: str,
    target_user_id: str,
) -> bool:
    """Thu hồi quyền chia sẻ và báo nếu quyền đó đã tồn tại."""
    existing_share = db.query(models.DocumentShare).filter(
        models.DocumentShare.document_id == document_id,
        models.DocumentShare.user_id == target_user_id,
    ).first()
    if existing_share is None:
        return False

    db.delete(existing_share)
    db.commit()
    return True


def get_document_shares(
    db: Session, document_id: str
) -> list[dict[str, str]]:
    """Lấy danh sách người dùng và vai trò được chia sẻ tài liệu."""
    shares = (
        db.query(models.DocumentShare, models.User.username)
        .join(models.User, models.User.id == models.DocumentShare.user_id)
        .filter(models.DocumentShare.document_id == document_id)
        .all()
    )
    return [{"username": username, "role": share.role} for share, username in shares]

