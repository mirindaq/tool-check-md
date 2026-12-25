# So sánh tài liệu

Xem file markdown (`.md`) và Excel (`.xlsx`, `.xlsm`, `.xlsb`, `.xls`) đã thay đổi thế nào giữa hai bản, theo kiểu "Files changed" của GitHub. Mỗi bản có thể là zip, folder, file lẻ hoặc trộn lẫn. Tất cả chạy trong trình duyệt, file không rời khỏi máy.

## Dùng

Mở https://mirindaq.github.io/tool-check-md/ rồi thả bản trước và bản sau vào hai ô.

Việc duyệt đi theo ba bước:

1. **Tổng quan**: file nào đổi, đổi gì. Các file sửa giống hệt nhau được gom thành nhóm.
2. **Duyệt**: đọc từng file, góp ý theo dòng, theo ô Excel hoặc cả file. Phím `J` `K` chuyển file, `V` đánh dấu đã xem rồi sang file kế.
3. **Kết thúc**: chọn "Ổn" hoặc "Cần sửa", rồi copy kết quả để gửi.

Chỉ có một file thay đổi thì vào thẳng bước Duyệt.

Muốn dùng offline thì tự build:

```sh
npm install
npm run build
```

Sau đó mở `dist/index.html`, bấm đúp là được, không cần server.

## Lưu tạm

Tải lại trang thì file, góp ý và dấu "Đã xem" vẫn còn. Tất cả nằm trong trình duyệt của người dùng, theo từng tab:

- Góp ý, tùy chọn: `sessionStorage`.
- File: IndexedDB, mã hóa AES-256-GCM, chìa nằm ở `sessionStorage` nên đóng tab là không đọc lại được. Bản mã hóa còn sót được xóa ở lần mở tool sau.
- Nút "Xóa phiên" xóa ngay tất cả.

## So sánh Excel

- So giá trị và công thức của từng ô. Hàng, cột chen giữa được nhận ra, không làm phần còn lại bị báo đổi.
- Không so: định dạng (màu, font, kiểu số), biểu đồ, hình ảnh, ghi chú, macro.
- Hàng bị sắp xếp lại hiện thành xóa ở chỗ cũ, thêm ở chỗ mới.
- File có mật khẩu không đọc được.

Thư viện đọc Excel (SheetJS) lấy từ cdn.sheetjs.com vì bản trên npm đã cũ và có lỗ hổng.

## Phát triển

- `npm run dev`: chạy server phát triển
- `npm test`: chạy test phần lõi
- Đẩy lên `main` là GitHub Actions tự test, build và đưa lên GitHub Pages

`src/core` là phần đọc nguồn, ghép file và diff, không phụ thuộc giao diện. `src/ui` là giao diện. Thuật ngữ nằm trong `GLOSSARY.md`.
