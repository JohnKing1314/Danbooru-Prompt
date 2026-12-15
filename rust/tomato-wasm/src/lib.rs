#![deny(unsafe_code)]

use std::cell::RefCell;

const MAX_CACHED_PIXELS: usize = 16_777_216; // 4096 x 4096 upper cap for curve cache
const MAX_TOTAL_PIXELS: usize = 67_108_864; // 8192 x 8192 safety ceiling

struct ScratchState {
    cached_w: u32,
    cached_h: u32,
    curve: Vec<u32>,
    in_buf: Vec<u32>,
    out_buf: Vec<u32>,
    byte_buf: Vec<u8>,
}

impl ScratchState {
    const fn new() -> Self {
        Self {
            cached_w: 0,
            cached_h: 0,
            curve: Vec::new(),
            in_buf: Vec::new(),
            out_buf: Vec::new(),
            byte_buf: Vec::new(),
        }
    }
}

thread_local! {
    static STATE: RefCell<ScratchState> = const { RefCell::new(ScratchState::new()) };
}

/// Compile-time IEEE 802.3 CRC32 lookup table (polynomial 0xEDB88320).
const CRC32_TABLE: [u32; 256] = {
    let mut table = [0u32; 256];
    let mut i = 0usize;
    while i < 256 {
        let mut c = i as u32;
        let mut j = 0;
        while j < 8 {
            if (c & 1) != 0 {
                c = (c >> 1) ^ 0xEDB8_8320;
            } else {
                c >>= 1;
            }
            j += 1;
        }
        table[i] = c;
        i += 1;
    }
    table
};

#[derive(Clone, Copy)]
struct RectSpan {
    x: i32,
    y: i32,
    ax: i32,
    ay: i32,
    bx: i32,
    by: i32,
}

#[inline(always)]
fn floor_div2(v: i32) -> i32 {
    // Arithmetic right shift by 1 matches JS Math.floor(v / 2) for all signed i32 values.
    v >> 1
}

/// Fallible resize that returns `false` instead of aborting on OOM.
fn try_resize_zero<T: Copy + Default>(vec: &mut Vec<T>, target: usize) -> bool {
    if target > vec.capacity() {
        let additional = target.saturating_sub(vec.len());
        if vec.try_reserve_exact(additional).is_err() {
            return false;
        }
    }
    vec.resize(target, T::default());
    true
}

/// Bit-exact port of the JS Gilbert 2D space-filling curve generator,
/// emitting flattened linear pixel indices (y * stride + x) directly into `out`.
fn generate2d(span: RectSpan, stride: isize, out: &mut Vec<u32>) {
    let RectSpan {
        mut x,
        mut y,
        ax,
        ay,
        bx,
        by,
    } = span;

    let w = (ax + ay).abs();
    let h = (bx + by).abs();
    let dax = ax.signum();
    let day = ay.signum();
    let dbx = bx.signum();
    let dby = by.signum();

    if h == 1 {
        let mut idx = (y as isize) * stride + (x as isize);
        let step = (day as isize) * stride + (dax as isize);
        for _ in 0..w {
            out.push(idx as u32);
            idx += step;
        }
        return;
    }

    if w == 1 {
        let mut idx = (y as isize) * stride + (x as isize);
        let step = (dby as isize) * stride + (dbx as isize);
        for _ in 0..h {
            out.push(idx as u32);
            idx += step;
        }
        return;
    }

    let mut ax2 = floor_div2(ax);
    let mut ay2 = floor_div2(ay);
    let mut bx2 = floor_div2(bx);
    let mut by2 = floor_div2(by);
    let w2 = (ax2 + ay2).abs();
    let h2 = (bx2 + by2).abs();

    if (w as i64) * 2 > (h as i64) * 3 {
        if (w2 & 1) != 0 && w > 2 {
            ax2 += dax;
            ay2 += day;
        }
        generate2d(
            RectSpan {
                x,
                y,
                ax: ax2,
                ay: ay2,
                bx,
                by,
            },
            stride,
            out,
        );
        generate2d(
            RectSpan {
                x: x + ax2,
                y: y + ay2,
                ax: ax - ax2,
                ay: ay - ay2,
                bx,
                by,
            },
            stride,
            out,
        );
    } else {
        if (h2 & 1) != 0 && h > 2 {
            bx2 += dbx;
            by2 += dby;
        }
        generate2d(
            RectSpan {
                x,
                y,
                ax: bx2,
                ay: by2,
                bx: ax2,
                by: ay2,
            },
            stride,
            out,
        );
        generate2d(
            RectSpan {
                x: x + bx2,
                y: y + by2,
                ax,
                ay,
                bx: bx - bx2,
                by: by - by2,
            },
            stride,
            out,
        );
        x += (ax - dax) + (bx2 - dbx);
        y += (ay - day) + (by2 - dby);
        generate2d(
            RectSpan {
                x,
                y,
                ax: -bx2,
                ay: -by2,
                bx: -(ax - ax2),
                by: -(ay - ay2),
            },
            stride,
            out,
        );
    }
}

fn ensure_curve(state: &mut ScratchState, width: u32, height: u32) -> usize {
    let total_px = (width as usize).saturating_mul(height as usize);
    if state.cached_w == width && state.cached_h == height && state.curve.len() == total_px {
        return total_px;
    }
    state.curve.clear();
    if total_px > state.curve.capacity() && state.curve.try_reserve_exact(total_px).is_err() {
        state.cached_w = 0;
        state.cached_h = 0;
        return 0;
    }
    let w = width as i32;
    let h = height as i32;
    let stride = width as isize;
    let root = if w >= h {
        RectSpan {
            x: 0,
            y: 0,
            ax: w,
            ay: 0,
            bx: 0,
            by: h,
        }
    } else {
        RectSpan {
            x: 0,
            y: 0,
            ax: 0,
            ay: h,
            bx: w,
            by: 0,
        }
    };
    generate2d(root, stride, &mut state.curve);
    state.cached_w = width;
    state.cached_h = height;
    total_px
}

#[inline]
fn golden_offset(total_px: usize) -> usize {
    if total_px == 0 {
        return 0;
    }
    let ratio = (5.0_f64.sqrt() - 1.0) / 2.0;
    let off = (ratio * (total_px as f64)).round() as usize;
    off % total_px
}

fn alloc_rgba_in_inner(width: u32, height: u32) -> *mut u8 {
    if width == 0 || height == 0 {
        return core::ptr::null_mut();
    }
    let total_px = match (width as usize).checked_mul(height as usize) {
        Some(n) if n > 0 && n <= MAX_TOTAL_PIXELS => n,
        _ => return core::ptr::null_mut(),
    };
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        if !try_resize_zero(&mut st.in_buf, total_px) {
            return core::ptr::null_mut();
        }
        st.in_buf.as_mut_ptr() as *mut u8
    })
}

fn transform_rgba_inner(width: u32, height: u32, mode: u32) -> u32 {
    if width == 0 || height == 0 {
        return 0;
    }
    let total_px = match (width as usize).checked_mul(height as usize) {
        Some(n) if n > 0 && n <= MAX_TOTAL_PIXELS => n,
        _ => return 0,
    };

    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        if st.in_buf.len() < total_px {
            return 0;
        }
        if !try_resize_zero(&mut st.out_buf, total_px) {
            return 0;
        }
        let built = ensure_curve(&mut st, width, height);
        if built != total_px || st.curve.len() != total_px {
            return 0;
        }

        let offset = golden_offset(total_px);
        let split = total_px - offset;

        let ScratchState {
            curve,
            in_buf,
            out_buf,
            ..
        } = &mut *st;

        let src = &in_buf[..total_px];
        let dst = &mut out_buf[..total_px];
        let crv = &curve[..total_px];

        let head_a = &crv[..split];
        let head_b = &crv[offset..total_px];
        let tail_a = &crv[split..total_px];
        let tail_b = &crv[..offset];

        if mode == 0 {
            for (&old_idx, &new_idx) in head_a.iter().zip(head_b.iter()) {
                dst[new_idx as usize] = src[old_idx as usize];
            }
            for (&old_idx, &new_idx) in tail_a.iter().zip(tail_b.iter()) {
                dst[new_idx as usize] = src[old_idx as usize];
            }
        } else {
            for (&old_idx, &new_idx) in head_a.iter().zip(head_b.iter()) {
                dst[old_idx as usize] = src[new_idx as usize];
            }
            for (&old_idx, &new_idx) in tail_a.iter().zip(tail_b.iter()) {
                dst[old_idx as usize] = src[new_idx as usize];
            }
        }

        if total_px > MAX_CACHED_PIXELS {
            st.curve = Vec::new();
            st.cached_w = 0;
            st.cached_h = 0;
        }

        1
    })
}

fn alloc_bytes_inner(len: usize) -> *mut u8 {
    if len == 0 {
        return core::ptr::null_mut();
    }
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        if !try_resize_zero(&mut st.byte_buf, len) {
            return core::ptr::null_mut();
        }
        st.byte_buf.as_mut_ptr()
    })
}

fn crc32_buf_inner(len: usize) -> u32 {
    STATE.with(|cell| {
        let st = cell.borrow();
        let slice = &st.byte_buf[..len.min(st.byte_buf.len())];
        let mut crc = 0xFFFF_FFFFu32;
        for &b in slice {
            let idx = ((crc ^ (b as u32)) & 0xFF) as usize;
            crc = (crc >> 8) ^ CRC32_TABLE[idx];
        }
        crc ^ 0xFFFF_FFFF
    })
}

fn release_cache_inner() {
    STATE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.cached_w = 0;
        st.cached_h = 0;
        st.curve = Vec::new();
        st.in_buf = Vec::new();
        st.out_buf = Vec::new();
        st.byte_buf = Vec::new();
    });
}

// =========================================================================
// WebAssembly C-ABI exports (thin boundary wrappers)
// =========================================================================

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn alloc_rgba_in(width: u32, height: u32) -> *mut u8 {
    alloc_rgba_in_inner(width, height)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_rgba_out_ptr() -> *const u8 {
    STATE.with(|cell| cell.borrow().out_buf.as_ptr() as *const u8)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn transform_rgba(width: u32, height: u32, mode: u32) -> u32 {
    transform_rgba_inner(width, height, mode)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn alloc_bytes(len: usize) -> *mut u8 {
    alloc_bytes_inner(len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn crc32_buf(len: usize) -> u32 {
    crc32_buf_inner(len)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn release_cache() {
    release_cache_inner();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_encrypt_decrypt_various_dimensions() {
        for (w, h) in [(1, 1), (1, 17), (19, 1), (13, 29), (64, 48), (101, 73)] {
            let n = (w as usize) * (h as usize);
            let orig: Vec<u32> = (0..n as u32)
                .map(|i| i.wrapping_mul(2_654_435_761) ^ 0xA5A5_5A5A)
                .collect();

            STATE.with(|cell| {
                let mut st = cell.borrow_mut();
                st.in_buf = orig.clone();
            });
            assert_eq!(transform_rgba_inner(w, h, 0), 1);
            let enc = STATE.with(|cell| cell.borrow().out_buf[..n].to_vec());

            if n > 1 {
                assert_ne!(enc, orig, "encrypt must permute pixels for {w}x{h}");
            }

            STATE.with(|cell| {
                let mut st = cell.borrow_mut();
                st.in_buf = enc;
            });
            assert_eq!(transform_rgba_inner(w, h, 1), 1);
            let dec = STATE.with(|cell| cell.borrow().out_buf[..n].to_vec());
            assert_eq!(dec, orig, "decrypt must restore exact pixels for {w}x{h}");
        }
        release_cache_inner();
    }

    #[test]
    fn crc32_matches_ieee_vectors() {
        for (input, expected) in [
            (&b""[..], 0x0000_0000u32),
            (&b"123456789"[..], 0xCBF4_3926u32),
            (&[1u8, 2, 3][..], 1_438_416_925u32),
        ] {
            STATE.with(|cell| {
                cell.borrow_mut().byte_buf = input.to_vec();
            });
            assert_eq!(crc32_buf_inner(input.len()), expected);
        }
        release_cache_inner();
    }

    #[test]
    fn invalid_dimensions_return_zero_safely() {
        assert!(alloc_rgba_in_inner(0, 10).is_null());
        assert!(alloc_rgba_in_inner(10, 0).is_null());
        assert!(alloc_rgba_in_inner(10000, 10000).is_null());
        assert_eq!(transform_rgba_inner(0, 10, 0), 0);
        assert_eq!(transform_rgba_inner(10000, 10000, 0), 0);
    }
}
