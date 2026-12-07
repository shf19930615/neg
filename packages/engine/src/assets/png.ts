import { createPixels, type PixelBuffer } from './assets'

/**
 * PNG 编解码（L0 零依赖）：RGBA8、逐行自选滤波（0–4）、zlib 包装 + 定长哈夫曼 LZ77 deflate；
 * 解码支持 stored / fixed / dynamic 三种块与全部五种行滤波 —— 既读自己写的，也读外部工具产的 PNG。
 * 为什么自己写：资产管线（neg assets gen / check）要无头跑，而 L0 不能依赖 node:zlib；
 * stored 块不压缩会让 256×256 的图就有 256 KB，所以实现了哈希链匹配 + 定长哈夫曼。
 */

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

let CRC_TABLE: Uint32Array | undefined

function crcTable(): Uint32Array {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      CRC_TABLE[n] = c >>> 0
    }
  }
  return CRC_TABLE
}

/** CRC-32（PNG 块校验用；多项式 0xedb88320） */
export function crc32(bytes: Uint8Array): number {
  const t = crcTable()
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]!) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function concat(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  let n = 0
  for (const p of parts) n += p.length
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

const rd32 = (b: Uint8Array, o: number): number => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

// ---------- deflate（定长哈夫曼 + 哈希链 LZ77） ----------

const WINDOW = 32768
const MIN_MATCH = 3
const MAX_MATCH = 258
const HASH_BITS = 15
const HASH_SIZE = 1 << HASH_BITS
const MAX_CHAIN = 64
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]

/** 码字按 MSB-first 写入（哈夫曼码的约定），而 deflate 的位流是 LSB-first 打包 → 反转后写 */
function rev(code: number, n: number): number {
  let r = 0
  for (let i = 0; i < n; i++) r = (r << 1) | ((code >>> i) & 1)
  return r
}

class BitWriter {
  private buf = new Uint8Array(1 << 16)
  private len = 0
  private bits = 0
  private count = 0

  write(value: number, n: number): void {
    this.bits |= (value & ((1 << n) - 1)) << this.count
    this.count += n
    while (this.count >= 8) {
      this.push(this.bits & 0xff)
      this.bits >>>= 8
      this.count -= 8
    }
  }

  private push(b: number): void {
    if (this.len === this.buf.length) {
      const nb = new Uint8Array(this.buf.length * 2)
      nb.set(this.buf)
      this.buf = nb
    }
    this.buf[this.len++] = b
  }

  finish(): Uint8Array {
    if (this.count > 0) this.push(this.bits & 0xff)
    return this.buf.subarray(0, this.len)
  }
}

function litCode(sym: number): [number, number] {
  if (sym < 144) return [0x30 + sym, 8]
  if (sym < 256) return [0x190 + sym - 144, 9]
  if (sym < 280) return [sym - 256, 7]
  return [0xc0 + sym - 280, 8]
}

function lenCode(len: number): [number, number, number] {
  let i = LEN_BASE.length - 1
  while (i > 0 && LEN_BASE[i]! > len) i--
  return [257 + i, len - LEN_BASE[i]!, LEN_EXTRA[i]!]
}

function distCode(d: number): [number, number, number] {
  let i = DIST_BASE.length - 1
  while (i > 0 && DIST_BASE[i]! > d) i--
  return [i, d - DIST_BASE[i]!, DIST_EXTRA[i]!]
}

function deflateRaw(raw: Uint8Array): Uint8Array {
  const w = new BitWriter()
  w.write(1, 1) // BFINAL
  w.write(1, 2) // BTYPE = 01 定长哈夫曼
  const n = raw.length
  const head = new Int32Array(HASH_SIZE).fill(-1)
  const prev = new Int32Array(n)
  const hash = (i: number): number => ((raw[i]! << 10) ^ (raw[i + 1]! << 5) ^ raw[i + 2]!) & (HASH_SIZE - 1)
  const put = (sym: number): void => {
    const [c, b] = litCode(sym)
    w.write(rev(c, b), b)
  }
  let i = 0
  while (i < n) {
    let bestLen = 0
    let bestDist = 0
    if (i + MIN_MATCH <= n) {
      const h = hash(i)
      let j = head[h]!
      let chain = MAX_CHAIN
      const limit = i - WINDOW
      const maxLen = Math.min(MAX_MATCH, n - i)
      while (j >= 0 && j >= limit && chain-- > 0) {
        if (maxLen > bestLen && raw[j + bestLen] === raw[i + bestLen]) {
          let l = 0
          while (l < maxLen && raw[j + l] === raw[i + l]) l++
          if (l > bestLen) {
            bestLen = l
            bestDist = i - j
            if (l >= maxLen) break
          }
        }
        j = prev[j]!
      }
      if (bestLen >= MIN_MATCH) {
        const end = Math.min(i + bestLen, n - 2)
        for (let k = i; k < end; k++) {
          const kh = hash(k)
          prev[k] = head[kh]!
          head[kh] = k
        }
      } else {
        prev[i] = head[h]!
        head[h] = i
      }
    }
    if (bestLen >= MIN_MATCH) {
      const [lc, ex, eb] = lenCode(bestLen)
      put(lc)
      if (eb) w.write(ex, eb)
      const [dc, dex, deb] = distCode(bestDist)
      w.write(rev(dc, 5), 5)
      if (deb) w.write(dex, deb)
      i += bestLen
    } else {
      put(raw[i]!)
      i++
    }
  }
  put(256)
  return w.finish()
}

function zlibWrap(data: Uint8Array): Uint8Array {
  const head = new Uint8Array([0x78, 0x01]) // CM=8 CINFO=7，FLEVEL=0，FCHECK 使 (0x78<<8|FLG) % 31 === 0
  const tail = new Uint8Array(4)
  new DataView(tail.buffer).setUint32(0, adler32(data))
  return concat([head, data, tail])
}

/** zlib 包装的 deflate（定长哈夫曼 + LZ77）：PNG IDAT 与通用字节压缩共用 */
export function deflateZlib(data: Uint8Array): Uint8Array {
  return zlibWrap(deflateRaw(data))
}

/** zlib 解压（stored / fixed / dynamic 块都支持） */
export function inflateZlib(data: Uint8Array, maxOut: number = INFLATE_MAX_OUTPUT): Uint8Array {
  if (data.length < 2 || ((data[0]! << 8) | data[1]!) % 31 !== 0) throw new Error('inflateZlib: bad zlib header')
  return inflate(data, 2, Math.max(256, data.length * 3), maxOut)
}

// ---------- 解码上限（外部交付的文件不可信：neg assets import 的源文件、页面里 fetch 的 assets/）----------
/** 单边最大像素 */
export const PNG_MAX_DIMENSION = 4096
/** 总像素上限（1677 万 ≈ 64 MB RGBA） */
export const PNG_MAX_PIXELS = 1 << 24
/** 通用 zlib 解压的输出上限 */
export const INFLATE_MAX_OUTPUT = 64 << 20

// ---------- inflate（puff 风格：stored / fixed / dynamic） ----------

class BitReader {
  private bits = 0
  private count = 0
  private pos: number

  constructor(
    private readonly data: Uint8Array,
    start: number,
  ) {
    this.pos = start
  }

  read(n: number): number {
    while (this.count < n) {
      if (this.pos >= this.data.length) throw new Error('inflate: unexpected end of data')
      this.bits |= this.data[this.pos++]! << this.count
      this.count += 8
    }
    const v = this.bits & ((1 << n) - 1)
    this.bits >>>= n
    this.count -= n
    return v
  }

  /** 丢弃当前字节里剩余的位（stored 块按字节对齐） */
  align(): void {
    this.bits = 0
    this.count = 0
  }

  byte(): number {
    if (this.pos >= this.data.length) throw new Error('inflate: unexpected end of data')
    return this.data[this.pos++]!
  }
}

interface Huffman {
  count: Uint16Array
  symbol: Uint16Array
}

function buildHuffman(lengths: ArrayLike<number>, n: number): Huffman {
  const count = new Uint16Array(16)
  for (let i = 0; i < n; i++) count[lengths[i]!]!++
  count[0] = 0
  const offs = new Uint16Array(16)
  for (let l = 1; l < 16; l++) offs[l] = offs[l - 1]! + count[l - 1]!
  const symbol = new Uint16Array(n)
  for (let i = 0; i < n; i++) {
    if (lengths[i] === 0) continue
    const o = offs[lengths[i]!]!
    symbol[o] = i
    offs[lengths[i]!] = o + 1
  }
  return { count, symbol }
}

function decodeSym(r: BitReader, h: Huffman): number {
  let code = 0
  let first = 0
  let index = 0
  for (let len = 1; len < 16; len++) {
    code |= r.read(1)
    const c = h.count[len]!
    if (code - first < c) return h.symbol[index + (code - first)]!
    index += c
    first = (first + c) << 1
    code <<= 1
  }
  throw new Error('inflate: invalid Huffman code')
}

const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]
let FIXED_LIT: Huffman | undefined
let FIXED_DIST: Huffman | undefined

function fixedTables(): [Huffman, Huffman] {
  if (!FIXED_LIT || !FIXED_DIST) {
    const lit = new Uint8Array(288)
    for (let i = 0; i < 144; i++) lit[i] = 8
    for (let i = 144; i < 256; i++) lit[i] = 9
    for (let i = 256; i < 280; i++) lit[i] = 7
    for (let i = 280; i < 288; i++) lit[i] = 8
    FIXED_LIT = buildHuffman(lit, 288)
    FIXED_DIST = buildHuffman(new Uint8Array(30).fill(5), 30)
  }
  return [FIXED_LIT, FIXED_DIST]
}

/**
 * inflate：expected = 按格式算出的期望输出（预分配），maxOut = 输出上限（默认 64 MiB）。
 * 上限必须有：一个几百字节的 zlib 流可以解出任意多的字节（解压炸弹），曾经的 ensure 会无限翻倍直到进程被内存打死
 */
function inflate(data: Uint8Array, start: number, expected: number, maxOut: number = INFLATE_MAX_OUTPUT): Uint8Array {
  if (!(expected >= 0) || expected > maxOut) throw new Error(`inflate: expected output ${expected} bytes > limit ${maxOut}`)
  const r = new BitReader(data, start)
  let out = new Uint8Array(Math.max(expected, 256))
  let n = 0
  const ensure = (extra: number): void => {
    if (n + extra > maxOut) throw new Error(`inflate: output larger than ${maxOut} bytes（坏文件 / 解压炸弹）`)
    if (n + extra > out.length) {
      const nb = new Uint8Array(Math.min(Math.max(out.length * 2, n + extra), maxOut))
      nb.set(out.subarray(0, n))
      out = nb
    }
  }
  for (;;) {
    const last = r.read(1)
    const type = r.read(2)
    if (type === 3) throw new Error('inflate: invalid block type 3')
    if (type === 0) {
      r.align()
      const len = r.byte() | (r.byte() << 8)
      const nlen = r.byte() | (r.byte() << 8)
      if ((len ^ 0xffff) !== nlen) throw new Error('inflate: stored block length check failed')
      ensure(len)
      for (let k = 0; k < len; k++) out[n++] = r.byte()
    } else {
      let lit: Huffman
      let dist: Huffman
      if (type === 1) {
        ;[lit, dist] = fixedTables()
      } else {
        const hlit = r.read(5) + 257
        const hdist = r.read(5) + 1
        const hclen = r.read(4) + 4
        const clen = new Uint8Array(19)
        for (let i = 0; i < hclen; i++) clen[CODE_ORDER[i]!] = r.read(3)
        const clh = buildHuffman(clen, 19)
        const lengths = new Uint8Array(hlit + hdist)
        let i = 0
        while (i < hlit + hdist) {
          const s = decodeSym(r, clh)
          if (s < 16) lengths[i++] = s
          else if (s === 16) {
            if (i === 0) throw new Error('inflate: repeat with no previous length')
            const prevLen = lengths[i - 1]!
            const rep = 3 + r.read(2)
            for (let k = 0; k < rep && i < lengths.length; k++) lengths[i++] = prevLen
          } else if (s === 17) i += 3 + r.read(3)
          else i += 11 + r.read(7)
        }
        if (i !== hlit + hdist) throw new Error('inflate: code length repeat overflow')
        lit = buildHuffman(lengths.subarray(0, hlit), hlit)
        dist = buildHuffman(lengths.subarray(hlit), hdist)
      }
      for (;;) {
        const sym = decodeSym(r, lit)
        if (sym < 256) {
          ensure(1)
          out[n++] = sym
        } else if (sym === 256) break
        else {
          if (sym > 285) throw new Error('inflate: invalid length symbol')
          const li = sym - 257
          const len = LEN_BASE[li]! + (LEN_EXTRA[li] ? r.read(LEN_EXTRA[li]!) : 0)
          const ds = decodeSym(r, dist)
          if (ds > 29) throw new Error('inflate: invalid distance symbol')
          const d = DIST_BASE[ds]! + (DIST_EXTRA[ds] ? r.read(DIST_EXTRA[ds]!) : 0)
          if (d > n) throw new Error('inflate: distance too far back')
          ensure(len)
          for (let k = 0; k < len; k++, n++) out[n] = out[n - d]!
        }
      }
    }
    if (last) break
  }
  return out.subarray(0, n)
}

// ---------- PNG ----------

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** RGBA8 PNG 编码：每行在滤波 0–4 里选"滤波后字节绝对值之和"最小的一个（zlib 的启发式） */
export function encodePng(buf: PixelBuffer): Uint8Array {
  const { w, h } = buf
  const stride = w * 4
  const raw = new Uint8Array((stride + 1) * h)
  let cand = new Uint8Array(stride)
  let best = new Uint8Array(stride)
  for (let y = 0; y < h; y++) {
    const row = buf.data.subarray(y * stride, (y + 1) * stride)
    const up = y > 0 ? buf.data.subarray((y - 1) * stride, y * stride) : null
    let bestScore = Infinity
    let bestType = 0
    for (let f = 0; f < 5; f++) {
      let score = 0
      for (let x = 0; x < stride; x++) {
        const a = x >= 4 ? row[x - 4]! : 0
        const b = up ? up[x]! : 0
        const c = up && x >= 4 ? up[x - 4]! : 0
        const v = row[x]!
        let o: number
        if (f === 0) o = v
        else if (f === 1) o = v - a
        else if (f === 2) o = v - b
        else if (f === 3) o = v - ((a + b) >> 1)
        else o = v - paeth(a, b, c)
        const u = o & 0xff
        cand[x] = u
        score += u < 128 ? u : 256 - u
      }
      if (score < bestScore) {
        bestScore = score
        bestType = f
        const t = best
        best = cand
        cand = t
      }
    }
    raw[y * (stride + 1)] = bestType
    raw.set(best, y * (stride + 1) + 1)
  }
  const ihdr = new Uint8Array(13)
  const dv = new DataView(ihdr.buffer)
  dv.setUint32(0, w)
  dv.setUint32(4, h)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const sig = new Uint8Array(SIG)
  return concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlibWrap(deflateRaw(raw))), chunk('IEND', new Uint8Array(0))])
}

/** PNG 解码 → PixelBuffer（校验签名与每块 CRC；支持 RGBA8 / RGB8、非隔行；其余抛错） */
export function decodePng(bytes: Uint8Array): PixelBuffer {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIG[i]) throw new Error('decodePng: not a PNG signature')
  let off = 8
  let w = 0
  let h = 0
  let colorType = 0
  let bitDepth = 0
  let interlace = 0
  let ihdrSeen = false
  const idat: Uint8Array[] = []
  while (off + 12 <= bytes.length) {
    const len = rd32(bytes, off)
    const type = String.fromCharCode(bytes[off + 4]!, bytes[off + 5]!, bytes[off + 6]!, bytes[off + 7]!)
    if (off + 12 + len > bytes.length) throw new Error(`decodePng: truncated ${type} chunk`)
    if (crc32(bytes.subarray(off + 4, off + 8 + len)) !== rd32(bytes, off + 8 + len)) throw new Error(`decodePng: bad CRC in ${type}`)
    if (!ihdrSeen) {
      if (type !== 'IHDR') throw new Error('decodePng: IHDR must be the first chunk')
      ihdrSeen = true
      w = rd32(bytes, off + 8)
      h = rd32(bytes, off + 12)
      bitDepth = bytes[off + 16]!
      colorType = bytes[off + 17]!
      interlace = bytes[off + 20]!
    } else if (type === 'IDAT') idat.push(bytes.subarray(off + 8, off + 8 + len))
    else if (type === 'IEND') break
    off += 12 + len
  }
  if (!ihdrSeen || idat.length === 0) throw new Error('decodePng: missing IHDR / IDAT')
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || interlace !== 0) throw new Error(`decodePng: unsupported PNG (bitDepth ${bitDepth}, colorType ${colorType}, interlace ${interlace})`)
  // 尺寸上限：IHDR 的 w / h 是任意的 32 位数，一个 65535×65535 的头就能让 createPixels 申请 17 GB。文件来自外部交付
  // （neg assets import），页面里也解码 —— 头部一读完就判，不等到分配（外部评审抓到）
  if (!(w > 0 && h > 0)) throw new Error(`decodePng: bad size ${w}×${h}`)
  if (w > PNG_MAX_DIMENSION || h > PNG_MAX_DIMENSION || w * h > PNG_MAX_PIXELS) throw new Error(`decodePng: image too large ${w}×${h}（上限 每边 ${PNG_MAX_DIMENSION}、共 ${PNG_MAX_PIXELS} 像素）`)
  const z = idat.length === 1 ? idat[0]! : concat(idat)
  if (z.length < 2 || ((z[0]! << 8) | z[1]!) % 31 !== 0) throw new Error('decodePng: bad zlib header')
  const bpp = colorType === 6 ? 4 : 3
  const stride = w * bpp
  // 像素数据的长度由 IHDR 唯一确定：解出来比它多就是坏文件 / 解压炸弹 —— 输出上限就是期望值本身
  const raw = inflate(z, 2, (stride + 1) * h, (stride + 1) * h)
  if (raw.length < (stride + 1) * h) throw new Error('decodePng: truncated pixel data')
  const buf = createPixels(w, h)
  const line = new Uint8Array(stride)
  const prev = new Uint8Array(stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp]! : 0
      const b = prev[x]!
      const c = x >= bpp ? prev[x - bpp]! : 0
      let v = src[x]!
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) v += paeth(a, b, c)
      else if (f !== 0) throw new Error(`decodePng: bad row filter ${f}`)
      line[x] = v & 0xff
    }
    if (bpp === 4) buf.data.set(line, y * stride)
    else {
      for (let i = 0; i < w; i++) {
        const o = (y * w + i) * 4
        buf.data[o] = line[i * 3]!
        buf.data[o + 1] = line[i * 3 + 1]!
        buf.data[o + 2] = line[i * 3 + 2]!
        buf.data[o + 3] = 255
      }
    }
    prev.set(line)
  }
  return buf
}
