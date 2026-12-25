const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}';
const TOKEN = new RegExp(`[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}_])+|\\s+|.`, 'gsu');

/** Tách thành từ, khoảng trắng và dấu câu; nối lại đúng bằng chuỗi gốc. */
export const tokenize = (text: string): string[] => text.match(TOKEN) ?? [];
