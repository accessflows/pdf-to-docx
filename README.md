# PDF → DOCX / XLSX (chạy hoàn toàn trên máy người dùng)

Trang web tĩnh chuyển PDF sang **DOCX hoặc XLSX ngay trong trình duyệt**: file không được upload lên server nào,
không cần backend, chạy được offline sau lần tải đầu.

## Tính năng

- **Chọn định dạng đầu ra**: Word (`.docx`) hoặc Excel (`.xlsx`) — ô "Chuyển sang" ngay trên hàng tuỳ chọn,
  lưu vào `localStorage`. Chọn Excel thì các tuỳ chọn chỉ dành cho Word (chế độ chuyển, độ nét ảnh, nhận diện
  2 cột) tự ẩn đi; nút tải, tên file và ZIP đều đổi đuôi theo định dạng của từng file.
- **Nhiều file cùng lúc**: kéo & thả (kể cả cả thư mục), hàng đợi chạy song song có giới hạn theo số core CPU.
  Tự động chuyển khi thêm file (có thể tắt); nút chính đổi thành "Chuyển đổi lại" khi mọi file đã xong,
  và luôn có thanh tiến trình tổng + % từng file.
- **Ba chế độ chuyển Word**
  - `Bố cục gốc (neo tuyệt đối)`: giữ **từng dòng chữ và từng ảnh đúng toạ độ** trong PDF
    (mỗi dòng là một `w:framePr` neo theo trang, ảnh là floating picture `behindDoc`), nên DOCX trông
    gần như bản gốc mà chữ vẫn sửa được. Đo trên `sample.pdf` rồi xuất lại bằng Word: lệch **0,0–0,2 pt**
    theo cả x và y, cỡ chữ khớp 100% ở các dòng so khớp được (chế độ văn bản: lệch tới 34–51 pt).
  - `Văn bản (sửa được)`: dựng lại đoạn văn, tiêu đề, chữ đậm/nghiêng, giãn dòng, lề, khổ giấy — DOCX sạch
    và dễ sửa nhất. Hình ảnh trong PDF (ảnh chụp, hình minh hoạ, logo) được nhúng lại đúng vị trí.
  - `Hình ảnh (giữ nguyên trang)`: mỗi trang PDF thành một ảnh PNG trong DOCX, giống bản gốc 100% nhưng không sửa chữ được.

  Ở cả ba chế độ, trang chỉ có một ảnh lớn (bìa sách, trang scan) được giữ nguyên cả trang dưới dạng ảnh.
  Chữ được giữ cả **màu**, đậm/nghiêng, tên font; ảnh mask 1-bit (scan đen/trắng) và trang bị `/Rotate`
  (scan ngang, sách khổ ngang) cũng được xử lý đúng.
- **Chế độ Excel** (`.xlsx`): **cả file PDF thành một sheet duy nhất** — các trang nối tiếp nhau từ trên
  xuống, cách nhau một dòng trống, nên lọc/sắp xếp/tính tổng được ngay trên toàn bộ tài liệu thay vì phải
  chuyển qua lại giữa các sheet. Bảng có đường kẻ được đọc **chính xác từ
  các đường kẻ vector** trong content stream (kỹ thuật *lattice*, giống Camelot): mỗi đường kẻ là một cạnh ô,
  các đường cắt nhau tạo thành lưới, ô nào phủ nhiều cột thì ghi `mergeCells` đúng như bản vẽ. Trang **không**
  có đường kẻ vẫn dùng cách dò theo khoảng trống ngang (mỗi dòng chữ một hàng, mỗi khoảng trống lớn một ranh
  giới ô); tiêu đề, ghi chú nằm ngoài bảng được chèn lại **đúng thứ tự dọc** trong sheet thay vì dồn xuống cuối.
  Ô nhiều dòng được gộp thành một chuỗi. Số được ghi dạng **giá trị số** để tính toán được ngay; trường hợp mơ hồ
  (`1,234` = 1234 hay 1.234?) giữ nguyên text, trừ khi **cả cột** chứng minh cách nhóm hàng nghìn
  (`1,500,000` cạnh `900,000`) — khi đó cả cột được đọc là số. Số có số 0 đứng đầu (mã đơn, SĐT) và số quá
  15 chữ số luôn giữ dạng text. Sheet không lưu được hình ảnh nên trang scan/bìa đi qua OCR (nếu bật) hoặc để
  trống kèm cảnh báo.
- **OCR cho PDF scan** (tesseract.js): tự động nhận dạng trang không có lớp văn bản, chọn được bộ ngôn ngữ
  Anh / Việt / Trung / Nhật / Hàn / Nga (mỗi ngôn ngữ ghép với tiếng Anh để nhận đúng ký tự Latin).
  Trang scan/bìa bị phủ kín bởi một ảnh được giữ nguyên dạng ảnh thay vì OCR khi ra Word (chọn "Luôn chạy OCR" để ép).
- **Nhận diện bố cục 2 cột** (có thể tắt, chỉ áp dụng cho Word).
- **Dừng giữa chừng**: nút "Dừng" huỷ ngay giữa các trang, file đang làm quay lại hàng đợi.
- Tải từng file (`.docx` / `.xlsx`) hoặc tải tất cả thành một file `.zip` (giữ đúng đuôi từng file).
- **Giao diện 6 ngôn ngữ**: English (mặc định), Tiếng Việt, 中文, 日本語, 한국어, Русский — ô chọn ở góc trên
  bên phải, lưu vào `localStorage`, đổi cả `<html lang>` và tiêu đề tab. Sáng/tối theo hệ điều hành.
- **Nhẹ lúc mở trang**: pdf.js chỉ được tải khi bạn thả file đầu tiên (bundle đầu ~45 KB gzip thay vì ~253 KB).
- **Chạy offline thật**: service worker precache app shell + asset sau lần tải đầu.

## Ngôn ngữ giao diện

Bản dịch nằm trong `src/i18n/`: `en.ts` là từ điển gốc (định nghĩa `MessageKey`), các file còn lại phải
có đủ khoá và đủ placeholder như `en.ts` — test `tests/i18n.test.ts` kiểm tra điều này.

Thêm ngôn ngữ mới: tạo file từ điển, đăng ký trong `DICTIONARIES` + `LOCALES` (`src/i18n/index.ts`),
thêm dòng vào `OCR_LANGS_BY_LOCALE` và `PAGE_FORMS` nếu ngôn ngữ đó cần dạng số nhiều riêng.

Cảnh báo và lỗi từ tầng chuyển đổi là dữ liệu có mã (`{ code, pages }`, `ConvertError`), giao diện mới
dịch thành câu — nhờ vậy đổi ngôn ngữ không cần chuyển lại file.

## Chạy

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # build tĩnh vào dist/ (+ sw.js precache)
npm run preview    # xem thử bản build
npm test           # unit + integration test (Node)
npm run test:e2e   # smoke test trên trình duyệt thật (Playwright, tự build + preview)
```

`npm run build` tự động copy font chuẩn + CMaps của pdf.js vào `public/pdfjs` (script `scripts/copy-pdfjs-assets.mjs`)
để trình duyệt không phải gọi CDN khi đo font hoặc gặp file CJK, rồi sinh `dist/sw.js` liệt kê toàn bộ asset
đã hash để service worker precache.

## Cách hoạt động

```
File PDF
  └─ pdf.js (worker)          đọc trang + getTextContent() -> fragment có toạ độ, cỡ chữ, font
      │                       + getOperatorList() -> ảnh/mask vẽ trên trang, màu chữ, cờ chữ ẩn (bản scan)
      ├─ src/core/anchoredLayout  gộp fragment thành từng dòng, giữ nguyên x/baseline (chế độ bố cục)
      ├─ src/core/textLayout  gộp dòng, tách cột, gom đoạn, suy ra heading / canh giữa / giãn dòng (chế độ văn bản)
      │   └─ src/core/docxBuild  -> Paragraph/TextRun, frame neo tuyệt đối hoặc floating picture
      ├─ src/core/tableLayout  dòng -> hàng, khoảng trống ngang -> ranh giới ô, dò cột toàn trang (chế độ Excel)
      ├─ src/core/pdfRules   content stream -> đường kẻ ngang/dọc (theo CTM, đúng cả trang /Rotate)
      ├─ src/core/tableDetect  đường kẻ -> lưới ô + merge; ghép lại phần chữ ngoài bảng theo thứ tự dọc
      │   └─ src/core/xlsxBuild  -> sheet XML + styles, mergeCells  (OOXML thuần qua JSZip)
      └─ src/core/imageEncode    pixel của ảnh -> PNG/JPEG (canvas trong trình duyệt, PNG thuần trong Node)
          └─ Packer / JSZip      -> Blob .docx hoặc .xlsx  -> tải về hoặc nén ZIP
```

- Toạ độ của fragment được lấy qua **viewport** của trang, nên trang có `/Rotate` (scan ngang) vẫn đúng khổ
  giấy và đúng vị trí chữ; ảnh mask 1-bit được tô bằng màu fill hiện hành (PDF stencil mask).
- Chế độ bố cục gốc: mỗi dòng thành một paragraph có `w:framePr` neo theo trang (`hAnchor/vAnchor=page`,
  `wrap=none`, `lineRule=exact`), ảnh thành floating picture `behindDoc` cùng toạ độ. Không có gì chảy lại,
  nên vị trí khớp bản gốc; đổi lại mỗi dòng là một khung riêng nên sửa nhiều sẽ dễ lệch.
- Chế độ hình ảnh: `page.render()` vào canvas → PNG → `ImageRun` với kích thước trang gốc.
- Chế độ văn bản: mỗi ảnh được vẽ trên trang (XObject hoặc inline) được nhúng lại theo đúng khung và thứ tự
  xuất hiện, thu nhỏ cho vừa lề nếu cần. Trang không có chữ dùng được (chữ ẩn hoặc không có text layer) mà
  lại được phủ gần kín bằng một ảnh — bìa sách, trang scan, poster — được giữ nguyên cả trang dưới dạng ảnh.
  Từ 200.000 pixel trở lên, ảnh không có kênh trong suốt được lưu bằng JPEG để DOCX không phình to.
- Trang không có text layer và không có ảnh: nếu bật OCR, trang được render rồi đưa qua tesseract.js
  (dữ liệu ngôn ngữ tải từ CDN ở lần đầu, sau đó trình duyệt cache lại); nếu tắt OCR, trang bị bỏ trống và có cảnh báo.
- Chế độ Excel: bảng **có đường kẻ** được đọc từ chính các đường kẻ vector (lattice), nên cột/hàng/ô merge
  khớp bản vẽ; trang **không** kẻ dùng cách dò khoảng trống (fragment được gộp dòng y như Word, rồi cắt thành ô
  ở mỗi khoảng trống ngang > 1,6× cỡ chữ, sàn 6 pt — khoảng trắng bình thường trong câu vẫn nằm trong cùng một ô).
  Lưới cột dò trên **toàn trang**: ô nhỏ nhất định nghĩa cột trước, ô lớn hơn chỉ được nới rộng cột nếu không
  vượt 1,5× bề rộng cột đó, nên tiêu đề chạy ngang trang không biến cả bảng thành một cột. Ô phủ ≥60% vùng của
  nhiều cột liền nhau thì ghi thành `mergeCells`; ô rơi vào chỗ đã bị ô trước chiếm thì bị bỏ (không ghi đè).
  Số được ghi bằng `<v>` (giá trị thật) chỉ khi đọc được **không phải đoán**, hoặc khi cả cột chứng minh cách
  nhóm hàng nghìn. Cả tài liệu là **một sheet** tên `PDF`: các trang nối tiếp nhau, cách nhau một dòng trống,
  độ rộng cột lấy theo trang rộng nhất, `mergeCells` tính theo toạ độ thật trên sheet. Không dùng công thức,
  biểu đồ hay định dạng số. Bảng không có đường kẻ nào (chỉ canh cột bằng khoảng trắng) vẫn có thể lệch nếu
  cột quá sát nhau.

| Đường dẫn | Vai trò |
| --- | --- |
| `src/main.ts` | Toàn bộ UI: dropzone, hàng đợi, tiến trình, tải file/zip |
| `src/i18n/` | Từ điển 6 ngôn ngữ + hàm `t()`, `formatPages()` |
| `src/core/pdfExtract.ts` | pdf.js → fragment văn bản, nhận biết đậm/nghiêng/tên font |
| `src/core/pdfImages.ts` | pdf.js operator list → khung của từng ảnh + mask, chữ ẩn, màu chữ |
| `src/core/anchoredLayout.ts` | Fragment → dòng giữ đúng toạ độ (nền của chế độ bố cục gốc) |
| `src/core/imageEncode.ts` | pixel pdf.js (kể cả mask 1-bit) → PNG/JPEG (không cần canvas khi chạy test) |
| `src/core/textLayout.ts` | Engine bố cục thuần (không phụ thuộc DOM) — được unit test kỹ nhất |
| `src/core/docxBuild.ts` | Layout + ảnh + màu → DOCX (bố cục gốc, văn bản, hình ảnh) |
| `src/core/tableLayout.ts` | Fragment → lưới ô theo khoảng trống, dò cột, merge, đọc số (thuần, dễ test) |
| `src/core/pdfRules.ts` | Operator list → đường kẻ ngang/dọc, đúng toạ độ và đúng cả trang xoay |
| `src/core/tableDetect.ts` | Đường kẻ → lưới bảng + ô merge, ghép phần chữ ngoài bảng theo thứ tự dọc |
| `src/core/xlsxBuild.ts` | Lưới ô → XLSX (OOXML thuần + JSZip, cả tài liệu một sheet) |
| `src/core/renderPages.ts` | Render trang PDF ra canvas/PNG |
| `src/core/ocr.ts` | Bọc tesseract.js, giữ worker để tái sử dụng giữa các file |
| `src/core/convert.ts` | Ghép toàn bộ pipeline cho một file, sinh cảnh báo, hỗ trợ huỷ |
| `scripts/offline-plugin.mjs` | Sinh `sw.js` precache asset sau khi build |
| `tests/e2e/` | Smoke test Playwright trên bundle thật |

## Giới hạn đã biết

- Không chế độ nào tái tạo **bảng, biểu đồ, công thức, hình vẽ vector hay chữ nghệ thuật**: chế độ bố cục gốc
  đặt chữ và ảnh đúng chỗ nhưng đường kẻ vector vẫn mất; chế độ hình ảnh giữ được tất cả nhưng không sửa được.
- Chế độ bố cục gốc dùng font thay thế khi PDF nhúng font lạ, nên một dòng có thể xuống hàng khác chỗ hoặc
  dài/ngắn hơn một chút. Chữ **xoay** (watermark, tiêu đề dọc) hiện vẫn được đặt nằm ngang.
- Chế độ văn bản **không tái tạo** bảng, biểu đồ, công thức, hình vẽ vector hay chữ nghệ thuật.
  Hình ảnh bitmap thì được giữ lại, nhưng hiệu ứng trong suốt phức tạp và vị trí chồng lên chữ có thể lệch.
- PDF scan không có text layer: cần OCR (chậm hơn, có thể sai chính tả) hoặc chế độ hình ảnh. Trang scan
  bị phủ kín bởi một ảnh được giữ nguyên dạng ảnh (không tự OCR) — chọn "Luôn chạy OCR" nếu muốn chữ sửa được.
- Nhận diện 2 cột chỉ áp dụng cho bố cục 2 cột đơn giản; nếu có dòng chạy ngang qua giữa trang thì tự động
  quay về 1 cột để không làm sai thứ tự đọc. Trang có hơn 60 hình chỉ giữ 60 hình đầu (có cảnh báo).
- Font trong DOCX được suy ra từ tên font nhúng; font lạ sẽ dùng font mặc định của Word.
- Chế độ Excel **không nhận diện bảng chỉ dựa vào đường kẻ**: bảng canh cột bằng khoảng trắng (không kẻ) vẫn
  được dò theo khoảng trống, nhưng hai cột dính sát nhau sẽ ra một ô. Ngược lại, bảng có đường kẻ được đọc từ
  chính đường kẻ nên khớp bản vẽ. Dòng văn bản dài xuống nhiều hàng thì mỗi hàng thành một hàng tính của sheet.
  Ô nhiều dòng trong một ô PDF bị tách thành nhiều hàng, và hình ảnh không được đưa vào sheet. Vì cả tài liệu
  dồn vào một sheet, các trang có số cột khác nhau sẽ dùng chung lưới cột rộng nhất — trang ít cột vẫn đúng
  thứ tự nhưng không còn "cô lập" như khi mỗi trang một sheet.
- PDF có mật khẩu sẽ báo lỗi rõ ràng (không hỗ trợ mở khoá).
- OCR cần internet ở lần dùng đầu tiên để tải core WASM + dữ liệu ngôn ngữ.
- Trình duyệt rất cũ (thiếu `CompressionStream`) sẽ thấy thông báo thay vì chuyển đổi.

## Kiểm thử

```bash
npm test           # unit + integration (Node)
npm run test:e2e   # smoke test trên Chromium thật (tự build + preview)
```

- `tests/textLayout.test.ts`: gộp dòng, chèn khoảng trắng bị thiếu, tách đoạn, nối từ bị gạch nối, tách cột, canh giữa.
- `tests/anchoredLayout.test.ts`: dòng giữ đúng x/baseline, gộp fragment cùng dòng, tách đoạn khi gặp khoảng trống lớn.
- `tests/imageEncode.test.ts`: mask 1-bit đúng cực tính + màu tô, RGB → RGBA, ảnh xám 1bpp.
- `tests/i18n.test.ts`: mỗi ngôn ngữ có đủ khoá và đúng placeholder như bản tiếng Anh, số nhiều "trang" theo từng ngôn ngữ.
- `tests/convert.test.ts`: chuyển PDF thật (sinh bằng `tests/helpers/createTestPdf.ts` và
  `tests/helpers/createImagePdf.ts`) → kiểm tra XML của DOCX, ảnh và mask được nhúng (`word/media/*`), toạ độ
  `w:framePr`, màu chữ (`w:color`), khổ giấy của trang `/Rotate`, mã cảnh báo/lỗi, dấu tiếng Việt.
- `tests/xlsx.test.ts`: đọc số (`1.234` mơ hồ → giữ text, `1,234,567` → 1234567), cắt ô theo khoảng trống,
  dò cột (kể cả tiêu đề chạy ngang), merge ô, độ rộng cột, tên cột `AA`/`AZ`, XML sheet, mergeCells, và
  `convertPdf` với `format: 'xlsx'` (một sheet duy nhất cho cả tài liệu, cảnh báo trang trắng, bỏ qua chế độ Word).
- `tests/tableDetect.test.ts`: giải mã path của pdf.js, đường kẻ theo CTM/save-restore/form XObject, gộp đường
  kẻ bị cắt, dò bảng (bỏ viền trang và đường gạch chân), merge ô khi thiếu đường kẻ, ghép chữ vào ô, nâng cấp
  số theo cột, thứ tự dọc giữa bảng và văn xuôi, và một PDF có bảng kẻ thật chạy hết pipeline.
- `tests/e2e/*.spec.ts`: chạy **bundle production** trên Chromium — chuyển 1 PDF ra DOCX, chuyển 1 PDF ra
  XLSX (đổi ô "Chuyển sang", tuỳ chọn Word tự ẩn, tên file `.xlsx`, XML sheet có dữ liệu), một PDF có **bảng kẻ**
  ra XLSX với từng ô đúng cột, không có lỗi console, và kiểm tra service worker đã precache app shell.
- `npm run fixtures` sinh `.tmp/sample.pdf` để thử tay trên giao diện.

## Deploy

Build ra `dist/` là thư mục tĩnh, `base: './'` nên chạy được ở bất kỳ thư mục con nào.

**GitHub Pages (đã bật sẵn)**: workflow `.github/workflows/deploy-pages.yml` chạy unit test → build → e2e → publish
mỗi lần push lên `main`. Site: **https://accessflows.github.io/pdf-to-docx/** — không cần cấu hình gì thêm.

- **Netlify / Vercel / Cloudflare Pages**: build command `npm run build`, publish directory `dist`.
- **Tự host**: copy `dist/` lên bất kỳ web server tĩnh nào.

Không cần cấu hình CORS hay bất kỳ biến môi trường nào.

App dùng **legacy build** của pdf.js (có polyfill sẵn): bản build mới cần `Uint8Array#toHex` (chỉ có từ Chrome 140)
và `Promise.try`, nên bản legacy là lựa chọn an toàn cho mọi trình duyệt; giá phải trả là ~13% kích thước.
Test trên Node cũng chạy đúng bản này nên không còn khác biệt giữa test và app thật.

Giấy phép: [MIT](LICENSE).
