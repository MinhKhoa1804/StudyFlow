const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
/** Word được đổi sẵn sang PDF lúc thêm vào app nên cũng xem theo từng trang như PDF. */
const PAGED_EXTENSIONS = new Set(['.pdf', '.docx', '.doc']);

export const isImageDoc = (ext: string): boolean => IMAGE_EXTENSIONS.has(ext);
export const isPagedDoc = (ext: string): boolean => PAGED_EXTENSIONS.has(ext);
