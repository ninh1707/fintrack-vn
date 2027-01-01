# FinTrack VN

## Quick Start
```bash
git clone <URL_REPOSITORY_CUA_BAN>
cd expense-tracker-main
npm ci
cp .env.example .env
npm run dev
```
Trên Windows PowerShell, dùng `Copy-Item .env.example .env`. Thay `JWT_SECRET` bằng giá trị ngẫu nhiên tạo từ `openssl rand -hex 32`. Để dùng JSON store cục bộ, giữ `MONGODB_URI` trống; chỉ điền URI khi đã có MongoDB hoạt động. `ENABLE_DEMO_LOGIN` mặc định tắt, chỉ bật khi cần tài khoản demo trong môi trường phát triển. **Chỉ dùng npm**; không dùng Bun. Mở http://localhost:3000.

## Giới thiệu
Ứng dụng quản lý chi tiêu cá nhân với React, TypeScript, Express.

## Chức năng
Thu chi, ngân sách, tiết kiệm, định kỳ, báo cáo, quản trị và nhập sao kê ngân hàng từ tệp CSV/XLSX.

## Trạng thái tính năng
| Tính năng | Trạng thái | Ghi chú |
|---|---|---|
| Thu chi cá nhân | Đang triển khai | Có JSON store, cần kiểm thử trực tiếp |
| Nhập sao kê ngân hàng | Bổ sung | Đọc CSV/XLSX, ánh xạ cột, chuẩn hóa, phát hiện trùng, gợi ý danh mục theo từ khóa, xác nhận và hoàn tác theo đợt |
| Admin | Đang triển khai | Tạo tài khoản bằng `npm run admin:create` |
| Danh mục chung | Một phần | Danh mục động khi tạo giao dịch, dữ liệu cũ cần ánh xạ |
| MongoDB | Chưa hoàn tất | Kết nối có nhưng mô hình hiện dùng JSON store |
| Kiểm thử tự động | Một phần | Cần chạy `npm test` sau cài dependencies |

## Cấu hình
MongoDB là tùy chọn. Để trống `MONGODB_URI` nếu chưa cấu hình MongoDB; dữ liệu sẽ lưu trong `data/db.json`. Mỗi máy triển khai tạo kho dữ liệu riêng khi chạy lần đầu. Không đưa `.env`, `data/db.json` hoặc dữ liệu tài khoản thật vào kho mã nguồn hay file ZIP chia sẻ.

## Quản trị
Chạy `npm run admin:create`, nhập email hợp lệ và mật khẩu đủ 12 ký tự. Không đóng gói dữ liệu cá nhân vào ZIP.

## Kiểm tra
`npm run lint` · `npm run build` · `npm test`.

## Nhập sao kê ngân hàng
Người dùng đăng nhập FinTrack VN rồi tải lên tệp sao kê đã xuất từ ngân hàng. Hệ thống hỗ trợ `.csv` UTF-8 và `.xlsx`, tối đa 8 MB, 5.000 dòng và 100 cột, đọc trang tính đầu tiên trong workbook. Không yêu cầu thông tin đăng nhập ngân hàng và không kết nối trực tiếp tới ngân hàng. Tệp gốc chỉ được xử lý trong bộ nhớ của yêu cầu; hệ thống lưu giao dịch sau khi người dùng xác nhận và lưu lịch sử đợt nhập.

Quy trình gồm: tải tệp → nhận diện/điều chỉnh ánh xạ cột → chuẩn hóa ngày, số tiền và loại giao dịch → phát hiện giao dịch trùng → gợi ý danh mục dựa trên bộ từ khóa → xem trước/chỉnh danh mục → xác nhận nhập. Người dùng có thể hoàn tác theo từng đợt nhập. Các gợi ý danh mục là quy tắc từ khóa, không phải mô hình AI.

Tệp Excel `.xls` định dạng cũ chưa được hỗ trợ trực tiếp; hãy lưu lại thành `.xlsx` hoặc `.csv`. Dữ liệu CSV cần mã hóa UTF-8. Những tệp có cấu trúc khác thường có thể cần người dùng điều chỉnh ánh xạ cột. Mặc định giới hạn 5.000 dòng và 8 MB mỗi tệp.

## API
- `POST /api/imports/preview` – phân tích và xem trước sao kê.
- `POST /api/imports/confirm` – xác nhận nhập các dòng đã chọn.
- `GET /api/imports` – xem lịch sử nhập của tài khoản.
- `POST /api/imports/:id/undo` – hoàn tác một đợt nhập.

Các endpoint nhập sao kê yêu cầu Bearer token và giới hạn tần suất. `/api/health` hiển thị trạng thái hệ thống.

## Tài liệu
Xem [`docs/`](docs/) và [`CHANGELOG.md`](CHANGELOG.md).

## Bản quyền
MIT – xem [`LICENSE`](LICENSE).
