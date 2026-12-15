from . import crud, models


# Chức năng: Kiểm tra hoặc xác thực `check_document_access` (check document access) trong ứng dụng.
def check_document_access(
    document: models.Document,
    user_id: str,
    required_role: str = "viewer",
) -> bool:
    role = crud.get_document_access_role(document, user_id)
    return role == "editor" or (required_role == "viewer" and role == "viewer")
