# So sánh tài liệu

Xem file markdown (`.md`) và Excel (`.xlsx`, `.xlsm`, `.xlsb`, `.xls`) đã thay đổi thế nào giữa hai bản, theo kiểu "Files changed" của GitHub. Mỗi bản có thể là zip, folder, file lẻ hoặc trộn lẫn. Tất cả chạy trong trình duyệt, file không rời khỏi máy.

## Dùng

Mở https://mirindaq.github.io/tool-check-md/ rồi thả bản trước và bản sau vào hai ô.

Danh sách bên trái xem được theo folder, hoặc theo tài liệu: mỗi tên tài liệu một cụm, ghi rõ bản trước và bản sau có file nào.

Góp ý được theo dòng, theo ô Excel hoặc cả file, rồi copy tất cả từ khung "Danh sách góp ý" để gửi. Phím `J` `K` chuyển file, `V` đánh dấu đã xem rồi sang file kế.

Muốn dùng offline thì tự build:

```sh
npm install
npm run build
```

Sau đó mở `dist/index.html`, bấm đúp là được, không cần server.

## Lưu phiên

Đóng trình duyệt rồi mở lại thì file, góp ý và dấu "Đã xem" vẫn còn, cho tới khi đổi file, bấm "Xóa phiên" hoặc xóa dữ liệu trình duyệt. Tất cả nằm trên máy người dùng:

- Góp ý, tùy chọn: `localStorage`. File: IndexedDB, tối đa 300 MB mỗi phiên.
- Ai dùng chung hồ sơ trình duyệt trên máy đó đều mở lại được. File có mã hóa nhưng chìa nằm cùng chỗ nên không ngăn được việc này. Dùng máy chung thì nhớ bấm "Xóa phiên".
- Mỗi tab đang mở có phiên riêng. Tab mới mở lại phiên gần nhất mà không tab nào đang dùng.
- Trình duyệt vẫn có thể tự dọn, ví dụ chế độ ẩn danh, hoặc Safari khi lâu không mở trang.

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
