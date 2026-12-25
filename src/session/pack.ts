/** Gói một cây dữ liệu có chứa Uint8Array thành một dãy byte: 4 byte độ dài, JSON, rồi các mảng nối nhau. */
export function pack(value: unknown): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const json = JSON.stringify(value, (_, item) => {
    if (!(item instanceof Uint8Array)) return item;
    chunks.push(item);
    offset += item.length;
    return { $bytes: [offset - item.length, item.length] };
  });
  const head = new TextEncoder().encode(json);
  const out = new Uint8Array(4 + head.length + offset);
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4);
  let at = 4 + head.length;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

export function unpack(data: Uint8Array): unknown {
  const length = new DataView(data.buffer, data.byteOffset).getUint32(0);
  const base = 4 + length;
  return JSON.parse(new TextDecoder().decode(data.subarray(4, base)), (_, item) =>
    item && Array.isArray(item.$bytes) ? data.slice(base + item.$bytes[0], base + item.$bytes[0] + item.$bytes[1]) : item,
  );
}

const IV_BYTES = 12;

export const newKey = () => crypto.getRandomValues(new Uint8Array(32));

const importKey = (key: Uint8Array<ArrayBuffer>, use: KeyUsage) =>
  crypto.subtle.importKey('raw', key, 'AES-GCM', false, [use]);

/** AES-256-GCM, vector khởi tạo mới mỗi lần nằm ở đầu kết quả. */
export async function encrypt(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Blob> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importKey(key, 'encrypt'), data);
  return new Blob([iv, body]);
}

export async function decrypt(key: Uint8Array<ArrayBuffer>, blob: Blob): Promise<Uint8Array> {
  const data = new Uint8Array(await blob.arrayBuffer());
  const iv = data.subarray(0, IV_BYTES);
  const body = data.subarray(IV_BYTES);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await importKey(key, 'decrypt'), body));
}
