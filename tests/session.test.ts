import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, newKey, pack, unpack } from '../src/session/pack';

const sources = {
  before: [{ kind: 'zip', name: 'tài liệu.zip', bytes: new Uint8Array([1, 2, 3]) }],
  after: [
    { kind: 'folder', name: 'd', files: [{ path: 'd/a.md', bytes: new Uint8Array() }, { path: 'd/b.md', bytes: new Uint8Array([255, 0]) }], skipped: 2, nestedZips: ['x.zip'] },
  ],
};

describe('lưu phiên', () => {
  it('gói rồi mở ra y nguyên, kể cả mảng rỗng và tên tiếng Việt', () => {
    expect(unpack(pack(sources))).toEqual(sources);
  });

  it('mã hóa: đúng chìa thì đọc được, sai chìa hoặc bị sửa thì không', async () => {
    const key = newKey();
    const plain = new TextEncoder().encode('nội dung mật của tài liệu');
    const blob = await encrypt(key, plain);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(new TextDecoder().decode(bytes)).not.toContain('tài liệu');
    expect(await decrypt(key, blob)).toEqual(plain);
    await expect(decrypt(newKey(), blob)).rejects.toThrow();
    bytes[bytes.length - 1] ^= 1;
    await expect(decrypt(key, new Blob([bytes]))).rejects.toThrow();
  });
});
