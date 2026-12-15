#![deny(unsafe_code)]

use std::cell::RefCell;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

const MAX_DICT_ENTRIES: usize = 1_000_000;
const MAX_BATCH_BYTES: usize = 8 * 1024 * 1024;
const MAX_QUERY_BYTES: usize = 4096;

struct DictIndex {
    count: usize,
    en_arena: Vec<u8>,
    zh_arena: Vec<u8>,
    kw_arena: Vec<u8>,
    en_offs: Vec<u32>,
    zh_offs: Vec<u32>,
    kw_offs: Vec<u32>,
    post_counts: Vec<u32>,
    batch_buf: Vec<u8>,
    query_buf: Vec<u8>,
    out_ids: Vec<u32>,
}

impl DictIndex {
    const fn new() -> Self {
        Self {
            count: 0,
            en_arena: Vec::new(),
            zh_arena: Vec::new(),
            kw_arena: Vec::new(),
            en_offs: Vec::new(),
            zh_offs: Vec::new(),
            kw_offs: Vec::new(),
            post_counts: Vec::new(),
            batch_buf: Vec::new(),
            query_buf: Vec::new(),
            out_ids: Vec::new(),
        }
    }

    fn reset_index(&mut self) {
        self.count = 0;
        self.en_arena.clear();
        self.zh_arena.clear();
        self.kw_arena.clear();
        self.en_offs.clear();
        self.zh_offs.clear();
        self.kw_offs.clear();
        self.post_counts.clear();
        self.out_ids.clear();
    }
}

thread_local! {
    static STATE: RefCell<DictIndex> = const { RefCell::new(DictIndex::new()) };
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

/// Lowercase UTF-8 text into `dst`.
/// Uses a zero-decode byte loop when input is pure ASCII + CJK Unified Ideographs (0xE4..=0xE9),
/// and falls back to full Unicode `char::to_lowercase()` when non-ASCII caseable letters
/// (e.g. accented Latin, Greek, Cyrillic, fullwidth letters, Roman numerals) may be present.
#[inline]
fn append_lower(dst: &mut Vec<u8>, src: &[u8]) -> bool {
    if dst.try_reserve(src.len()).is_err() {
        return false;
    }
    let mut needs_unicode = false;
    let mut i = 0usize;
    while i < src.len() {
        let b = src[i];
        if b < 0x80 {
            i += 1;
        } else if (0xE4..=0xE9).contains(&b) && i + 2 < src.len() {
            i += 3;
        } else {
            needs_unicode = true;
            break;
        }
    }
    if !needs_unicode {
        for &b in src {
            dst.push(b.to_ascii_lowercase());
        }
        return true;
    }
    if let Ok(s) = core::str::from_utf8(src) {
        let mut buf = [0u8; 4];
        for ch in s.chars() {
            if ch.is_ascii() {
                if dst.len() == dst.capacity() && dst.try_reserve(1).is_err() {
                    return false;
                }
                dst.push((ch as u8).to_ascii_lowercase());
            } else if ('\u{4E00}'..='\u{9FFF}').contains(&ch) {
                let enc = ch.encode_utf8(&mut buf).as_bytes();
                if dst.try_reserve(enc.len()).is_err() {
                    return false;
                }
                dst.extend_from_slice(enc);
            } else {
                for lc in ch.to_lowercase() {
                    let enc = lc.encode_utf8(&mut buf).as_bytes();
                    if dst.try_reserve(enc.len()).is_err() {
                        return false;
                    }
                    dst.extend_from_slice(enc);
                }
            }
        }
        return true;
    }
    for &b in src {
        if dst.len() == dst.capacity() && dst.try_reserve(1).is_err() {
            return false;
        }
        dst.push(b.to_ascii_lowercase());
    }
    true
}

/// Compute JS-compatible UTF-16 code unit length of a UTF-8 byte slice.
#[inline]
fn utf16_len(bytes: &[u8]) -> usize {
    if bytes.is_ascii() {
        return bytes.len();
    }
    match core::str::from_utf8(bytes) {
        Ok(s) => s.encode_utf16().count(),
        Err(_) => bytes.len(),
    }
}

#[inline]
fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    let nlen = needle.len();
    if nlen == 0 {
        return true;
    }
    let hlen = haystack.len();
    if hlen < nlen {
        return false;
    }
    let first = needle[0];
    let last = needle[nlen - 1];
    let last_start = hlen - nlen;
    let mut i = 0usize;
    while i <= last_start {
        if haystack[i] == first
            && haystack[i + nlen - 1] == last
            && (nlen <= 2 || haystack[i + 1..i + nlen - 1] == needle[1..nlen - 1])
        {
            return true;
        }
        i += 1;
    }
    false
}

#[inline]
fn starts_with_sep(haystack: &[u8], needle: &[u8], sep: u8) -> bool {
    let nlen = needle.len();
    haystack.len() > nlen && haystack[nlen] == sep && haystack.starts_with(needle)
}

#[inline]
fn ends_with_sep(haystack: &[u8], needle: &[u8], sep: u8) -> bool {
    let nlen = needle.len();
    haystack.len() > nlen
        && haystack[haystack.len() - nlen - 1] == sep
        && haystack.ends_with(needle)
}

#[inline]
fn is_word_sep(b: u8) -> bool {
    matches!(b, b' ' | b'_' | b'-' | b'(' | b')' | b'/')
}

/// Single-pass scan for `needle` in `haystack`.
/// Returns `2` if found as a whole word (bounded by start/end or word separators),
/// `1` if found only as a substring, or `0` if absent.
#[inline]
fn scan_contains_or_whole_word(haystack: &[u8], needle: &[u8]) -> u8 {
    let nlen = needle.len();
    if nlen == 0 || haystack.len() < nlen {
        return 0;
    }
    let first = needle[0];
    let last = needle[nlen - 1];
    let last_start = haystack.len() - nlen;
    let mut found_sub = false;
    let mut i = 0usize;
    while i <= last_start {
        if haystack[i] == first
            && haystack[i + nlen - 1] == last
            && (nlen <= 2 || haystack[i + 1..i + nlen - 1] == needle[1..nlen - 1])
        {
            let left_ok = i == 0 || is_word_sep(haystack[i - 1]);
            let right_ok = i + nlen == haystack.len() || is_word_sep(haystack[i + nlen]);
            if left_ok && right_ok {
                return 2;
            }
            found_sub = true;
        }
        i += 1;
    }
    if found_sub { 1 } else { 0 }
}

struct QuerySpec<'a> {
    space: &'a [u8],
    under: &'a [u8],
    low: &'a [u8],
    has_distinct_under: bool,
}

#[inline]
fn count_bonus(post_count: u32) -> f64 {
    let bonus = ((post_count as f64) + 1.0).log10() * 6.0;
    if bonus > 40.0 { 40.0 } else { bonus }
}

/// Exact port of JS `acScore` in `js/app.js`, using UTF-16 code unit lengths.
#[inline]
fn ac_score_entry(en: &[u8], zh: &[u8], q: &QuerySpec<'_>, post_count: u32) -> f64 {
    let cb = count_bonus(post_count);
    let en_len = utf16_len(en) as f64;
    if (!q.space.is_empty() && en == q.space)
        || (q.has_distinct_under && en == q.under)
        || (!q.low.is_empty() && !zh.is_empty() && zh == q.low)
    {
        return 10000.0 + cb;
    }
    if (!q.space.is_empty()
        && (starts_with_sep(en, q.space, b' ') || starts_with_sep(en, q.space, b'_')))
        || (q.has_distinct_under
            && (starts_with_sep(en, q.under, b' ') || starts_with_sep(en, q.under, b'_')))
    {
        return 8500.0 - en_len * 4.0 + cb;
    }
    if (!q.space.is_empty()
        && (ends_with_sep(en, q.space, b' ') || ends_with_sep(en, q.space, b'_')))
        || (q.has_distinct_under
            && (ends_with_sep(en, q.under, b' ') || ends_with_sep(en, q.under, b'_')))
    {
        return 8000.0 - en_len * 4.0 + cb;
    }
    if (!q.space.is_empty() && en.starts_with(q.space))
        || (q.has_distinct_under && en.starts_with(q.under))
    {
        return 7000.0 - en_len * 4.0 + cb;
    }
    let m_sp = if !q.space.is_empty() {
        scan_contains_or_whole_word(en, q.space)
    } else {
        0
    };
    let m_un = if q.has_distinct_under && m_sp < 2 {
        scan_contains_or_whole_word(en, q.under)
    } else {
        0
    };
    let en_match = m_sp.max(m_un);
    if en_match == 2 {
        return 6200.0 - en_len * 3.0 + cb;
    }
    if !q.low.is_empty() && !zh.is_empty() && zh.starts_with(q.low) {
        return 5800.0 - (utf16_len(zh) as f64) * 4.0 + cb;
    }
    if !q.low.is_empty() && !zh.is_empty() && contains_bytes(zh, q.low) {
        return 4800.0 - (utf16_len(zh) as f64) * 3.0 + cb;
    }
    if en_match == 1 {
        return 3600.0 - en_len * 2.0 + cb;
    }
    1000.0 + cb
}

fn begin_index_inner(
    expected_count: u32,
    est_en_bytes: u32,
    est_zh_bytes: u32,
    est_kw_bytes: u32,
) -> u32 {
    let cap = expected_count as usize;
    if cap == 0 || cap > MAX_DICT_ENTRIES {
        return 0;
    }
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.reset_index();
        if st.en_offs.try_reserve_exact(cap + 1).is_err()
            || st.zh_offs.try_reserve_exact(cap + 1).is_err()
            || st.kw_offs.try_reserve_exact(cap + 1).is_err()
            || st.post_counts.try_reserve_exact(cap).is_err()
        {
            st.reset_index();
            return 0;
        }
        let _ = st.en_arena.try_reserve(est_en_bytes as usize);
        let _ = st.zh_arena.try_reserve(est_zh_bytes as usize);
        let _ = st.kw_arena.try_reserve(est_kw_bytes as usize);
        st.en_offs.push(0);
        st.zh_offs.push(0);
        st.kw_offs.push(0);
        1
    })
}

fn alloc_batch_buf_inner(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_BATCH_BYTES {
        return core::ptr::null_mut();
    }
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        if !try_resize_zero(&mut st.batch_buf, len) {
            return core::ptr::null_mut();
        }
        st.batch_buf.as_mut_ptr()
    })
}

/// Ingest a packed binary batch written into `batch_buf[..byte_len]`.
/// Record layout (little-endian):
/// `[en_len: u16][zh_len: u16][kw_len: u16][reserved: u16][post_count: u32][en_bytes][zh_bytes][kw_bytes]`
fn ingest_batch_inner(item_count: u32, byte_len: usize) -> u32 {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        let limit = byte_len.min(st.batch_buf.len());
        let DictIndex {
            count,
            en_arena,
            zh_arena,
            kw_arena,
            en_offs,
            zh_offs,
            kw_offs,
            post_counts,
            batch_buf,
            ..
        } = &mut *st;

        if en_offs.is_empty() {
            return 0;
        }

        let buf = &batch_buf[..limit];
        let mut pos = 0usize;
        for _ in 0..item_count {
            if *count >= MAX_DICT_ENTRIES || pos + 12 > limit {
                return 0;
            }
            let en_len = u16::from_le_bytes([buf[pos], buf[pos + 1]]) as usize;
            let zh_len = u16::from_le_bytes([buf[pos + 2], buf[pos + 3]]) as usize;
            let kw_len = u16::from_le_bytes([buf[pos + 4], buf[pos + 5]]) as usize;
            let pcnt =
                u32::from_le_bytes([buf[pos + 8], buf[pos + 9], buf[pos + 10], buf[pos + 11]]);
            pos += 12;

            let total_text = match en_len
                .checked_add(zh_len)
                .and_then(|v| v.checked_add(kw_len))
            {
                Some(t) if pos.checked_add(t).is_some_and(|e| e <= limit) => t,
                _ => return 0,
            };
            let en_slice = &buf[pos..pos + en_len];
            let zh_slice = &buf[pos + en_len..pos + en_len + zh_len];
            let kw_slice = &buf[pos + en_len + zh_len..pos + total_text];
            pos += total_text;

            if !append_lower(en_arena, en_slice)
                || !append_lower(zh_arena, zh_slice)
                || !append_lower(kw_arena, kw_slice)
                || en_offs.try_reserve(1).is_err()
                || zh_offs.try_reserve(1).is_err()
                || kw_offs.try_reserve(1).is_err()
                || post_counts.try_reserve(1).is_err()
            {
                return 0;
            }
            en_offs.push(en_arena.len() as u32);
            zh_offs.push(zh_arena.len() as u32);
            kw_offs.push(kw_arena.len() as u32);
            post_counts.push(pcnt);
            *count += 1;
        }
        1
    })
}

fn finish_index_inner() -> u32 {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.batch_buf = Vec::new();
        st.count as u32
    })
}

fn alloc_query_buf_inner(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_QUERY_BYTES {
        return core::ptr::null_mut();
    }
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        if !try_resize_zero(&mut st.query_buf, len) {
            return core::ptr::null_mut();
        }
        st.query_buf.as_mut_ptr()
    })
}

struct ParsedQuery<'a> {
    space: &'a [u8],
    under: &'a [u8],
    low: &'a [u8],
    tokens: Vec<&'a [u8]>,
}

/// Unpack query fields from `query_buf[..byte_len]`:
/// `[q_space_len: u16][q_under_len: u16][q_low_len: u16][tok_count: u16][q_space][q_under][q_low]([tlen: u16][tok])*`
fn parse_query_packet(buf: &[u8]) -> Option<ParsedQuery<'_>> {
    if buf.len() < 8 {
        return None;
    }
    let s_len = u16::from_le_bytes([buf[0], buf[1]]) as usize;
    let u_len = u16::from_le_bytes([buf[2], buf[3]]) as usize;
    let l_len = u16::from_le_bytes([buf[4], buf[5]]) as usize;
    let t_cnt = u16::from_le_bytes([buf[6], buf[7]]) as usize;
    let mut pos = 8usize;

    let space = buf.get(pos..pos.checked_add(s_len)?)?;
    pos += s_len;
    let under = buf.get(pos..pos.checked_add(u_len)?)?;
    pos += u_len;
    let low = buf.get(pos..pos.checked_add(l_len)?)?;
    pos += l_len;

    let mut tokens = Vec::with_capacity(t_cnt.min(16));
    for _ in 0..t_cnt.min(16) {
        if pos + 2 > buf.len() {
            break;
        }
        let tl = u16::from_le_bytes([buf[pos], buf[pos + 1]]) as usize;
        pos += 2;
        if let Some(tok) = buf.get(pos..pos.checked_add(tl)?) {
            if !tok.is_empty() {
                tokens.push(tok);
            }
            pos += tl;
        } else {
            break;
        }
    }
    Some(ParsedQuery {
        space,
        under,
        low,
        tokens,
    })
}

/// Ranked main-search hit ordered WORST-first (`better < worse`) so a max `BinaryHeap`
/// keeps the exact Top-K best entries in O(cap) memory and `into_sorted_vec()` yields BEST-first.
#[derive(Clone, Copy, Eq, PartialEq)]
struct MainHit {
    idx: u32,
    score: i32,
    en_len: u32,
    post_count: u32,
}

impl Ord for MainHit {
    #[inline]
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .score
            .cmp(&self.score)
            .then_with(|| self.en_len.cmp(&other.en_len))
            .then_with(|| other.post_count.cmp(&self.post_count))
            .then_with(|| self.idx.cmp(&other.idx))
    }
}

impl PartialOrd for MainHit {
    #[inline]
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[inline]
fn push_top_k<T: Ord>(heap: &mut BinaryHeap<T>, cap: usize, item: T) {
    if heap.len() < cap {
        heap.push(item);
    } else if let Some(mut worst) = heap.peek_mut()
        && item < *worst
    {
        *worst = item;
    }
}

/// Full-dictionary main search matching `renderGrid` semantics with exact Top-K ranking
/// (zero missed high-relevance hits on broad queries) and progressive score-tier pruning.
fn search_main_inner(query_len: usize, is_single_ascii: u32, max_results: u32) -> u32 {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.out_ids.clear();
        if st.count == 0 {
            return 0;
        }
        let qlen = query_len.min(st.query_buf.len());
        let cap = (max_results as usize).clamp(1, 2000);
        let single_ascii = is_single_ascii != 0;

        let DictIndex {
            count,
            en_arena,
            zh_arena,
            kw_arena,
            en_offs,
            zh_offs,
            kw_offs,
            post_counts,
            query_buf,
            out_ids,
            ..
        } = &mut *st;

        let Some(ParsedQuery {
            space: q_space,
            under: q_under,
            low: q_low,
            tokens,
        }) = parse_query_packet(&query_buf[..qlen])
        else {
            return 0;
        };
        if q_space.is_empty() && q_low.is_empty() {
            return 0;
        }

        let has_distinct_under = !q_under.is_empty() && q_under != q_space;
        let has_multi_tok = tokens.len() > 1;
        let n = *count;

        let mut heap: BinaryHeap<MainHit> = BinaryHeap::new();
        if heap.try_reserve_exact(cap).is_err() {
            return 0;
        }

        for i in 0..n {
            let cutoff_score = if heap.len() >= cap {
                heap.peek().map_or(0, |w| w.score)
            } else {
                0
            };

            let en = &en_arena[en_offs[i] as usize..en_offs[i + 1] as usize];
            let zh = &zh_arena[zh_offs[i] as usize..zh_offs[i + 1] as usize];

            // Tier 0 (1000): exact match on en or zh
            let mut score: i32 = if (!q_space.is_empty() && en == q_space)
                || (has_distinct_under && en == q_under)
                || (!q_low.is_empty() && !zh.is_empty() && zh == q_low)
            {
                1000
            } else {
                0
            };

            // Tier 1 (820): en word-prefix or zh prefix
            if score == 0
                && cutoff_score <= 820
                && ((!q_space.is_empty()
                    && (starts_with_sep(en, q_space, b' ')
                        || starts_with_sep(en, q_space, b'_')))
                    || (has_distinct_under
                        && (starts_with_sep(en, q_under, b' ')
                            || starts_with_sep(en, q_under, b'_')))
                    || (!q_low.is_empty() && !zh.is_empty() && zh.starts_with(q_low)))
            {
                score = 820;
            }

            // Tier 2 (700): en word-suffix or zh suffix
            if score == 0
                && cutoff_score <= 700
                && ((!q_space.is_empty()
                    && (ends_with_sep(en, q_space, b' ') || ends_with_sep(en, q_space, b'_')))
                    || (has_distinct_under
                        && (ends_with_sep(en, q_under, b' ')
                            || ends_with_sep(en, q_under, b'_')))
                    || (!q_low.is_empty() && !zh.is_empty() && zh.ends_with(q_low)))
            {
                score = 700;
            }

            // Tiers 3..5 (560 whole-word / 480 raw en prefix / 320 en or zh substring)
            if score == 0 && cutoff_score <= 560 {
                if !single_ascii {
                    let m_sp = if !q_space.is_empty() {
                        scan_contains_or_whole_word(en, q_space)
                    } else {
                        0
                    };
                    let m_un = if has_distinct_under && m_sp < 2 {
                        scan_contains_or_whole_word(en, q_under)
                    } else {
                        0
                    };
                    let en_m = m_sp.max(m_un);
                    if en_m == 2 {
                        score = 560;
                    } else if cutoff_score <= 480
                        && ((!q_space.is_empty() && en.starts_with(q_space))
                            || (has_distinct_under && en.starts_with(q_under)))
                    {
                        score = 480;
                    } else if cutoff_score <= 320
                        && (en_m == 1
                            || (!q_low.is_empty()
                                && !zh.is_empty()
                                && contains_bytes(zh, q_low)))
                    {
                        score = 320;
                    }
                } else if cutoff_score <= 320
                    && !q_low.is_empty()
                    && !zh.is_empty()
                    && contains_bytes(zh, q_low)
                {
                    score = 320;
                }
            }

            // Tier 6 (160): keyword or multi-token fallback (only scanned if Top-K still has room for 160)
            if score == 0 && !single_ascii && cutoff_score <= 160 {
                let kw = &kw_arena[kw_offs[i] as usize..kw_offs[i + 1] as usize];
                let kw_hit = !kw.is_empty()
                    && ((!q_low.is_empty() && contains_bytes(kw, q_low))
                        || (!q_space.is_empty()
                            && q_space != q_low
                            && contains_bytes(kw, q_space)));
                let multi_hit = !kw_hit
                    && has_multi_tok
                    && tokens.iter().all(|tok| {
                        contains_bytes(en, tok)
                            || (!zh.is_empty() && contains_bytes(zh, tok))
                            || (!kw.is_empty() && contains_bytes(kw, tok))
                    });
                if kw_hit || multi_hit {
                    score = 160;
                }
            }

            if score > 0 {
                push_top_k(
                    &mut heap,
                    cap,
                    MainHit {
                        idx: i as u32,
                        score,
                        en_len: utf16_len(en) as u32,
                        post_count: post_counts[i],
                    },
                );
            }
        }

        let sorted = heap.into_sorted_vec();
        if out_ids.try_reserve_exact(sorted.len()).is_err() {
            return 0;
        }
        for hit in sorted {
            out_ids.push(hit.idx);
        }
        out_ids.len() as u32
    })
}

/// Ranked autocomplete hit ordered WORST-first (`better < worse`) for bounded Top-K `BinaryHeap`.
#[derive(Clone, Copy)]
struct AcHit {
    idx: u32,
    score: f64,
    en_len: u32,
    post_count: u32,
}

impl PartialEq for AcHit {
    fn eq(&self, other: &Self) -> bool {
        self.score.to_bits() == other.score.to_bits()
            && self.en_len == other.en_len
            && self.post_count == other.post_count
            && self.idx == other.idx
    }
}

impl Eq for AcHit {}

impl Ord for AcHit {
    #[inline]
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .score
            .total_cmp(&self.score)
            .then_with(|| self.en_len.cmp(&other.en_len))
            .then_with(|| other.post_count.cmp(&self.post_count))
            .then_with(|| self.idx.cmp(&other.idx))
    }
}

impl PartialOrd for AcHit {
    #[inline]
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// Full-dictionary autocomplete search matching `queryAc` semantics, ranked by `acScore`
/// using an O(cap) Top-K heap and score-ceiling pruning.
fn search_ac_inner(query_len: usize, is_ascii: u32, max_results: u32) -> u32 {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.out_ids.clear();
        if st.count == 0 {
            return 0;
        }
        let qlen = query_len.min(st.query_buf.len());
        let cap = (max_results as usize).clamp(1, 500);
        let ascii_mode = is_ascii != 0;

        let DictIndex {
            count,
            en_arena,
            zh_arena,
            en_offs,
            zh_offs,
            post_counts,
            query_buf,
            out_ids,
            ..
        } = &mut *st;

        let Some(ParsedQuery {
            space: q_space,
            under: q_under,
            low: q_low,
            ..
        }) = parse_query_packet(&query_buf[..qlen])
        else {
            return 0;
        };
        if q_space.is_empty() && q_low.is_empty() {
            return 0;
        }

        let has_distinct_under = !q_under.is_empty() && q_under != q_space;
        let qspec = QuerySpec {
            space: q_space,
            under: q_under,
            low: q_low,
            has_distinct_under,
        };
        let allow_contains = q_space.len() >= 3;
        let n = *count;

        let mut heap: BinaryHeap<AcHit> = BinaryHeap::new();
        if heap.try_reserve_exact(cap).is_err() {
            return 0;
        }

        for i in 0..n {
            let cutoff_score = if heap.len() >= cap {
                heap.peek().map_or(f64::NEG_INFINITY, |w| w.score)
            } else {
                f64::NEG_INFINITY
            };

            let en = &en_arena[en_offs[i] as usize..en_offs[i + 1] as usize];
            let zh = &zh_arena[zh_offs[i] as usize..zh_offs[i + 1] as usize];

            let matched = if ascii_mode {
                en == q_space
                    || en.starts_with(q_space)
                    || ends_with_sep(en, q_space, b' ')
                    || ends_with_sep(en, q_space, b'_')
                    || (has_distinct_under
                        && (en == q_under
                            || en.starts_with(q_under)
                            || ends_with_sep(en, q_under, b'_')))
                    || (allow_contains
                        && cutoff_score <= 6240.0
                        && (contains_bytes(en, q_space)
                            || (has_distinct_under && contains_bytes(en, q_under))))
            } else if zh.is_empty() {
                false
            } else if cutoff_score > 4840.0 {
                // Only exact (10000+cb) or zh prefix (<= 5840) can exceed 4840
                zh == q_low || zh.starts_with(q_low)
            } else {
                contains_bytes(zh, q_low)
            };

            if matched {
                let sc = ac_score_entry(en, zh, &qspec, post_counts[i]);
                if sc >= cutoff_score {
                    push_top_k(
                        &mut heap,
                        cap,
                        AcHit {
                            idx: i as u32,
                            score: sc,
                            en_len: utf16_len(en) as u32,
                            post_count: post_counts[i],
                        },
                    );
                }
            }
        }

        let sorted = heap.into_sorted_vec();
        if out_ids.try_reserve_exact(sorted.len()).is_err() {
            return 0;
        }
        for h in sorted {
            out_ids.push(h.idx);
        }
        out_ids.len() as u32
    })
}

fn release_cache_inner() {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        *st = DictIndex::new();
    });
}

// =========================================================================
// WebAssembly C-ABI exports (thin boundary wrappers)
// =========================================================================

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn begin_index(
    expected_count: u32,
    est_en_bytes: u32,
    est_zh_bytes: u32,
    est_kw_bytes: u32,
) -> u32 {
    begin_index_inner(expected_count, est_en_bytes, est_zh_bytes, est_kw_bytes)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn alloc_batch_buf(len: usize) -> *mut u8 {
    alloc_batch_buf_inner(len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn ingest_batch(item_count: u32, byte_len: usize) -> u32 {
    ingest_batch_inner(item_count, byte_len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn finish_index() -> u32 {
    finish_index_inner()
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn alloc_query_buf(len: usize) -> *mut u8 {
    alloc_query_buf_inner(len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn search_main(query_len: usize, is_single_ascii: u32, max_results: u32) -> u32 {
    search_main_inner(query_len, is_single_ascii, max_results)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn search_ac(query_len: usize, is_ascii: u32, max_results: u32) -> u32 {
    search_ac_inner(query_len, is_ascii, max_results)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_out_ids_ptr() -> *const u32 {
    STATE.with(|cell| cell.borrow().out_ids.as_ptr())
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_entry_count() -> u32 {
    STATE.with(|cell| cell.borrow().count as u32)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn release_cache() {
    release_cache_inner();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pack_entries(entries: &[(&str, &str, &str, u32)]) -> Vec<u8> {
        let mut buf = Vec::new();
        for &(en, zh, kw, cnt) in entries {
            let eb = en.as_bytes();
            let zb = zh.as_bytes();
            let kb = kw.as_bytes();
            buf.extend_from_slice(&(eb.len() as u16).to_le_bytes());
            buf.extend_from_slice(&(zb.len() as u16).to_le_bytes());
            buf.extend_from_slice(&(kb.len() as u16).to_le_bytes());
            buf.extend_from_slice(&0u16.to_le_bytes());
            buf.extend_from_slice(&cnt.to_le_bytes());
            buf.extend_from_slice(eb);
            buf.extend_from_slice(zb);
            buf.extend_from_slice(kb);
        }
        buf
    }

    fn load_entries(entries: &[(&str, &str, &str, u32)]) {
        release_cache_inner();
        assert_eq!(begin_index_inner(entries.len() as u32, 1024, 1024, 1024), 1);
        let packed = pack_entries(entries);
        STATE.with(|cell| {
            let mut st = cell.borrow_mut();
            st.batch_buf = packed;
        });
        let blen = STATE.with(|cell| cell.borrow().batch_buf.len());
        assert_eq!(ingest_batch_inner(entries.len() as u32, blen), 1);
        assert_eq!(finish_index_inner(), entries.len() as u32);
    }

    fn write_query(q_space: &str, q_under: &str, q_low: &str, tokens: &[&str]) -> usize {
        let mut buf = Vec::new();
        let sb = q_space.as_bytes();
        let ub = q_under.as_bytes();
        let lb = q_low.as_bytes();
        buf.extend_from_slice(&(sb.len() as u16).to_le_bytes());
        buf.extend_from_slice(&(ub.len() as u16).to_le_bytes());
        buf.extend_from_slice(&(lb.len() as u16).to_le_bytes());
        buf.extend_from_slice(&(tokens.len() as u16).to_le_bytes());
        buf.extend_from_slice(sb);
        buf.extend_from_slice(ub);
        buf.extend_from_slice(lb);
        for tok in tokens {
            let tb = tok.as_bytes();
            buf.extend_from_slice(&(tb.len() as u16).to_le_bytes());
            buf.extend_from_slice(tb);
        }
        let len = buf.len();
        STATE.with(|cell| {
            cell.borrow_mut().query_buf = buf;
        });
        len
    }

    fn read_out_ids() -> Vec<u32> {
        STATE.with(|cell| cell.borrow().out_ids.clone())
    }

    #[test]
    fn broad_query_does_not_drop_late_suffix_or_whole_word_hits() {
        // Place 1200 weak substring matches BEFORE a 700-score zh suffix match and 560-score whole-word match
        let mut owned: Vec<(String, String, String, u32)> = Vec::new();
        for i in 0..1200 {
            owned.push((
                format!("filler_tag_{i:04}"),
                format!("包含的词条{i}"),
                String::new(),
                10,
            ));
        }
        owned.push(("lazy".into(), "懒惰的".into(), String::new(), 500));
        owned.push(("frozen".into(), "冰冻的".into(), String::new(), 1500));

        let refs: Vec<(&str, &str, &str, u32)> = owned
            .iter()
            .map(|(a, b, c, d)| (a.as_str(), b.as_str(), c.as_str(), *d))
            .collect();
        load_entries(&refs);

        let qlen = write_query("的", "的", "的", &["的"]);
        let n = search_main_inner(qlen, 0, 50);
        assert_eq!(n, 50);
        let ids = read_out_ids();
        // Both 700-score zh suffix entries (indices 1200 and 1201) must appear at the very front
        assert_eq!(ids[0], 1200); // "lazy" (len 4) before "frozen" (len 6)
        assert_eq!(ids[1], 1201);
    }

    #[test]
    fn non_ascii_uppercase_matches_case_insensitively() {
        load_entries(&[
            ("macross delta", "超时空要塞Δ", "超时空要塞Δ,科幻", 500),
            ("dragon ball z", "龙珠Z", "龙珠Ｚ,DBZ", 800),
            ("final fantasy vii", "最终幻想7", "最终幻想Ⅶ,FF7", 900),
            ("café", "咖啡馆", "CAFÉ", 300),
        ]);

        for (q, expected_idx) in [
            ("超时空要塞δ", 0u32),
            ("龙珠ｚ", 1u32),
            ("最终幻想ⅶ", 2u32),
            ("café", 3u32),
        ] {
            let qlen = write_query(q, q, q, &[q]);
            let n = search_main_inner(qlen, 0, 10);
            assert!(n >= 1, "expected hit for {q}");
            let ids = read_out_ids();
            assert_eq!(ids[0], expected_idx, "top hit mismatch for {q}");
        }
    }

    #[test]
    fn ac_utf16_zh_length_penalty_matches_js_formula() {
        // Verify utf16_len counts Chinese chars as 1 code unit, matching JS String.length
        assert_eq!(utf16_len("长发".as_bytes()), 2);
        assert_eq!(utf16_len("long hair".as_bytes()), 9);
        assert_eq!(utf16_len("😀".as_bytes()), 2);

        let q = QuerySpec {
            space: "长".as_bytes(),
            under: "长".as_bytes(),
            low: "长".as_bytes(),
            has_distinct_under: false,
        };
        let sc = ac_score_entry("long hair".as_bytes(), "长发".as_bytes(), &q, 0);
        // 5800 - 2 * 4 + 0 = 5792.0
        assert!((sc - 5792.0).abs() < 1e-9, "got {sc}");
    }
}
