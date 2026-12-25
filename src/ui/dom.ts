type Props = Record<string, string | number | boolean | EventListener | undefined>;

/** Tạo phần tử; nội dung chuỗi luôn thành text node nên file md không chèn được HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'function') el.addEventListener(key, value);
    else if (value === true) el.setAttribute(key, '');
    else if (value !== undefined && value !== false) el.setAttribute(key, String(value));
  }
  el.append(...children.filter((c) => c !== null));
  return el;
}

export const number = (n: number) => n.toLocaleString('vi-VN');
