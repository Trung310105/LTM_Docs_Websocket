import logging
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from .. import auth, crud, models, schemas
from ..database import begin_immediate_transaction, get_db
from ..permissions import check_document_access

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/documents", tags=["Documents"])


@router.post("/", response_model=schemas.DocumentResponse)
# Chức năng: Tạo hoặc thiết lập `create_document` (create document) trong ứng dụng.
def create_document(
    document: schemas.DocumentCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    return crud.create_document(db=db, doc=document, owner_id=current_user.id)


@router.get("/", response_model=schemas.UserDocumentsResponse)
# Chức năng: Lấy hoặc đọc `list_documents` (list documents) trong ứng dụng.
def list_documents(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    return crud.get_user_documents(db=db, user_id=current_user.id)


@router.get("/{document_id}", response_model=schemas.DocumentResponse)
# Chức năng: Tạo hoặc thiết lập `open_document` (open document) trong ứng dụng.
def open_document(
    document_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    document = crud.get_document(db, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu")
    if not check_document_access(document, current_user.id, "viewer"):
        raise HTTPException(
            status_code=403,
            detail="Bạn không có quyền xem tài liệu này",
        )

    response = schemas.DocumentResponse.model_validate(document)
    response.access_role = crud.get_document_access_role(
        document, current_user.id
    )
    return response


@router.put("/{document_id}", response_model=schemas.DocumentResponse)
# Chức năng: Cập nhật hoặc áp dụng `update_document` (update document) trong ứng dụng.
def update_document(
    document_id: str,
    document_update: schemas.DocumentUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    document = crud.get_document(db, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu")
    if not check_document_access(document, current_user.id, "editor"):
        raise HTTPException(status_code=403, detail="Bạn không có quyền sửa")
    return crud.update_document(db, document_id, document_update)


@router.delete(
    "/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
# Chức năng: Xóa, đóng hoặc giải phóng `delete_document` (delete document) trong ứng dụng.
def delete_document(
    document_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    try:
        begin_immediate_transaction(db)
        document = crud.get_document(db, document_id)
        if document is None:
            db.rollback()
            raise HTTPException(
                status_code=404,
                detail="Không tìm thấy tài liệu để xóa",
            )
        if document.owner_id != current_user.id:
            db.rollback()
            raise HTTPException(
                status_code=403,
                detail="Chỉ người tạo ra tài liệu mới được phép xóa",
            )

        crud.delete_document(db, document_id=document_id)
    except OperationalError as exc:
        db.rollback()
        if "database is locked" not in str(exc.orig).lower():
            raise
        logger.exception(
            "Database remained locked while deleting document %s",
            document_id,
        )
        raise HTTPException(
            status_code=503,
            detail="Cơ sở dữ liệu đang bận. Vui lòng thử lại sau.",
        ) from exc

    return None


@router.post(
    "/{document_id}/share",
    response_model=schemas.DocumentShareResponse,
)
# Chức năng: Gửi, chia sẻ hoặc xuất `share_document` (share document) trong ứng dụng.
def share_document(
    document_id: str,
    share_data: schemas.ShareCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    document = crud.get_document(db, document_id=document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu")
    if document.owner_id != current_user.id:
        raise HTTPException(
            status_code=403,
            detail="Chỉ chủ sở hữu mới có quyền chia sẻ",
        )

    target_user = crud.get_user_by_username(db, username=share_data.username)
    if target_user is None:
        raise HTTPException(
            status_code=404,
            detail=f"Không tìm thấy người dùng có tên '{share_data.username}'",
        )
    if target_user.id == current_user.id:
        raise HTTPException(
            status_code=400,
            detail="Bạn không thể tự chia sẻ cho chính mình",
        )

    shared = crud.share_document(
        db=db,
        document_id=document_id,
        target_user_id=target_user.id,
        role=share_data.role,
    )
    return {"username": target_user.username, "role": shared.role}


@router.get(
    "/{document_id}/shares",
    response_model=List[schemas.DocumentShareResponse],
)
# Chức năng: Lấy hoặc đọc `get_document_shares` (get document shares) trong ứng dụng.
def get_document_shares(
    document_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    document = crud.get_document(db, document_id=document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu")
    if document.owner_id != current_user.id:
        raise HTTPException(
            status_code=403,
            detail="Chỉ chủ sở hữu mới có quyền xem danh sách chia sẻ",
        )
    return crud.get_document_shares(db, document_id)


@router.patch(
    "/{document_id}/shares/{username}",
    response_model=schemas.DocumentShareResponse,
)
# Chức năng: Cập nhật hoặc áp dụng `update_document_share` (update document share) trong ứng dụng.
def update_document_share(
    document_id: str,
    username: str,
    share_data: schemas.ShareUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    document = crud.get_document(db, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu")
    if document.owner_id != current_user.id:
        raise HTTPException(
            status_code=403,
            detail="Chỉ chủ sở hữu mới có quyền thay đổi quyền truy cập",
        )

    target_user = crud.get_user_by_username(db, username=username)
    if target_user is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng")

    shared = crud.share_document(
        db=db,
        document_id=document_id,
        target_user_id=target_user.id,
        role=share_data.role,
    )
    return {"username": target_user.username, "role": shared.role}


@router.delete(
    "/{document_id}/shares/{username}",
    status_code=status.HTTP_204_NO_CONTENT,
)
# Chức năng: Xóa, đóng hoặc giải phóng `revoke_document_share` (revoke document share) trong ứng dụng.
def revoke_document_share(
    document_id: str,
    username: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    document = crud.get_document(db, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu")
    if document.owner_id != current_user.id:
        raise HTTPException(
            status_code=403,
            detail="Chỉ chủ sở hữu mới có quyền thu hồi quyền truy cập",
        )

    target_user = crud.get_user_by_username(db, username=username)
    if target_user is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng")
    if not crud.revoke_document_share(
        db=db,
        document_id=document_id,
        target_user_id=target_user.id,
    ):
        raise HTTPException(
            status_code=404,
            detail="Người dùng chưa được chia sẻ tài liệu này",
        )

    return None

