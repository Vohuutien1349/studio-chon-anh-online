# Studio Chọn Ảnh Online

Bản Netlify dùng Firebase Authentication và Cloud Firestore. Trang Studio cũ và các link Apps Script chạy độc lập.

## Thiết lập

1. Đăng ký Firebase Web App trong dự án `chonanhtudrive`, bật Google trong Authentication và tạo Cloud Firestore. Điền cấu hình Firebase Web công khai vào `public/firebase-config.js`.
2. Bật Google Drive API trong dự án Google Cloud liên kết. Thiết lập màn hình đồng ý OAuth. Studio yêu cầu quyền `drive.readonly` khi chủ album đọc thư mục. Cấp quyền cho người thử trong chế độ Testing và làm theo yêu cầu xác minh của Google trước khi mở rộng.
3. Tạo site Netlify từ thư mục này qua Git. Netlify dùng `netlify.toml` để phục vụ `public` và đóng gói Netlify Functions. Bản tải tệp tĩnh đơn thuần không chạy được chức năng máy chủ.
4. Trong Netlify, đặt biến môi trường máy chủ `FIREBASE_SERVICE_ACCOUNT_JSON` bằng JSON tài khoản dịch vụ đã được cấp quyền đọc/ghi Firestore cho dự án. Đặt trong giao diện cấu hình của Netlify. Không đưa JSON vào mã nguồn.
5. Thêm hostname Netlify vào danh sách Authorized domains trong Firebase Authentication. Triển khai Firestore rules và chỉ mục sau khi kiểm tra các quy tắc hiện có của dự án. Bộ quy tắc mẫu dành cho dự án chỉ chạy Studio; nếu Firestore đang phục vụ ứng dụng khác thì giữ quy tắc của ứng dụng đó và bảo đảm không có quy tắc nào cấp truy cập trực tiếp vào collection `studioAlbums`.
6. Dùng hai tài khoản thử để kiểm tra quyền sở hữu, album trùng tên, link khách ẩn danh, gửi bổ sung và khóa link. Khách cần quyền xem thư mục Drive qua đường liên kết. Khóa link Studio không thay đổi quyền chia sẻ trực tiếp trên Drive.
