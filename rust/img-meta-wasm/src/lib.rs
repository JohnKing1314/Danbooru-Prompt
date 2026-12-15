#![deny(unsafe_code)]

use std::cell::RefCell;

const MAX_INPUT_BYTES: usize = 256 * 1024 * 1024; // 256 MiB safety ceiling
const MAX_INFLATE_BYTES: usize = 32 * 1024 * 1024; // 32 MiB zip-bomb protection per chunk

struct Scratch {
    in_buf: Vec<u8>,
    out_buf: Vec<u8>,
    last_seg_off: u32,
    last_seg_len: u32,
}

impl Scratch {
    const fn new() -> Self {
        Self {
            in_buf: Vec::new(),
            out_buf: Vec::new(),
            last_seg_off: 0,
            last_seg_len: 0,
        }
    }
}

thread_local! {
    static STATE: RefCell<Scratch> = const { RefCell::new(Scratch::new()) };
}

fn try_resize_zero(vec: &mut Vec<u8>, target: usize) -> bool {
    if target > vec.capacity() {
        let add = target.saturating_sub(vec.len());
        if vec.try_reserve_exact(add).is_err() {
            return false;
        }
    }
    vec.resize(target, 0);
    true
}

// =========================================================================
// Pure-Rust RFC 1950 (zlib + Adler-32) & RFC 1951 (raw deflate) decompressor
// =========================================================================

struct BitReader<'a> {
    data: &'a [u8],
    pos: usize,
    bit_buf: u64,
    bit_cnt: u32,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            pos: 0,
            bit_buf: 0,
            bit_cnt: 0,
        }
    }

    #[inline]
    fn ensure_bits(&mut self, n: u32) -> bool {
        while self.bit_cnt < n {
            if self.pos >= self.data.len() {
                return false;
            }
            self.bit_buf |= (self.data[self.pos] as u64) << self.bit_cnt;
            self.pos += 1;
            self.bit_cnt += 8;
        }
        true
    }

    #[inline]
    fn read_bits(&mut self, n: u32) -> Option<u32> {
        if n == 0 {
            return Some(0);
        }
        if !self.ensure_bits(n) {
            return None;
        }
        let val = (self.bit_buf & ((1u64 << n) - 1)) as u32;
        self.bit_buf >>= n;
        self.bit_cnt -= n;
        Some(val)
    }

    fn align_byte(&mut self) {
        let drop_bits = self.bit_cnt & 7;
        self.bit_buf >>= drop_bits;
        self.bit_cnt -= drop_bits;
    }

    fn bytes_consumed_aligned(&mut self) -> usize {
        self.align_byte();
        self.pos.saturating_sub((self.bit_cnt / 8) as usize)
    }

    fn read_aligned_u16(&mut self) -> Option<u16> {
        self.align_byte();
        let lo = self.read_bits(8)? as u16;
        let hi = self.read_bits(8)? as u16;
        Some(lo | (hi << 8))
    }

    fn read_aligned_bytes(&mut self, len: usize, out: &mut Vec<u8>) -> bool {
        self.align_byte();
        if out.try_reserve(len).is_err() {
            return false;
        }
        let mut remaining = len;
        while remaining > 0 && self.bit_cnt >= 8 {
            out.push((self.bit_buf & 0xFF) as u8);
            self.bit_buf >>= 8;
            self.bit_cnt -= 8;
            remaining -= 1;
        }
        if remaining == 0 {
            return true;
        }
        if self.pos + remaining > self.data.len() {
            return false;
        }
        out.extend_from_slice(&self.data[self.pos..self.pos + remaining]);
        self.pos += remaining;
        true
    }
}

struct HuffmanTree {
    counts: [u16; 16],
    symbols: Vec<u16>,
    max_bits: u32,
}

impl HuffmanTree {
    fn from_lengths(lengths: &[u8]) -> Option<Self> {
        let mut counts = [0u16; 16];
        let mut max_bits = 0u32;
        for &len in lengths {
            if len > 15 {
                return None;
            }
            if len > 0 {
                counts[len as usize] = counts[len as usize].checked_add(1)?;
                if (len as u32) > max_bits {
                    max_bits = len as u32;
                }
            }
        }
        if max_bits == 0 {
            return Some(Self {
                counts,
                symbols: Vec::new(),
                max_bits: 0,
            });
        }

        // Validate code space is not oversubscribed
        let mut left: i32 = 1;
        for &count in &counts[1..=15] {
            left = (left << 1) - (count as i32);
            if left < 0 {
                return None;
            }
        }

        let mut offsets = [0u16; 16];
        let mut total: u16 = 0;
        for (slot, &count) in offsets[1..=15].iter_mut().zip(&counts[1..=15]) {
            *slot = total;
            total = total.checked_add(count)?;
        }

        let mut symbols = Vec::new();
        symbols.try_reserve_exact(total as usize).ok()?;
        symbols.resize(total as usize, 0u16);
        for (sym, &len) in lengths.iter().enumerate() {
            if len > 0 {
                let idx = offsets[len as usize] as usize;
                symbols[idx] = sym as u16;
                offsets[len as usize] += 1;
            }
        }

        Some(Self {
            counts,
            symbols,
            max_bits,
        })
    }

    #[inline]
    fn decode(&self, reader: &mut BitReader<'_>) -> Option<u16> {
        if self.max_bits == 0 {
            return None;
        }
        let mut code: i32 = 0;
        let mut first: i32 = 0;
        let mut index: i32 = 0;
        for &cnt in &self.counts[1..=(self.max_bits as usize)] {
            let bit = reader.read_bits(1)? as i32;
            code |= bit;
            let count = cnt as i32;
            if code - count < first {
                let pos = (index + (code - first)) as usize;
                return self.symbols.get(pos).copied();
            }
            index += count;
            first = (first + count) << 1;
            code <<= 1;
        }
        None
    }
}

const LEN_BASE: [u16; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LEN_EXTRA: [u8; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE: [u16; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA: [u8; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];
const CL_ORDER: [usize; 19] = [
    16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

fn fixed_trees() -> Option<(HuffmanTree, HuffmanTree)> {
    let mut lit_lens = [0u8; 288];
    lit_lens[0..=143].fill(8);
    lit_lens[144..=255].fill(9);
    lit_lens[256..=279].fill(7);
    lit_lens[280..=287].fill(8);
    let dist_lens = [5u8; 32];
    Some((
        HuffmanTree::from_lengths(&lit_lens)?,
        HuffmanTree::from_lengths(&dist_lens)?,
    ))
}

fn adler32(bytes: &[u8]) -> u32 {
    const MOD_ADLER: u32 = 65521;
    let mut s1: u32 = 1;
    let mut s2: u32 = 0;
    for chunk in bytes.chunks(5552) {
        for &b in chunk {
            s1 += b as u32;
            s2 += s1;
        }
        s1 %= MOD_ADLER;
        s2 %= MOD_ADLER;
    }
    (s2 << 16) | s1
}

fn inflate_raw_with_end(data: &[u8]) -> Option<(Vec<u8>, usize)> {
    let mut reader = BitReader::new(data);
    let mut out = Vec::new();
    let init_cap = data.len().saturating_mul(2).min(65536);
    out.try_reserve(init_cap).ok()?;

    loop {
        let bfinal = reader.read_bits(1)?;
        let btype = reader.read_bits(2)?;
        match btype {
            0 => {
                let len = reader.read_aligned_u16()?;
                let nlen = reader.read_aligned_u16()?;
                if len != !nlen {
                    return None;
                }
                let len_usize = len as usize;
                if out.len().checked_add(len_usize)? > MAX_INFLATE_BYTES {
                    return None;
                }
                if !reader.read_aligned_bytes(len_usize, &mut out) {
                    return None;
                }
            }
            1 | 2 => {
                let (lit_tree, dist_tree) = if btype == 1 {
                    fixed_trees()?
                } else {
                    let hlit = (reader.read_bits(5)? as usize) + 257;
                    let hdist = (reader.read_bits(5)? as usize) + 1;
                    let hclen = (reader.read_bits(4)? as usize) + 4;
                    if hlit > 286 || hdist > 30 {
                        return None;
                    }
                    let mut cl_lens = [0u8; 19];
                    for &slot in &CL_ORDER[..hclen] {
                        cl_lens[slot] = reader.read_bits(3)? as u8;
                    }
                    let cl_tree = HuffmanTree::from_lengths(&cl_lens)?;
                    let total_codes = hlit + hdist;
                    let mut all_lens = Vec::new();
                    all_lens.try_reserve_exact(total_codes).ok()?;
                    while all_lens.len() < total_codes {
                        let sym = cl_tree.decode(&mut reader)?;
                        match sym {
                            0..=15 => all_lens.push(sym as u8),
                            16 => {
                                let prev = *all_lens.last()?;
                                let rep = (reader.read_bits(2)? as usize) + 3;
                                if all_lens.len() + rep > total_codes {
                                    return None;
                                }
                                all_lens.resize(all_lens.len() + rep, prev);
                            }
                            17 => {
                                let rep = (reader.read_bits(3)? as usize) + 3;
                                if all_lens.len() + rep > total_codes {
                                    return None;
                                }
                                all_lens.resize(all_lens.len() + rep, 0);
                            }
                            18 => {
                                let rep = (reader.read_bits(7)? as usize) + 11;
                                if all_lens.len() + rep > total_codes {
                                    return None;
                                }
                                all_lens.resize(all_lens.len() + rep, 0);
                            }
                            _ => return None,
                        }
                    }
                    let lt = HuffmanTree::from_lengths(&all_lens[..hlit])?;
                    let dt = HuffmanTree::from_lengths(&all_lens[hlit..])?;
                    (lt, dt)
                };

                loop {
                    let sym = lit_tree.decode(&mut reader)?;
                    if sym < 256 {
                        if out.len() >= MAX_INFLATE_BYTES {
                            return None;
                        }
                        if out.len() == out.capacity() {
                            out.try_reserve(1).ok()?;
                        }
                        out.push(sym as u8);
                    } else if sym == 256 {
                        break;
                    } else {
                        let len_idx = (sym as usize).checked_sub(257)?;
                        if len_idx >= LEN_BASE.len() {
                            return None;
                        }
                        let extra_len = reader.read_bits(LEN_EXTRA[len_idx] as u32)? as usize;
                        let length = (LEN_BASE[len_idx] as usize) + extra_len;

                        let dist_sym = dist_tree.decode(&mut reader)? as usize;
                        if dist_sym >= DIST_BASE.len() {
                            return None;
                        }
                        let extra_dist = reader.read_bits(DIST_EXTRA[dist_sym] as u32)? as usize;
                        let distance = (DIST_BASE[dist_sym] as usize) + extra_dist;
                        if distance == 0 || distance > out.len() {
                            return None;
                        }
                        if out.len().checked_add(length)? > MAX_INFLATE_BYTES {
                            return None;
                        }
                        out.try_reserve(length).ok()?;
                        let start = out.len() - distance;
                        if distance >= length {
                            out.extend_from_within(start..start + length);
                        } else {
                            for i in 0..length {
                                let b = out[start + i];
                                out.push(b);
                            }
                        }
                    }
                }
            }
            _ => return None,
        }
        if bfinal != 0 {
            break;
        }
    }

    let consumed = reader.bytes_consumed_aligned();
    Some((out, consumed))
}

fn inflate_zlib_or_raw(data: &[u8]) -> Option<Vec<u8>> {
    // Check RFC 1950 zlib header first
    if data.len() >= 6 {
        let cmf = data[0];
        let flg = data[1];
        let cm = cmf & 0x0F;
        let cinfo = cmf >> 4;
        let header_word = ((cmf as u16) << 8) | (flg as u16);
        let header_ok = cm == 8 && cinfo <= 7 && header_word.is_multiple_of(31);
        if header_ok {
            let fdict = (flg & 0x20) != 0;
            if fdict {
                return None;
            }
            let (out, consumed) = inflate_raw_with_end(&data[2..])?;
            let trailer_off = 2usize.checked_add(consumed)?;
            if trailer_off.checked_add(4)? > data.len() {
                return None;
            }
            let expected = u32::from_be_bytes([
                data[trailer_off],
                data[trailer_off + 1],
                data[trailer_off + 2],
                data[trailer_off + 3],
            ]);
            return if adler32(&out) == expected {
                Some(out)
            } else {
                None
            };
        }
    }
    // Not a zlib header: parse as RFC 1951 raw deflate
    inflate_raw_with_end(data).map(|(out, _)| out)
}

// =========================================================================
// Text decoding helpers (matching browser UTF-8 / Latin-1 / UTF-16BE rules)
// =========================================================================

fn decode_text_bytes(bytes: &[u8], smart_latin1: bool) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    if smart_latin1 {
        match core::str::from_utf8(bytes) {
            Ok(s) => s.to_owned(),
            Err(_) => {
                let mut s = String::with_capacity(bytes.len());
                for &b in bytes {
                    s.push(char::from(b));
                }
                s
            }
        }
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}

fn decode_utf16be(bytes: &[u8]) -> String {
    let (pairs, rem) = bytes.as_chunks::<2>();
    let mut units = Vec::with_capacity(pairs.len());
    for &pair in pairs {
        units.push(u16::from_be_bytes(pair));
    }
    let mut out = String::with_capacity(pairs.len());
    for ch in char::decode_utf16(units) {
        match ch {
            Ok(c) => out.push(c),
            Err(_) => out.push('\u{FFFD}'),
        }
    }
    if !rem.is_empty() {
        out.push('\u{FFFD}');
    }
    out
}

fn tidy_text(s: &str) -> String {
    s.trim_end_matches('\0').trim().to_owned()
}

// =========================================================================
// PNG tEXt / iTXt / zTXt parser
// =========================================================================

fn parse_png_chunks_into(data: &[u8], smart_latin1: bool, out: &mut Vec<u8>) -> usize {
    out.clear();
    if data.len() < 8 || &data[0..4] != b"\x89PNG" {
        return 0;
    }

    let mut pairs: Vec<(String, String)> = Vec::new();
    let mut off: usize = 8;

    while off + 8 <= data.len() {
        let len = u32::from_be_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]])
            as usize;
        let ctype = &data[off + 4..off + 8];
        let start = off + 8;
        let end = match start.checked_add(len) {
            Some(e) if e <= data.len() => e,
            _ => break,
        };

        if ctype == b"tEXt" || ctype == b"iTXt" || ctype == b"zTXt" {
            let chunk = &data[start..end];
            if let Some(nul_pos) = chunk.iter().position(|&b| b == 0)
                && nul_pos > 0
            {
                let key = decode_text_bytes(&chunk[..nul_pos], smart_latin1);
                if ctype == b"tEXt" {
                    let val = decode_text_bytes(&chunk[nul_pos + 1..], smart_latin1);
                    pairs.push((key, val));
                } else if ctype == b"zTXt" {
                    if nul_pos + 2 < chunk.len()
                        && let Some(raw) = inflate_zlib_or_raw(&chunk[nul_pos + 2..])
                    {
                        let val = decode_text_bytes(&raw, smart_latin1);
                        pairs.push((key, val));
                    }
                } else {
                    let mut p = nul_pos + 1;
                    if p + 2 <= chunk.len() {
                        let comp_flag = chunk[p];
                        p += 2;
                        if let Some(n1) = chunk[p..].iter().position(|&b| b == 0) {
                            p += n1 + 1;
                            if let Some(n2) = chunk[p..].iter().position(|&b| b == 0) {
                                p += n2 + 1;
                                if comp_flag == 1 {
                                    if let Some(raw) = inflate_zlib_or_raw(&chunk[p..]) {
                                        let val = decode_text_bytes(&raw, smart_latin1);
                                        pairs.push((key, val));
                                    }
                                } else {
                                    let val = decode_text_bytes(&chunk[p..], smart_latin1);
                                    pairs.push((key, val));
                                }
                            }
                        }
                    }
                }
            }
        }

        if ctype == b"IEND" {
            break;
        }
        off = match end.checked_add(4) {
            Some(next) => next,
            None => break,
        };
    }

    if pairs.is_empty() {
        return 0;
    }

    let mut total_bytes: usize = 4;
    for (k, v) in &pairs {
        total_bytes = match total_bytes
            .checked_add(8)
            .and_then(|n| n.checked_add(k.len()))
            .and_then(|n| n.checked_add(v.len()))
        {
            Some(n) => n,
            None => return 0,
        };
    }
    if out.try_reserve_exact(total_bytes).is_err() {
        return 0;
    }

    let count = pairs.len() as u32;
    out.extend_from_slice(&count.to_le_bytes());
    for (k, v) in pairs {
        let kb = k.as_bytes();
        let vb = v.as_bytes();
        out.extend_from_slice(&(kb.len() as u32).to_le_bytes());
        out.extend_from_slice(kb);
        out.extend_from_slice(&(vb.len() as u32).to_le_bytes());
        out.extend_from_slice(vb);
    }
    out.len()
}

// =========================================================================
// JPEG / WebP EXIF & TIFF IFD parser
// =========================================================================

fn decode_exif_text(bytes: &[u8]) -> String {
    if bytes.len() > 8 {
        let head = &bytes[..8];
        if head.starts_with(b"UNICODE") {
            return tidy_text(&decode_utf16be(&bytes[8..]));
        }
        if head.starts_with(b"ASCII") || head.starts_with(b"JIS") {
            return tidy_text(&String::from_utf8_lossy(&bytes[8..]));
        }
    }
    tidy_text(&String::from_utf8_lossy(bytes))
}

#[inline]
fn read_u16_end(data: &[u8], off: usize, le: bool) -> Option<u16> {
    if off.checked_add(2)? > data.len() {
        return None;
    }
    let arr = [data[off], data[off + 1]];
    Some(if le {
        u16::from_le_bytes(arr)
    } else {
        u16::from_be_bytes(arr)
    })
}

#[inline]
fn read_u32_end(data: &[u8], off: usize, le: bool) -> Option<u32> {
    if off.checked_add(4)? > data.len() {
        return None;
    }
    let arr = [data[off], data[off + 1], data[off + 2], data[off + 3]];
    Some(if le {
        u32::from_le_bytes(arr)
    } else {
        u32::from_be_bytes(arr)
    })
}

fn read_tiff_exif(data: &[u8], base: usize) -> Option<String> {
    if base.checked_add(8)? > data.len() {
        return None;
    }
    let bo = &data[base..base + 2];
    let le = if bo == b"II" {
        true
    } else if bo == b"MM" {
        false
    } else {
        return None;
    };
    if read_u16_end(data, base + 2, le)? != 0x002A {
        return None;
    }
    let first_ifd_rel = read_u32_end(data, base + 4, le)? as usize;
    let first_ifd = base.checked_add(first_ifd_rel)?;

    let mut user_comment: Option<String> = None;
    let mut image_desc: Option<String> = None;
    let mut visited: Vec<usize> = Vec::with_capacity(8);
    let mut stack: Vec<usize> = Vec::with_capacity(8);
    stack.push(first_ifd);

    while let Some(ifd_off) = stack.pop() {
        if ifd_off < base || ifd_off.checked_add(2).is_none_or(|e| e > data.len()) {
            continue;
        }
        if visited.contains(&ifd_off) || visited.len() >= 64 {
            continue;
        }
        visited.push(ifd_off);

        let count = match read_u16_end(data, ifd_off, le) {
            Some(n) => n as usize,
            None => continue,
        };
        for i in 0..count {
            let e = match ifd_off.checked_add(2).and_then(|v| v.checked_add(i * 12)) {
                Some(pos) if pos + 12 <= data.len() => pos,
                _ => break,
            };
            let tag = match read_u16_end(data, e, le) {
                Some(t) => t,
                None => break,
            };
            let typ = match read_u16_end(data, e + 2, le) {
                Some(t) => t,
                None => break,
            };
            let cnt = match read_u32_end(data, e + 4, le) {
                Some(c) => c as usize,
                None => break,
            };

            if tag == 0x8769 {
                if let Some(rel) = read_u32_end(data, e + 8, le)
                    && let Some(sub_off) = base.checked_add(rel as usize)
                {
                    stack.push(sub_off);
                }
                continue;
            }
            if tag != 0x9286 && tag != 0x010E {
                continue;
            }
            if typ != 1 && typ != 2 && typ != 7 {
                continue;
            }
            if cnt == 0 {
                continue;
            }
            let p = if cnt <= 4 {
                e + 8
            } else {
                match read_u32_end(data, e + 8, le).and_then(|rel| base.checked_add(rel as usize)) {
                    Some(pos) => pos,
                    None => continue,
                }
            };
            if p < base || p.checked_add(cnt).is_none_or(|end| end > data.len()) {
                continue;
            }
            let decoded = decode_exif_text(&data[p..p + cnt]);
            if tag == 0x9286 {
                user_comment = Some(decoded);
            } else {
                image_desc = Some(decoded);
            }
        }
    }

    if let Some(s) = user_comment
        && !s.is_empty()
    {
        return Some(s);
    }
    if let Some(s) = image_desc
        && !s.is_empty()
    {
        return Some(s);
    }
    None
}

fn parse_jpeg_exif(data: &[u8]) -> Option<String> {
    if data.len() < 4 || data[0] != 0xFF || data[1] != 0xD8 {
        return None;
    }
    let mut off = 2usize;
    while off + 2 <= data.len() {
        if data[off] != 0xFF {
            off += 1;
            continue;
        }
        // Skip consecutive 0xFF fill bytes permitted before a JPEG marker
        while off + 1 < data.len() && data[off + 1] == 0xFF {
            off += 1;
        }
        if off + 2 > data.len() {
            break;
        }
        let marker = data[off + 1];
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            off += 2;
            continue;
        }
        if marker == 0xDA || marker == 0xD9 || off + 4 > data.len() {
            break;
        }
        let len = u16::from_be_bytes([data[off + 2], data[off + 3]]) as usize;
        if len < 2 {
            break;
        }
        let seg_end = off.checked_add(2 + len).map_or(data.len(), |e| e.min(data.len()));
        if marker == 0xE1
            && off + 10 <= seg_end
            && &data[off + 4..off + 8] == b"Exif"
            && let Some(text) = read_tiff_exif(&data[..seg_end], off + 10)
        {
            return Some(text);
        }
        off = match off.checked_add(2 + len) {
            Some(next) => next,
            None => break,
        };
    }
    None
}

fn locate_jpeg_exif_segment(data: &[u8]) -> Option<(u32, u32)> {
    if data.len() < 4 || data[0] != 0xFF || data[1] != 0xD8 {
        return None;
    }
    let mut off = 2usize;
    while off + 2 <= data.len() {
        if data[off] != 0xFF {
            off += 1;
            continue;
        }
        while off + 1 < data.len() && data[off + 1] == 0xFF {
            off += 1;
        }
        if off + 2 > data.len() {
            break;
        }
        let marker = data[off + 1];
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            off += 2;
            continue;
        }
        if marker == 0xDA || marker == 0xD9 || off + 4 > data.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([data[off + 2], data[off + 3]]) as usize;
        if seg_len < 2 || off.checked_add(2 + seg_len).is_none_or(|end| end > data.len()) {
            break;
        }
        if marker == 0xE1 && seg_len >= 8 && &data[off + 4..off + 8] == b"Exif" {
            return Some((off as u32, (2 + seg_len) as u32));
        }
        off += 2 + seg_len;
    }
    None
}

fn parse_webp_exif(data: &[u8]) -> Option<String> {
    if data.len() < 12 || &data[0..4] != b"RIFF" {
        return None;
    }
    let mut off = 12usize;
    while off + 8 <= data.len() {
        let four = &data[off..off + 4];
        let size = u32::from_le_bytes([data[off + 4], data[off + 5], data[off + 6], data[off + 7]])
            as usize;
        if four == b"EXIF" {
            let mut p = off + 8;
            if p + 6 <= data.len() && &data[p..p + 4] == b"Exif" {
                p += 6;
            }
            return read_tiff_exif(data, p);
        }
        let pad = size & 1;
        off = match off
            .checked_add(8)
            .and_then(|v| v.checked_add(size))
            .and_then(|v| v.checked_add(pad))
        {
            Some(next) => next,
            None => break,
        };
    }
    None
}

// =========================================================================
// Safe internal entry points
// =========================================================================

fn alloc_in_inner(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_INPUT_BYTES {
        return core::ptr::null_mut();
    }
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        if !try_resize_zero(&mut st.in_buf, len) {
            return core::ptr::null_mut();
        }
        st.in_buf.as_mut_ptr()
    })
}

fn parse_png_text_chunks_inner(len: usize, smart_latin1: u32) -> usize {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        let n = len.min(st.in_buf.len());
        let Scratch { in_buf, out_buf, .. } = &mut *st;
        parse_png_chunks_into(&in_buf[..n], smart_latin1 != 0, out_buf)
    })
}

fn parse_exif_text_inner(len: usize) -> usize {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        let n = len.min(st.in_buf.len());
        st.out_buf.clear();
        let found = if n >= 4 && st.in_buf[0] == 0xFF && st.in_buf[1] == 0xD8 {
            parse_jpeg_exif(&st.in_buf[..n])
        } else if n >= 12 && &st.in_buf[0..4] == b"RIFF" {
            parse_webp_exif(&st.in_buf[..n])
        } else {
            None
        };
        match found {
            Some(text) if !text.is_empty() => {
                let bytes = text.as_bytes();
                if st.out_buf.try_reserve_exact(bytes.len()).is_err() {
                    return 0;
                }
                st.out_buf.extend_from_slice(bytes);
                st.out_buf.len()
            }
            _ => 0,
        }
    })
}

fn find_jpeg_exif_segment_inner(len: usize) -> u32 {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        let n = len.min(st.in_buf.len());
        match locate_jpeg_exif_segment(&st.in_buf[..n]) {
            Some((off, slen)) => {
                st.last_seg_off = off;
                st.last_seg_len = slen;
                1
            }
            None => {
                st.last_seg_off = 0;
                st.last_seg_len = 0;
                0
            }
        }
    })
}

fn inflate_bytes_inner(len: usize) -> usize {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        let n = len.min(st.in_buf.len());
        st.out_buf.clear();
        match inflate_zlib_or_raw(&st.in_buf[..n]) {
            Some(raw) => {
                st.out_buf = raw;
                st.out_buf.len()
            }
            None => 0,
        }
    })
}

fn release_cache_inner() {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.in_buf = Vec::new();
        st.out_buf = Vec::new();
        st.last_seg_off = 0;
        st.last_seg_len = 0;
    });
}

// =========================================================================
// WebAssembly C-ABI exports (thin boundary wrappers)
// =========================================================================

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn alloc_in(len: usize) -> *mut u8 {
    alloc_in_inner(len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_out_ptr() -> *const u8 {
    STATE.with(|cell| cell.borrow().out_buf.as_ptr())
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn parse_png_text_chunks(len: usize, smart_latin1: u32) -> usize {
    parse_png_text_chunks_inner(len, smart_latin1)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn parse_exif_text(len: usize) -> usize {
    parse_exif_text_inner(len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn find_jpeg_exif_segment(len: usize) -> u32 {
    find_jpeg_exif_segment_inner(len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_last_seg_off() -> u32 {
    STATE.with(|cell| cell.borrow().last_seg_off)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_last_seg_len() -> u32 {
    STATE.with(|cell| cell.borrow().last_seg_len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn inflate_bytes(len: usize) -> usize {
    inflate_bytes_inner(len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn release_cache() {
    release_cache_inner();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_png_chunk(ctype: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(12 + payload.len());
        out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
        out.extend_from_slice(ctype);
        out.extend_from_slice(payload);
        out.extend_from_slice(&[0u8; 4]); // CRC placeholder
        out
    }

    fn make_zlib_stored(raw: &[u8]) -> Vec<u8> {
        assert!(raw.len() <= u16::MAX as usize);
        let len = raw.len() as u16;
        let mut out = vec![0x78, 0x01, 0x01]; // zlib header + BFINAL=1, BTYPE=00 (stored)
        out.extend_from_slice(&len.to_le_bytes());
        out.extend_from_slice(&(!len).to_le_bytes());
        out.extend_from_slice(raw);
        out.extend_from_slice(&adler32(raw).to_be_bytes());
        out
    }

    #[test]
    fn adler32_known_vectors() {
        assert_eq!(adler32(b""), 1);
        assert_eq!(adler32(b"Wikipedia"), 0x11E6_0398);
    }

    #[test]
    fn zlib_inflate_and_corrupted_adler_rejection() {
        let payload = b"1girl, solo, long hair, blue eyes";
        let mut z = make_zlib_stored(payload);
        assert_eq!(inflate_zlib_or_raw(&z).as_deref(), Some(&payload[..]));

        // Corrupt last byte of Adler-32 trailer; must reject instead of falling back to raw deflate
        *z.last_mut().unwrap() ^= 0xFF;
        assert_eq!(inflate_zlib_or_raw(&z), None);
    }

    #[test]
    fn png_text_and_ztxt_chunks_parse_cleanly() {
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        png.extend_from_slice(&make_png_chunk(b"tEXt", b"parameters\0masterpiece, 1girl"));
        let mut zpayload = b"Comment\0\0".to_vec();
        zpayload.extend_from_slice(&make_zlib_stored(b"{\"prompt\":\"sky\"}"));
        png.extend_from_slice(&make_png_chunk(b"zTXt", &zpayload));
        png.extend_from_slice(&make_png_chunk(b"IEND", b""));

        let mut out = Vec::new();
        let out_len = parse_png_chunks_into(&png, false, &mut out);
        assert!(out_len > 4);
        let count = u32::from_le_bytes([out[0], out[1], out[2], out[3]]);
        assert_eq!(count, 2);
    }

    #[test]
    fn jpeg_exif_handles_ff_padding_rst_markers_and_self_loop_safety() {
        // Build minimal little-endian TIFF with ImageDescription = "prompt text"
        let text = b"prompt text\0";
        let mut tiff = Vec::new();
        tiff.extend_from_slice(b"II");
        tiff.extend_from_slice(&0x002Au16.to_le_bytes());
        tiff.extend_from_slice(&8u32.to_le_bytes()); // IFD0 at offset 8
        tiff.extend_from_slice(&1u16.to_le_bytes()); // 1 entry
        tiff.extend_from_slice(&0x010Eu16.to_le_bytes()); // ImageDescription
        tiff.extend_from_slice(&2u16.to_le_bytes()); // ASCII
        tiff.extend_from_slice(&(text.len() as u32).to_le_bytes());
        tiff.extend_from_slice(&26u32.to_le_bytes()); // value offset = 8 + 2 + 12 + 4 = 26
        tiff.extend_from_slice(&0u32.to_le_bytes()); // next IFD = 0
        tiff.extend_from_slice(text);

        let mut app1_body = b"Exif\0\0".to_vec();
        app1_body.extend_from_slice(&tiff);
        let seg_len = (app1_body.len() + 2) as u16;

        // Prepend SOI + standalone RST0 marker (FF D0) + consecutive 0xFF fill bytes before APP1
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xD0, 0xFF, 0xFF, 0xFF, 0xE1];
        jpeg.extend_from_slice(&seg_len.to_be_bytes());
        jpeg.extend_from_slice(&app1_body);
        jpeg.extend_from_slice(&[0xFF, 0xD9]);

        assert_eq!(parse_jpeg_exif(&jpeg).as_deref(), Some("prompt text"));
        let seg = locate_jpeg_exif_segment(&jpeg).expect("must locate APP1 segment");
        assert_eq!(seg.0, 6); // starts at final 0xFF before 0xE1
        assert_eq!(seg.1, (2 + seg_len) as u32);

        // Self-looping SubIFD must terminate safely without infinite loop
        let mut loop_tiff = Vec::new();
        loop_tiff.extend_from_slice(b"II");
        loop_tiff.extend_from_slice(&0x002Au16.to_le_bytes());
        loop_tiff.extend_from_slice(&8u32.to_le_bytes());
        loop_tiff.extend_from_slice(&1u16.to_le_bytes());
        loop_tiff.extend_from_slice(&0x8769u16.to_le_bytes()); // ExifIFD pointer
        loop_tiff.extend_from_slice(&4u16.to_le_bytes());
        loop_tiff.extend_from_slice(&1u32.to_le_bytes());
        loop_tiff.extend_from_slice(&8u32.to_le_bytes()); // points back to itself
        loop_tiff.extend_from_slice(&0u32.to_le_bytes());
        assert_eq!(read_tiff_exif(&loop_tiff, 0), None);
    }

    #[test]
    fn webp_exif_with_odd_padding_parses_cleanly() {
        let text = b"webp prompt\0";
        let mut tiff = Vec::new();
        tiff.extend_from_slice(b"MM");
        tiff.extend_from_slice(&0x002Au16.to_be_bytes());
        tiff.extend_from_slice(&8u32.to_be_bytes());
        tiff.extend_from_slice(&1u16.to_be_bytes());
        tiff.extend_from_slice(&0x010Eu16.to_be_bytes());
        tiff.extend_from_slice(&2u16.to_be_bytes());
        tiff.extend_from_slice(&(text.len() as u32).to_be_bytes());
        tiff.extend_from_slice(&26u32.to_be_bytes());
        tiff.extend_from_slice(&0u32.to_be_bytes());
        tiff.extend_from_slice(text);

        let mut webp = b"RIFF\0\0\0\0WEBP".to_vec();
        // Dummy VP8X chunk with odd length (3 bytes) + 1 pad byte
        webp.extend_from_slice(b"VP8X");
        webp.extend_from_slice(&3u32.to_le_bytes());
        webp.extend_from_slice(&[1, 2, 3, 0]);
        // EXIF chunk
        webp.extend_from_slice(b"EXIF");
        webp.extend_from_slice(&(tiff.len() as u32).to_le_bytes());
        webp.extend_from_slice(&tiff);
        assert_eq!(parse_webp_exif(&webp).as_deref(), Some("webp prompt"));
    }
}
