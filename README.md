# So sánh Markdown

Xem các file `.md` đã thay đổi thế nào giữa hai bản, theo kiểu "Files changed" của GitHub. Mỗi bản có thể là zip, folder, file md lẻ hoặc trộn lẫn. Tất cả chạy trong trình duyệt, file không rời khỏi máy.

## Dùng

Mở https://mirindaq.github.io/tool-check-md/ rồi thả bản trước và bản sau vào hai ô.

Muốn dùng offline thì tự build:

```sh
npm install
npm run build
```

Sau đó mở `dist/index.html`, bấm đúp là được, không cần server.

## Phát triển

- `npm run dev`: chạy server phát triển
- `npm test`: chạy test phần lõi
- Đẩy lên `main` là GitHub Actions tự test, build và đưa lên GitHub Pages

`src/core` là phần đọc nguồn, ghép file và diff, không phụ thuộc giao diện. `src/ui` là giao diện. Thuật ngữ nằm trong `GLOSSARY.md`.
