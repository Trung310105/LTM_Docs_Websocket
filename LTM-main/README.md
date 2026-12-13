# Trình soạn thảo tài liệu cộng tác

Ứng dụng web cho phép tạo, định dạng, chia sẻ và cùng chỉnh sửa tài liệu theo
thời gian thực. Hệ thống gồm giao diện React, REST API FastAPI, dịch vụ
WebSocket riêng và cơ sở dữ liệu SQLite.

## Công nghệ

- **Giao diện:** React 18, JavaScript và Vite 5; editor cộng tác được tải lười
  khi người dùng mở tài liệu để giảm gói JavaScript ban đầu.
- **Soạn thảo:** Tiptap 2 / ProseMirror; Yjs CRDT giữ trạng thái tài liệu đồng
  bộ được khi nhiều người cùng chỉnh sửa.
- **Đồng bộ cộng tác:** WebSocket và `y-protocols` ở trình duyệt; `y_py` áp
  dụng và tuần tự hóa cập nhật Yjs ở máy chủ.
- **REST API:** FastAPI, Pydantic và SQLAlchemy.
- **Dữ liệu:** SQLite lưu người dùng, tài liệu, quyền chia sẻ, lịch sử, trạng
  thái Yjs và dữ liệu ảnh.
- **Xác thực:** JWT với PyJWT, mật khẩu băm bằng bcrypt và thu hồi token khi
  đăng xuất.
- **Ảnh và PDF:** `python-multipart` xử lý tải ảnh; `html2pdf.js` tạo PDF A4
  trực tiếp từ tài liệu.

## Chạy hệ thống trên Windows

Mở ba terminal tại thư mục gốc dự án. Cài backend một lần:

```powershell
python -m pip install -r backend\requirements.txt
```

Terminal 1 — REST API:

```powershell
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Terminal 2 — WebSocket:

```powershell
python -m uvicorn websocket.ws_main:app --host 127.0.0.1 --port 1234
```

Terminal 3 — giao diện:

```powershell
Set-Location frontend
npm.cmd install
npm.cmd run dev -- --host 127.0.0.1
```

Mặc định giao diện dùng API tại `http://127.0.0.1:8000` và WebSocket tại
`ws://127.0.0.1:1234`. Có thể cấu hình `VITE_API_URL` và `VITE_WS_URL` bằng
biến môi trường của Vite. Cơ sở dữ liệu mặc định nằm tại
`backend\docs_database.db`; cấu trúc bảng được khởi tạo khi API khởi động và
migration ảnh cũ được kiểm tra tự động.

## Kiến trúc và luồng dữ liệu

1. Người dùng đăng nhập ở frontend; REST API xác thực JWT và trả về danh sách
   tài liệu cùng quyền truy cập.
2. Khi mở tài liệu, frontend tải metadata/nội dung qua REST API rồi kết nối
   `ws://.../ws/documents/{document_id}` để nhận trạng thái Yjs ban đầu.
3. Các thay đổi nội dung được gửi dưới dạng cập nhật Yjs nhị phân. WebSocket
   kiểm tra quyền, cập nhật trạng thái trong bộ nhớ, lưu trạng thái vào SQLite
   và phát thay đổi đến những người đang mở cùng tài liệu.
4. Awareness của Yjs truyền con trỏ, người tham gia và trạng thái hiện diện;
   thay đổi hoặc thu hồi quyền được thông báo để cập nhật hoặc đóng kết nối.
5. REST API quản lý tài khoản, tài liệu, quyền chia sẻ, phiên bản và ảnh. Ảnh
   được lưu dạng BLOB trong SQLite, không nhúng dữ liệu ảnh trực tiếp vào nội
   dung Yjs.

## Chức năng

- Đăng ký, đăng nhập và đăng xuất; token đăng xuất bị đưa vào danh sách thu hồi.
- Tạo, mở, đổi tên và xóa tài liệu; danh sách tài liệu chỉ tải metadata, còn
  nội dung được tải riêng khi mở tài liệu.
- Chia sẻ tài liệu theo tên người dùng với quyền **chỉ xem** hoặc **chỉnh sửa**;
  chủ sở hữu có thể đổi/thu hồi quyền. Quyền được kiểm tra ở cả REST API và
  WebSocket.
- Chỉnh sửa cộng tác theo thời gian thực, đồng bộ văn bản, định dạng, con trỏ
  và danh sách người tham gia; trạng thái được lưu để khôi phục khi kết nối lại.
- Định dạng văn bản: font, cỡ chữ, màu chữ, đậm/nghiêng/gạch chân, căn lề,
  danh sách, giãn dòng và thụt lề đoạn.
- Soạn thảo theo khổ A4 (210 × 297 mm), lề 25,4 mm mỗi phía; văn bản chảy liên
  tục và tự chuyển dòng/ảnh sang vùng nội dung trang kế tiếp.
- Tải ảnh PNG, JPEG hoặc WebP hợp lệ (tối đa 2 MiB), đổi kích thước và lưu ảnh
  trong cơ sở dữ liệu; quyền xem ảnh theo quyền của tài liệu.
- Xuất và tải PDF A4 trực tiếp; ảnh được giữ nguyên khối khi chuyển trang.
- Tạo bản chụp lịch sử, xem lại và khôi phục phiên bản; trước khi khôi phục,
  nội dung hiện tại được giữ thành một phiên bản mới.

## Cấu trúc mã nguồn

- `frontend/src/App.jsx`: trạng thái đăng nhập, danh sách và tài liệu đang mở.
- `frontend/src/api/` và `frontend/src/components/`: REST client, màn hình và
  trình soạn thảo.
- `backend/main.py`, `backend/routers/`: khởi tạo API và các nhóm endpoint.
- `backend/models.py`, `backend/crud.py`: mô hình dữ liệu và truy vấn SQLite.
- `websocket/ws_main.py`, `websocket/sync_manager.py`: endpoint cộng tác và
  trạng thái Yjs đang hoạt động.

## Soạn thảo và đồng bộ

Editor dùng Yjs/Tiptap để đồng bộ nội dung rich text, định dạng chữ và vị trí
con trỏ cộng tác. Quyền xem/chỉnh sửa được kiểm tra trên cả API lẫn WebSocket;
tài liệu chỉ xem không bật con trỏ soạn thảo hay gửi thay đổi nội dung.
Chủ sở hữu có thể quản lý quyền chia sẻ và thu hồi quyền của từng người dùng
trong bảng “Quyền truy cập”; các phiên WebSocket đang mở của người bị thu hồi
quyền sẽ bị đóng.
Định dạng đang chọn được giữ trong phiên làm việc, kể cả khi xóa nội dung hoặc
chuyển tài liệu. Có thể đổi tên tài liệu từ tiêu đề ở thanh trên cùng.

Thanh công cụ hỗ trợ định dạng chữ, căn lề, danh sách đầu dòng và đánh số,
giãn dòng và chèn ảnh. Khu vực soạn thảo dùng khổ A4
(210 × 297 mm), lề 25,4 mm (1 inch) mỗi phía, đồng bộ giữa trang soạn thảo,
PDF và chế độ in; font Arial 11 pt và giãn dòng 1,15 mặc định.
Nội dung văn bản chảy liên tục giữa các trang; ảnh và dòng văn bản được tự
chuyển sang vùng nội dung trang tiếp theo khi chạm lề dưới.
Nút “Xuất PDF” tạo và tải trực tiếp tệp PDF về máy, giữ khổ giấy A4, định dạng
văn bản và ảnh; không mở hộp thoại in.
Thước ngang cho phép kéo điểm đánh dấu để điều chỉnh thụt lề trái, dòng đầu và
lề phải của đoạn văn hoặc tiêu đề đang chọn.
Danh sách đánh số chỉ được tạo khi chọn nút đánh số; nhập `1. ` không tự chuyển
thành danh sách. Cỡ chữ và font của dấu danh sách đồng bộ với nội dung.
Khi chọn văn bản, ô cỡ chữ hiển thị cỡ đang dùng; thay đổi cỡ chữ áp dụng cho
vùng chọn và giữ vùng chọn sau khi chỉnh sửa.
Thanh công cụ bám ngay dưới thanh tiêu đề khi cuộn tài liệu. Bộ đếm từ cập nhật
theo nội dung và bỏ qua các phần chỉ có dấu câu hoặc emoji.
Cỡ chữ nội dung dùng point (pt) và khớp với cỡ đã chọn trong thanh công cụ.

Lịch sử phiên bản cho phép lưu bản chụp nội dung, xem lại và khôi phục. Trước
khi khôi phục, nội dung hiện tại được lưu thành một phiên bản để có thể quay lại.

