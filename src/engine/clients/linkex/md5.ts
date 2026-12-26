/**
 * RFC 1321 MD5 の純粋 TypeScript 実装。
 *
 * - Buffer / node:crypto / TextEncoder に依存しない（Hermes / RN / bun のどこでも同じ結果）
 * - 入力は UTF-8 エンコードしてから処理する（日本語・絵文字も正確）
 * - 出力は小文字 32 桁の hex
 *
 * 外部パッケージは追加しない（リンクの署名計算にだけ使う小さな実装）。
 */

/** 文字列を UTF-8 のバイト列へ変換する（孤立サロゲートは U+FFFD = TextEncoder と同じ） */
function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];

  for (let i = 0; i < text.length; i += 1) {
    let codePoint = text.charCodeAt(i);

    if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
      if (i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
          i += 1;
        } else {
          codePoint = 0xfffd;
        }
      } else {
        codePoint = 0xfffd;
      }
    } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
      codePoint = 0xfffd;
    }

    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }

  return bytes;
}

/** RFC 1321 の K テーブル（floor(abs(sin(i + 1)) * 2^32)） */
const MD5_K: readonly number[] = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a,
  0xa8304613, 0xfd469501, 0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
  0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821, 0xf61e2562, 0xc040b340,
  0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8,
  0x676f02d9, 0x8d2a4c8a, 0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
  0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70, 0x289b7ec6, 0xeaa127fa,
  0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92,
  0xffeff47d, 0x85845dd1, 0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
  0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];

/** 各ラウンドの左ローテート量 */
const MD5_SHIFTS: readonly number[] = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

function leftRotate(value: number, shift: number): number {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

function wordToHexLE(word: number): string {
  let out = "";
  for (let i = 0; i < 4; i += 1) {
    const byte = (word >>> (i * 8)) & 0xff;
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

/** 文字列（UTF-8）の MD5 を小文字 32 桁 hex で返す */
export function md5Hex(text: string): string {
  const bytes = utf8Bytes(typeof text === "string" ? text : String(text ?? ""));
  const byteLength = bytes.length;

  // パディング: 0x80 + 0x00... で (len + 9) が 64 の倍数になるまで埋め、末尾 8 バイトにビット長（LE）
  const paddedLength = Math.ceil((byteLength + 9) / 64) * 64;
  const data = new Uint8Array(paddedLength);
  data.set(bytes, 0);
  data[byteLength] = 0x80;

  const bitLength = byteLength * 8;
  const bitLengthLow = bitLength >>> 0;
  const bitLengthHigh = Math.floor(bitLength / 0x100000000) >>> 0;
  const lengthOffset = paddedLength - 8;
  data[lengthOffset] = bitLengthLow & 0xff;
  data[lengthOffset + 1] = (bitLengthLow >>> 8) & 0xff;
  data[lengthOffset + 2] = (bitLengthLow >>> 16) & 0xff;
  data[lengthOffset + 3] = (bitLengthLow >>> 24) & 0xff;
  data[lengthOffset + 4] = bitLengthHigh & 0xff;
  data[lengthOffset + 5] = (bitLengthHigh >>> 8) & 0xff;
  data[lengthOffset + 6] = (bitLengthHigh >>> 16) & 0xff;
  data[lengthOffset + 7] = (bitLengthHigh >>> 24) & 0xff;

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLength; offset += 64) {
    const words = new Uint32Array(16);
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      words[i] =
        (data[j] |
          (data[j + 1] << 8) |
          (data[j + 2] << 16) |
          (data[j + 3] << 24)) >>>
        0;
    }

    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let i = 0; i < 64; i += 1) {
      let f: number;
      let g: number;

      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }

      const sum = (a + f + MD5_K[i] + words[g]) >>> 0;
      const rotated = (b + leftRotate(sum, MD5_SHIFTS[i])) >>> 0;

      a = d;
      d = c;
      c = b;
      b = rotated;
    }

    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  return (
    wordToHexLE(a0) + wordToHexLE(b0) + wordToHexLE(c0) + wordToHexLE(d0)
  );
}
