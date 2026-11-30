# Studio Chọn Ảnh Online dùng Apps Script chung

Người dùng đăng nhập Google trên Netlify. Firebase Authentication xác thực danh tính. Netlify Functions dùng một URL /exec và một ADMIN_KEY để kết nối đến Apps Script do chủ web quản lý. Dữ liệu lưu trong tab Studio Online Albums, phân theo UID đã xác thực. Khách mở link chọn ảnh trên Netlify.

## Apps Script

1. Trong dự án Apps Script đang phục vụ URL /exec chung, thêm tệp script tên StudioOnline và dán nội dung StudioOnline.gs.
2. Trong tệp hiện tại, tìm doPost(e). Sau dòng kiểm tra input.key với ADMIN_KEY và trước switch (input.action), thêm dòng sau:

   ```js
   if (input.action === 'studioOnline') return json_(studioOnlineRequest_(input));
   ```

   Code.gs trong gói là bản đầy đủ dựa trên phiên bản Studio 2026.12.01-raw-jpg-filter. Nếu mã đang chạy có chỉnh sửa riêng, dùng cách thêm một dòng để giữ các chỉnh sửa đó.
3. Giữ SHEET_ID và ADMIN_KEY trong Script properties. Bảng tính phải do chủ web quản lý và để riêng tư vì chứa dữ liệu của nhiều tài khoản.
4. Tại Deploy → Manage deployments, chỉnh bản triển khai hiện tại sang New version. Web app cần chạy bằng tài khoản triển khai và cho phép Netlify truy cập qua URL /exec. Giữ cùng URL để bảo toàn link cũ.

## Netlify

1. Cập nhật netlify/functions/studio.mjs và public/index.html trong repo Private. Thư mục apps-script chỉ dùng để cài trên Google.
2. Trong Project configuration → Environment variables, đặt STUDIO_APPS_SCRIPT_URL và STUDIO_APPS_SCRIPT_KEY cho Functions ở Production. Dùng URL /exec vừa cập nhật cùng giá trị ADMIN_KEY của dự án đó.
3. Giữ Firebase Authentication với Google và Authorized domain Netlify. Mã xác thực của bản này dùng dự án chonanhtudrive. Google Drive API vẫn cần bật để đọc thư mục.
4. Triển khai lại. Đăng nhập với hai tài khoản và kiểm tra mỗi tài khoản chỉ xem được album của mình. Mở link khách trong cửa sổ ẩn danh, gửi lần đầu, gửi bổ sung, rồi khóa và mở lại link.

## Dữ liệu hiện có

Apps Script cũ vẫn phục vụ link cũ qua các hàm hiện tại. Album Netlify từng lưu trong Firestore nằm trong kho cũ; bản cập nhật không chuyển chúng sang tab Studio Online Albums. Nếu Netlify còn dùng dữ liệu Firestore, giữ thông tin cấu hình cũ để có thể quay lại bằng cách bỏ hai biến STUDIO_APPS_SCRIPT và triển khai lại.
