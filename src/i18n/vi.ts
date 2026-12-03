import type { MessageKey } from './en';

const vi: Record<MessageKey, string> = {
  'app.title': 'PDF → DOCX / XLSX · chuyển đổi ngay trên máy bạn',
  'app.titleDocx': 'PDF → DOCX',
  'app.titleXlsx': 'PDF → XLSX',
  'app.badge': '100% trên máy bạn',
  'app.tagline':
    'Chuyển nhiều file PDF sang Word hoặc Excel cùng lúc, ngay trong trình duyệt. File không được tải lên server nào.',

  'drop.title': 'Kéo & thả file PDF vào đây',
  'drop.or': 'hoặc',
  'drop.browse': 'chọn file',
  'drop.suffix': '— chọn được nhiều file, kể cả cả thư mục',

  'field.language': 'Ngôn ngữ',
  'field.format': 'Chuyển sang',
  'field.mode': 'Chế độ chuyển',
  'field.imageScale': 'Độ nét ảnh',
  'field.ocr': 'OCR cho PDF scan',
  'field.ocrLangs': 'Ngôn ngữ OCR',
  'field.columns': 'Nhận diện bố cục 2 cột',
  'field.autoStart': 'Tự động chuyển khi thêm file',

  'format.docx': 'Word (.docx)',
  'format.xlsx': 'Excel (.xlsx)',

  'mode.text': 'Văn bản (sửa được)',
  'mode.layout': 'Bố cục gốc (neo tuyệt đối)',
  'mode.visual': 'Hình ảnh (giữ nguyên trang)',

  'scale.72': '72 dpi (nhẹ)',
  'scale.108': '108 dpi',
  'scale.144': '144 dpi',
  'scale.216': '216 dpi (nét)',

  'ocr.auto': 'Tự động khi trang không có chữ',
  'ocr.force': 'Luôn chạy OCR',
  'ocr.off': 'Tắt',

  'ocrLang.vieEng': 'Tiếng Việt + Anh',
  'ocrLang.chiEng': 'Tiếng Trung + Anh',
  'ocrLang.jpnEng': 'Tiếng Nhật + Anh',
  'ocrLang.korEng': 'Tiếng Hàn + Anh',
  'ocrLang.rusEng': 'Tiếng Nga + Anh',
  'ocrLang.eng': 'Chỉ tiếng Anh',

  'action.convert': 'Chuyển đổi',
  'action.converting': 'Đang chuyển đổi…',
  'action.convertCount': 'Chuyển đổi ({count})',
  'action.convertAgain': 'Chuyển đổi lại',
  'action.downloadAll': 'Tải tất cả (.zip)',
  'action.zipping': 'Đang nén…',
  'action.clear': 'Xóa danh sách',
  'action.download': 'Tải .{ext}',
  'action.downloadPages': 'Tải .{ext} ({pages})',
  'action.retry': 'Thử lại',
  'action.remove': 'Xóa',

  'summary.empty': 'Chưa có file nào.',
  'summary.files': 'File: {count}',
  'summary.done': 'Xong: {count}',
  'summary.running': 'Đang chạy: {count}',
  'summary.queued': 'Chờ: {count}',
  'summary.failed': 'Lỗi: {count}',

  'status.queued': 'Chờ',
  'status.processing': 'Đang xử lý…',
  'status.done': 'Xong',
  'status.error': 'Lỗi',
  'status.readingPdf': 'Đang đọc PDF…',

  'progress.reading': 'Đọc trang {page}/{pages}',
  'progress.ocr': 'OCR trang {page}/{pages}',
  'progress.render': 'Dựng ảnh trang {page}/{pages}',
  'progress.write': 'Đang ghi file .{ext}…',

  'batch.converting': 'Đang chuyển đổi {done}/{total} file · {percent}%',

  'toast.noPdf': 'Không tìm thấy file PDF nào.',
  'toast.zipFailed': 'Không tạo được file ZIP.',

  'footnote.title': 'Lưu ý:',
  'footnote.body':
    'file được xử lý bằng JavaScript ngay trên máy bạn. Word: chế độ bố cục gốc giữ từng dòng đúng vị trí như PDF, chế độ văn bản dựng lại đoạn gọn hơn, chế độ hình ảnh giữ trang giống hệt từng pixel. Excel: cả file PDF thành một sheet duy nhất, ô dữ liệu bám theo các cột của PDF nên bảng biểu, bảng giá, sao kê vẫn đọc và lọc được ngay. Trang chỉ có một ảnh lớn (bìa, bản scan) luôn được giữ nguyên dạng ảnh khi ra Word. OCR tải dữ liệu ngôn ngữ (~5–15 MB) từ CDN ở lần dùng đầu tiên.',

  'warning.blankPages':
    'Các trang không có lớp văn bản (PDF scan) đã bị bỏ trống: {pages}. Bật OCR để chuyển các trang này.',
  'warning.picturePages':
    'Các trang là hình (bìa hoặc bản scan) được giữ nguyên dưới dạng ảnh: {pages}.',
  'warning.ocr': '{count} trang được nhận dạng bằng OCR — hãy đọc lại để sửa lỗi chính tả nếu có.',

  'error.password': 'PDF được bảo vệ bằng mật khẩu nên không thể chuyển đổi.',
  'error.invalidPdf': 'File không phải PDF hợp lệ hoặc đã bị hỏng.',
  'error.unreadablePdf': 'Không đọc được nội dung PDF.',
  'error.canvas': 'Trình duyệt không hỗ trợ canvas 2D.',
  'error.pageImage': 'Không thể tạo ảnh từ trang PDF.',
  'error.oldBrowser':
    'Trình duyệt này quá cũ để chuyển đổi. Hãy cập nhật Chrome, Edge, Firefox hoặc Safari.',
  'action.cancel': 'Dừng',
  'status.cancelled': 'Đã dừng',
  'warning.imageLimit': 'Trang có hơn 60 hình chỉ giữ lại 60 hình đầu: {pages}.',
  'error.ocr': 'Bước OCR bị lỗi. Kiểm tra kết nối mạng rồi thử lại.',
};

export default vi;
