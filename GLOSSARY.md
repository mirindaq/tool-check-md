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

**Tài liệu**:
Các file có cùng tên khi bỏ folder, đuôi file và phần đánh dấu bản sao như "(1)". Một tài liệu có thể gồm nhiều file ở mỗi Bản.
_Avoid_: cụm, nhóm file

**Đổi chỗ**:
Cặp file có đường dẫn khác nhau, do đổi tên hoặc chuyển folder. Bản thân việc đổi chỗ không phải là thay đổi; chỉ khác biệt nội dung mới tính.
_Avoid_: đổi tên, di chuyển, xóa + thêm mới

**Ô sửa**:
Ô Excel nằm ở hàng và cột có mặt trong cả hai Bản nhưng khác giá trị hoặc công thức. Ô thuộc hàng, cột thêm hoặc xóa không phải là ô sửa.
_Avoid_: ô thay đổi

**Phiên**:
Hai Bản cùng góp ý và dấu đã xem của một lần duyệt. Nằm lại trên máy sau khi đóng trình duyệt, kết thúc khi xóa phiên; đổi file thì phiên chuyển sang file mới.
_Avoid_: lịch sử, tài khoản
