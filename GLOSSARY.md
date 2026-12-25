# So sánh tài liệu

Công cụ cho thấy một tập tài liệu markdown và Excel đã thay đổi thế nào giữa hai thời điểm.

## Language

**Bản**:
Một trong hai phía của phép so sánh, là tập hợp file tài liệu gom từ một hoặc nhiều Nguồn. Luôn có đúng hai Bản: **Bản trước** và **Bản sau**.
_Avoid_: version, phiên bản, input

**Nguồn**:
Một zip, một folder hoặc một file lẻ được đưa vào một Bản.
_Avoid_: upload, input

**Cặp file**:
Một file ở Bản trước và một file ở Bản sau được coi là cùng một tài liệu.
_Avoid_: match

**Đổi chỗ**:
Cặp file có đường dẫn khác nhau, do đổi tên hoặc chuyển folder. Bản thân việc đổi chỗ không phải là thay đổi; chỉ khác biệt nội dung mới tính.
_Avoid_: đổi tên, di chuyển, xóa + thêm mới

**Ô sửa**:
Ô Excel nằm ở hàng và cột có mặt trong cả hai Bản nhưng khác giá trị hoặc công thức. Ô thuộc hàng, cột thêm hoặc xóa không phải là ô sửa.
_Avoid_: ô thay đổi

**Phiên**:
Toàn bộ việc đang làm trong một tab: hai Bản, góp ý, dấu đã xem, kết quả duyệt. Sống qua lần tải lại trang và kết thúc khi đóng tab hoặc xóa phiên.
_Avoid_: lịch sử, tài khoản

**Cùng thay đổi**:
Các file được sửa có phần chữ (hoặc ô) thêm, bớt giống hệt nhau theo cùng thứ tự, dù phần còn lại của file khác nhau. File mới và file bị xóa không xét.
_Avoid_: trùng lặp, file giống nhau

**Kết quả duyệt**:
Kết luận của người duyệt về Bản sau: "Ổn" hoặc "Cần sửa", kèm nhận xét chung và các góp ý.
_Avoid_: approve, reject
