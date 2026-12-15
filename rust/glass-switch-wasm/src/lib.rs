#![deny(unsafe_code)]

use std::cell::RefCell;

const MAX_SWITCHES: usize = 64;
const MAX_CANVAS_W: usize = 320;
const MAX_CANVAS_H: usize = 220;
const MAX_CANVAS_BYTES: usize = MAX_CANVAS_W * MAX_CANVAS_H * 4;

// LeiBox Liquid Glass Switch exact design-unit proportions
const TRACK_W: f32 = 137.0;
const TRACK_H: f32 = 60.0;
const KNOB_W: f32 = 81.0;
const KNOB_H: f32 = 51.0;
const PAD: f32 = (TRACK_H - KNOB_H) * 0.5; // 4.5
const TRAVEL: f32 = TRACK_W - KNOB_W - PAD * 2.0; // 47.0
const MARGIN_X: f32 = 38.0;
const MARGIN_TOP: f32 = 34.0;
const MARGIN_BOT: f32 = 44.0;
const DESIGN_W: f32 = TRACK_W + MARGIN_X * 2.0; // 213.0
const DESIGN_H: f32 = TRACK_H + MARGIN_TOP + MARGIN_BOT; // 138.0

#[derive(Clone, Copy)]
struct Spring {
    x: f32,
    v: f32,
    target: f32,
}

impl Spring {
    const fn new(val: f32) -> Self {
        Self {
            x: val,
            v: 0.0,
            target: val,
        }
    }

    #[inline]
    fn step(&mut self, omega: f32, zeta: f32, dt: f32) {
        let accel = omega * omega * (self.target - self.x) - 2.0 * zeta * omega * self.v;
        self.v += accel * dt;
        self.x += self.v * dt;
    }

    #[inline]
    fn settled(&self, eps_x: f32, eps_v: f32) -> bool {
        (self.target - self.x).abs() < eps_x && self.v.abs() < eps_v
    }

    #[inline]
    fn snap(&mut self) {
        self.x = self.target;
        self.v = 0.0;
    }
}

#[derive(Clone, Copy)]
struct SwitchSlot {
    allocated: bool,
    checked: bool,
    pressed: bool,
    dragging: bool,
    reduced_motion: bool,
    drag_pos: f32,
    lens_scale: f32,
    refraction: f32,
    knob_bounce: f32,
    light_nx: f32,
    light_ny: f32,
    accent_r: f32,
    accent_g: f32,
    accent_b: f32,
    pos: Spring,
    press: Spring,
    light: Spring,
}

impl SwitchSlot {
    const fn empty() -> Self {
        Self {
            allocated: false,
            checked: false,
            pressed: false,
            dragging: false,
            reduced_motion: false,
            drag_pos: 0.0,
            lens_scale: 1.55,
            refraction: 26.0,
            knob_bounce: 0.30,
            light_nx: 0.5,
            light_ny: 0.35,
            accent_r: 50.0 / 255.0,
            accent_g: 145.0 / 255.0,
            accent_b: 1.0,
            pos: Spring::new(0.0),
            press: Spring::new(0.0),
            light: Spring::new(0.0),
        }
    }

    fn init(
        &mut self,
        checked: bool,
        accent_rgb: u32,
        lens_scale: f32,
        refraction: f32,
        knob_bounce: f32,
        reduced_motion: bool,
    ) {
        let p0 = if checked { 1.0 } else { 0.0 };
        *self = Self::empty();
        self.allocated = true;
        self.checked = checked;
        self.reduced_motion = reduced_motion;
        self.drag_pos = p0;
        self.lens_scale = lens_scale.clamp(1.15, 1.75);
        self.refraction = refraction.clamp(8.0, 42.0);
        self.knob_bounce = knob_bounce.clamp(0.0, 0.55);
        self.set_accent_rgb(accent_rgb);
        self.pos = Spring::new(p0);
        self.press = Spring::new(0.0);
        self.light = Spring::new(0.0);
    }

    fn set_accent_rgb(&mut self, rgb: u32) {
        self.accent_r = (((rgb >> 16) & 0xFF) as f32) / 255.0;
        self.accent_g = (((rgb >> 8) & 0xFF) as f32) / 255.0;
        self.accent_b = ((rgb & 0xFF) as f32) / 255.0;
    }

    fn set_checked(&mut self, checked: bool, immediate: bool) {
        self.checked = checked;
        self.dragging = false;
        let t = if checked { 1.0 } else { 0.0 };
        self.pos.target = t;
        if immediate || self.reduced_motion {
            self.pos.snap();
            self.press.target = 0.0;
            self.press.snap();
            self.light.target = 0.0;
            self.light.snap();
        }
    }

    fn set_pointer(&mut self, pressed: bool, dragging: bool, drag_pos: f32, lnx: f32, lny: f32) {
        self.pressed = pressed;
        self.dragging = dragging;
        self.drag_pos = drag_pos.clamp(0.0, 1.0);
        self.light_nx = lnx.clamp(0.0, 1.0);
        self.light_ny = lny.clamp(0.0, 1.0);
        if self.reduced_motion {
            if dragging {
                self.pos.target = self.drag_pos;
                self.pos.snap();
            }
            self.press.target = 0.0;
            self.press.snap();
            self.light.target = 0.0;
            self.light.snap();
        }
    }

    /// Advance coupled LeiBox springs with fixed <= 1/120s substeps.
    /// Returns true if still animating, false when settled at zero idle CPU.
    fn step(&mut self, dt_raw: f32) -> bool {
        let dt_total = dt_raw.clamp(0.0, 0.05);
        let target_pos = if self.dragging {
            self.drag_pos
        } else if self.checked {
            1.0
        } else {
            0.0
        };
        self.pos.target = target_pos;

        if self.reduced_motion {
            self.pos.snap();
            self.press.target = 0.0;
            self.press.snap();
            self.light.target = 0.0;
            self.light.snap();
            return false;
        }

        if dt_total > 0.0 {
            let steps = ((dt_total / 0.0083333).ceil() as usize).clamp(1, 6);
            let sub_dt = dt_total / (steps as f32);
            let release_zeta = (1.0 - self.knob_bounce).clamp(0.45, 1.0);

            for _ in 0..steps {
                if self.dragging {
                    // Tight critically-damped tracking while finger/mouse drags
                    self.pos.step(40.0, 1.0, sub_dt);
                } else {
                    // Organic spring travel with slight overshoot on click/release
                    self.pos.step(15.0, release_zeta, sub_dt);
                }

                let travelling = !self.dragging && (self.pos.x - target_pos).abs() > 0.08;
                self.press.target = if self.pressed || self.dragging || travelling {
                    1.0
                } else {
                    0.0
                };
                self.press.step(16.0, 0.60, sub_dt);

                if self.pressed || self.dragging {
                    self.light.target = 1.0;
                    self.light.step(18.0, 0.78, sub_dt);
                } else {
                    self.light.target = 0.0;
                    // Smooth 0.42s exponential light decay (LeiBox LIGHT.fade)
                    let decay = (-sub_dt / 0.14).exp();
                    self.light.x *= decay;
                    self.light.v = 0.0;
                    if self.light.x < 0.003 {
                        self.light.x = 0.0;
                    }
                }
            }
        }

        let moving = self.pressed
            || self.dragging
            || !self.pos.settled(0.0012, 0.0035)
            || !self.press.settled(0.0012, 0.0035)
            || self.light.x > 0.003;

        if !moving {
            self.pos.snap();
            self.press.target = 0.0;
            self.press.snap();
            self.light.target = 0.0;
            self.light.snap();
        }
        moving
    }
}

#[inline]
fn smoothstep(e0: f32, e1: f32, x: f32) -> f32 {
    if e1 <= e0 {
        return if x >= e1 { 1.0 } else { 0.0 };
    }
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

#[inline]
fn clamp_u8(v: f32) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

/// Analytical horizontal capsule (pill) SDF and outward gradient normal.
#[inline]
fn capsule_sdf_normal(x: f32, y: f32, cx: f32, cy: f32, half_seg: f32, radius: f32) -> (f32, f32, f32) {
    let px = x - cx;
    let py = y - cy;
    let clamped_x = px.clamp(-half_seg, half_seg);
    let dx = px - clamped_x;
    let dy = py;
    let dist = dx.hypot(dy);
    if dist > 1e-4 {
        (dist - radius, dx / dist, dy / dist)
    } else {
        let ny = if py >= 0.0 { 1.0 } else { -1.0 };
        (-radius, 0.0, ny)
    }
}

/// Evaluate underlying switch track color & alpha at any design-unit point `(ux, uy)`.
#[inline]
fn sample_track(
    ux: f32,
    uy: f32,
    track_r: f32,
    track_g: f32,
    track_b: f32,
    is_dark: bool,
    px_step: f32,
) -> (f32, f32, f32, f32) {
    let tcx = MARGIN_X + TRACK_W * 0.5;
    let tcy = MARGIN_TOP + TRACK_H * 0.5;
    let thalf = (TRACK_W - TRACK_H) * 0.5; // 38.5
    let tr = TRACK_H * 0.5; // 30.0

    let (sd, _gx, _gy) = capsule_sdf_normal(ux, uy, tcx, tcy, thalf, tr);
    let aa = (0.5 - sd / px_step).clamp(0.0, 1.0);
    if aa <= 0.0 {
        return (0.0, 0.0, 0.0, 0.0);
    }

    // Subtle carved inner shadow along top lip & crisp rim inside track
    let top_depth = ((-sd) / 14.0).clamp(0.0, 1.0);
    let v_rel = ((uy - (tcy - tr)) / TRACK_H).clamp(0.0, 1.0);
    let inner_shade = (1.0 - top_depth) * (1.0 - v_rel * 0.85) * if is_dark { 0.22 } else { 0.11 };
    let bottom_lip = (1.0 - ((-sd) / 5.0).clamp(0.0, 1.0)) * v_rel * if is_dark { 0.10 } else { 0.14 };

    let r = (track_r * (1.0 - inner_shade) + bottom_lip).clamp(0.0, 1.0);
    let g = (track_g * (1.0 - inner_shade) + bottom_lip).clamp(0.0, 1.0);
    let b = (track_b * (1.0 - inner_shade) + bottom_lip).clamp(0.0, 1.0);
    (r, g, b, aa)
}

struct EngineState {
    slots: [SwitchSlot; MAX_SWITCHES],
    pixel_buf: Vec<u8>,
    last_w: u32,
    last_h: u32,
}

impl EngineState {
    const fn new() -> Self {
        Self {
            slots: [SwitchSlot::empty(); MAX_SWITCHES],
            pixel_buf: Vec::new(),
            last_w: 0,
            last_h: 0,
        }
    }
}

thread_local! {
    static ENGINE: RefCell<EngineState> = const { RefCell::new(EngineState::new()) };
}

fn create_switch_inner(
    checked: u32,
    accent_rgb: u32,
    lens_scale: f32,
    refraction: f32,
    knob_bounce: f32,
    reduced_motion: u32,
) -> i32 {
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        for (idx, slot) in st.slots.iter_mut().enumerate() {
            if !slot.allocated {
                slot.init(
                    checked != 0,
                    accent_rgb,
                    lens_scale,
                    refraction,
                    knob_bounce,
                    reduced_motion != 0,
                );
                return idx as i32;
            }
        }
        -1
    })
}

fn destroy_switch_inner(handle: i32) {
    if handle < 0 || (handle as usize) >= MAX_SWITCHES {
        return;
    }
    ENGINE.with(|cell| {
        cell.borrow_mut().slots[handle as usize] = SwitchSlot::empty();
    });
}

fn set_checked_inner(handle: i32, checked: u32, immediate: u32) {
    if handle < 0 || (handle as usize) >= MAX_SWITCHES {
        return;
    }
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        let slot = &mut st.slots[handle as usize];
        if slot.allocated {
            slot.set_checked(checked != 0, immediate != 0);
        }
    });
}

fn set_accent_inner(handle: i32, accent_rgb: u32) {
    if handle < 0 || (handle as usize) >= MAX_SWITCHES {
        return;
    }
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        let slot = &mut st.slots[handle as usize];
        if slot.allocated {
            slot.set_accent_rgb(accent_rgb);
        }
    });
}

fn set_pointer_inner(handle: i32, pressed: u32, dragging: u32, drag_pos: f32, lnx: f32, lny: f32) {
    if handle < 0 || (handle as usize) >= MAX_SWITCHES {
        return;
    }
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        let slot = &mut st.slots[handle as usize];
        if slot.allocated {
            slot.set_pointer(pressed != 0, dragging != 0, drag_pos, lnx, lny);
        }
    });
}

/// Step physics and render complete RGBA switch frame (track + refracted swollen glass lens +
/// chromatic dispersion + Fresnel specular rim + soft drop shadow) into `pixel_buf`.
/// Returns bit-packed result: bit 0 = `moving` (1 while animating, 0 when settled),
/// bits 1..31 = `byte_len` (0 on allocation failure).
fn step_and_render_inner(handle: i32, dt: f32, width: u32, height: u32, is_dark: u32) -> u32 {
    if handle < 0 || (handle as usize) >= MAX_SWITCHES {
        return 0;
    }
    let w = (width as usize).clamp(32, MAX_CANVAS_W);
    let h = (height as usize).clamp(24, MAX_CANVAS_H);
    let byte_len = match w.checked_mul(h).and_then(|px| px.checked_mul(4)) {
        Some(n) if n <= MAX_CANVAS_BYTES => n,
        _ => return 0,
    };

    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        let slot_copy = {
            let slot = &mut st.slots[handle as usize];
            if !slot.allocated {
                return 0;
            }
            let moving = slot.step(dt);
            (*slot, moving)
        };
        let (sw, moving) = slot_copy;

        if byte_len > st.pixel_buf.capacity() {
            let add = byte_len.saturating_sub(st.pixel_buf.len());
            if st.pixel_buf.try_reserve_exact(add).is_err() {
                return 0;
            }
        }
        st.pixel_buf.resize(byte_len, 0);
        st.last_w = w as u32;
        st.last_h = h as u32;

        let dark = is_dark != 0;
        let px_to_u_x = DESIGN_W / (w as f32);
        let px_to_u_y = DESIGN_H / (h as f32);
        let px_step = px_to_u_x.max(px_to_u_y);

        // Interpolate OFF track <-> ON accent color cleanly by pos
        let off_r = if dark { 52.0 / 255.0 } else { 198.0 / 255.0 };
        let off_g = if dark { 53.0 / 255.0 } else { 197.0 / 255.0 };
        let off_b = if dark { 59.0 / 255.0 } else { 201.0 / 255.0 };
        let color_t = smoothstep(0.06, 0.94, sw.pos.x);
        let track_r = lerp(off_r, sw.accent_r, color_t);
        let track_g = lerp(off_g, sw.accent_g, color_t);
        let track_b = lerp(off_b, sw.accent_b, color_t);

        // Subtle host surface color visible through refracted lens rim outside the track
        let bg_r = if dark { 0.095 } else { 0.905 };
        let bg_g = if dark { 0.115 } else { 0.922 };
        let bg_b = if dark { 0.165 } else { 0.952 };

        // Swollen liquid glass lens parameters (exact LeiBox pressedLens mapping)
        let p_size = sw.press.x.clamp(-0.12, 1.15);
        let clear = sw.press.x.clamp(0.0, 1.0);
        let frost = 1.0 - clear;
        let scale = 1.0 + (sw.lens_scale - 1.0) * p_size;

        let kw = KNOB_W * scale;
        let kh = KNOB_H * scale;
        let kr = kh * 0.5;
        let khalf = ((kw - kh) * 0.5).max(0.0);
        let kcx = MARGIN_X + PAD + KNOB_W * 0.5 + sw.pos.x.clamp(-0.10, 1.10) * TRAVEL;
        let kcy = MARGIN_TOP + TRACK_H * 0.5;

        let bevel_w = 24.0 * scale;
        let refr_amp = sw.refraction * clear;
        let light_mix = sw.light.x.clamp(0.0, 1.0);

        // Cursor-leaning skylight vector for rim specular (LeiBox lean = lightMix * 0.4)
        let lean_x = (sw.light_nx - 0.5) * 0.9 * light_mix;
        let lean_y = (sw.light_ny - 0.5) * 0.9 * light_mix;
        let ldx_raw = -0.35 + lean_x;
        let ldy_raw = -0.92 + lean_y;
        let ld_len = ldx_raw.hypot(ldy_raw).max(1e-4);
        let ldx = ldx_raw / ld_len;
        let ldy = ldy_raw / ld_len;

        // Pointer light spot coordinates inside knob
        let spot_x = kcx + (sw.light_nx - 0.5) * kw;
        let spot_y = kcy + (sw.light_ny - 0.5) * kh;
        let inv_spot_r = 1.0 / (kw * 0.65).max(12.0);

        // Soft drop shadow geometry beneath travelling glass lens
        let sh_y_off = 11.0 * clear + 1.8 * frost;
        let sh_soft = 15.0 * clear + 4.0 * frost;
        let sh_opacity = if dark {
            0.34 * clear + 0.16 * frost
        } else {
            0.16 * clear + 0.09 * frost
        };

        // Precompute tight Y/X culling bounds in design units
        let track_min_x = MARGIN_X - px_step * 2.0;
        let track_max_x = MARGIN_X + TRACK_W + px_step * 2.0;
        let track_min_y = MARGIN_TOP - px_step * 2.0;
        let track_max_y = MARGIN_TOP + TRACK_H + px_step * 2.0;

        let lens_pad = sh_soft * 2.4 + px_step * 2.0;
        let lens_min_x = kcx - kw * 0.5 - lens_pad;
        let lens_max_x = kcx + kw * 0.5 + lens_pad;
        let lens_min_y = kcy - kh * 0.5 - lens_pad * 0.6;
        let lens_max_y = kcy + kh * 0.5 + sh_y_off + lens_pad;

        let buf = &mut st.pixel_buf[..byte_len];

        for y in 0..h {
            let uy = (y as f32 + 0.5) * px_to_u_y;
            let row_off = y * w * 4;
            let in_y_track = uy >= track_min_y && uy <= track_max_y;
            let in_y_lens = uy >= lens_min_y && uy <= lens_max_y;

            if !in_y_track && !in_y_lens {
                buf[row_off..row_off + w * 4].fill(0);
                continue;
            }

            for x in 0..w {
                let ux = (x as f32 + 0.5) * px_to_u_x;
                let idx = row_off + x * 4;

                let in_track_box = in_y_track && ux >= track_min_x && ux <= track_max_x;
                let in_lens_box = in_y_lens && ux >= lens_min_x && ux <= lens_max_x;

                if !in_track_box && !in_lens_box {
                    buf[idx] = 0;
                    buf[idx + 1] = 0;
                    buf[idx + 2] = 0;
                    buf[idx + 3] = 0;
                    continue;
                }

                // 1. Base track pixel
                let (mut out_r, mut out_g, mut out_b, mut out_a) = if in_track_box {
                    sample_track(ux, uy, track_r, track_g, track_b, dark, px_step)
                } else {
                    (0.0, 0.0, 0.0, 0.0)
                };

                if in_lens_box {
                    // 2. Soft drop shadow beneath knob / swollen glass lens
                    let (sh_sd, _, _) = capsule_sdf_normal(ux, uy, kcx, kcy + sh_y_off, khalf, kr);
                    if sh_sd < sh_soft * 2.2 {
                        let sh_t = if sh_sd <= 0.0 {
                            1.0
                        } else {
                            let n = sh_sd / sh_soft;
                            (-n * n * 1.45).exp()
                        };
                        let sa = (sh_opacity * sh_t).clamp(0.0, 0.65);
                        if sa > 0.002 {
                            // Porter-Duff source-over dark shadow onto track/transparent
                            let sr = if dark { 0.01 } else { 0.06 };
                            let sg = if dark { 0.02 } else { 0.10 };
                            let sb = if dark { 0.05 } else { 0.18 };
                            let inv_sa = 1.0 - sa;
                            let new_a = sa + out_a * inv_sa;
                            if new_a > 1e-4 {
                                out_r = (sr * sa + out_r * out_a * inv_sa) / new_a;
                                out_g = (sg * sa + out_g * out_a * inv_sa) / new_a;
                                out_b = (sb * sa + out_b * out_a * inv_sa) / new_a;
                                out_a = new_a;
                            }
                        }
                    }

                    // 3. Knob / Liquid Glass Lens SDF
                    let (lsd, gx, gy) = capsule_sdf_normal(ux, uy, kcx, kcy, khalf, kr);
                    let knob_aa = (0.5 - lsd / px_step).clamp(0.0, 1.0);
                    if knob_aa > 0.001 {
                        let depth = (-lsd).max(0.0);
                        let t_bev = (depth / bevel_w).clamp(0.0, 1.0);
                        let edge = 1.0 - t_bev; // 1 at rim, 0 in center

                        // Solid resting white pill color (LeiBox: #ffffff center -> #e9ebef edge)
                        let edge_shade = edge * edge * 0.085;
                        let frost_r = 1.0 - edge_shade * 0.95;
                        let frost_g = 1.0 - edge_shade * 0.86;
                        let frost_b = 1.0 - edge_shade * 0.72;

                        let (lens_r, lens_g, lens_b, lens_a) = if clear <= 0.005 {
                            (frost_r, frost_g, frost_b, 1.0)
                        } else {
                            // Exact Snell's-law curved bevel refraction with chromatic R/G/B dispersion
                            let slope = edge * edge;
                            let disp = refr_amp * slope;

                            let sample_refr = |scale_ch: f32| -> (f32, f32, f32, f32) {
                                let rx = ux - gx * disp * scale_ch;
                                let ry = uy - gy * disp * scale_ch;
                                let (tr, tg, tb, ta) =
                                    sample_track(rx, ry, track_r, track_g, track_b, dark, px_step * 1.35);
                                // Blend with subtle translucent ambient surface outside track
                                let mr = lerp(bg_r, tr, ta);
                                let mg = lerp(bg_g, tg, ta);
                                let mb = lerp(bg_b, tb, ta);
                                let ma = (ta + (1.0 - ta) * if dark { 0.42 } else { 0.48 }).clamp(0.0, 1.0);
                                (mr, mg, mb, ma)
                            };

                            let (rr, _, _, ra) = sample_refr(1.12);
                            let (_, gg, _, ga) = sample_refr(1.00);
                            let (_, _, bb, ba) = sample_refr(0.88);
                            let refr_a = (ra + ga + ba) * (1.0 / 3.0);

                            // Curved lens Fresnel + directional rim + top reflection + bottom caustic
                            let nz = 1.0 / (1.0 + (2.35 * edge) * (2.35 * edge)).sqrt();
                            let one_m_nz = 1.0 - nz;
                            let fresnel = one_m_nz * one_m_nz * (0.45 + 0.55 * one_m_nz);

                            let align_top = (gx * ldx + gy * ldy).max(0.0);
                            let align_bot = (gx * -ldx + gy * -ldy).max(0.0);

                            // 1.1px crisp glass rim outline
                            let rim_line = (1.0 - ((depth - px_step * 0.9).abs() / (px_step * 1.45))).clamp(0.0, 1.0);

                            // Top curved glass reflection dome
                            let v_knob = ((uy - (kcy - kr)) / kh).clamp(0.0, 1.0);
                            let top_refl = (1.0 - smoothstep(0.0, 0.42, v_knob)).powi(2) * (1.0 - edge * 0.4) * 0.32;

                            // Bottom inner caustic & subtle center inner shading
                            let caustic = fresnel * align_bot * align_bot * 0.34;
                            let inner_sh = (1.0 - edge) * v_knob * if dark { 0.08 } else { 0.06 };

                            // Radial cursor press glow (LeiBox LIGHT)
                            let d_spot = (ux - spot_x).hypot(uy - spot_y) * inv_spot_r;
                            let press_glow = (1.0 - smoothstep(0.0, 1.0, d_spot))
                                * light_mix
                                * if dark { 0.20 } else { 0.34 };

                            // Rim mirrors track accent hue softly (LeiBox uAround tinting)
                            let rim_tint_r = lerp(1.0, (sw.accent_r + 0.55).min(1.0), 0.25 * color_t);
                            let rim_tint_g = lerp(1.0, (sw.accent_g + 0.55).min(1.0), 0.25 * color_t);
                            let rim_tint_b = lerp(1.0, (sw.accent_b + 0.55).min(1.0), 0.25 * color_t);

                            let spec = fresnel * (0.38 + 0.68 * align_top)
                                + rim_line * (if dark { 0.42 } else { 0.62 } + 0.34 * align_top)
                                + top_refl
                                + caustic
                                + press_glow;

                            // Subtle bright glass body tint + luminous specular
                            let glass_r = (rr * (1.0 - inner_sh) + spec * rim_tint_r * if dark { 0.88 } else { 0.96 }).clamp(0.0, 1.0);
                            let glass_g = (gg * (1.0 - inner_sh) + spec * rim_tint_g * if dark { 0.94 } else { 0.98 }).clamp(0.0, 1.0);
                            let glass_b = (bb * (1.0 - inner_sh) + spec * rim_tint_b).clamp(0.0, 1.0);
                            let glass_a = (refr_a + spec * 0.65).clamp(0.42, 0.98);

                            // Smooth crossfade between solid white pill (frost) and clear refractive glass (clear)
                            (
                                lerp(frost_r, glass_r, clear),
                                lerp(frost_g, glass_g, clear),
                                lerp(frost_b, glass_b, clear),
                                lerp(1.0, glass_a, clear),
                            )
                        };

                        let ka = (lens_a * knob_aa).clamp(0.0, 1.0);
                        let inv_ka = 1.0 - ka;
                        let new_a = ka + out_a * inv_ka;
                        if new_a > 1e-4 {
                            out_r = (lens_r * ka + out_r * out_a * inv_ka) / new_a;
                            out_g = (lens_g * ka + out_g * out_a * inv_ka) / new_a;
                            out_b = (lens_b * ka + out_b * out_a * inv_ka) / new_a;
                            out_a = new_a;
                        }
                    }
                }

                buf[idx] = clamp_u8(out_r);
                buf[idx + 1] = clamp_u8(out_g);
                buf[idx + 2] = clamp_u8(out_b);
                buf[idx + 3] = clamp_u8(out_a);
            }
        }

        ((byte_len as u32) << 1) | u32::from(moving)
    })
}

fn release_cache_inner() {
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.pixel_buf = Vec::new();
        st.last_w = 0;
        st.last_h = 0;
    });
}

// =========================================================================
// WebAssembly C-ABI exports (thin boundary wrappers)
// =========================================================================

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn create_switch(
    checked: u32,
    accent_rgb: u32,
    lens_scale: f32,
    refraction: f32,
    knob_bounce: f32,
    reduced_motion: u32,
) -> i32 {
    create_switch_inner(checked, accent_rgb, lens_scale, refraction, knob_bounce, reduced_motion)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn destroy_switch(handle: i32) {
    destroy_switch_inner(handle)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn set_checked(handle: i32, checked: u32, immediate: u32) {
    set_checked_inner(handle, checked, immediate)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn set_accent(handle: i32, accent_rgb: u32) {
    set_accent_inner(handle, accent_rgb)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn set_pointer(
    handle: i32,
    pressed: u32,
    dragging: u32,
    drag_pos: f32,
    lnx: f32,
    lny: f32,
) {
    set_pointer_inner(handle, pressed, dragging, drag_pos, lnx, lny)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn step_and_render(
    handle: i32,
    dt: f32,
    width: u32,
    height: u32,
    is_dark: u32,
) -> u32 {
    step_and_render_inner(handle, dt, width, height, is_dark)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_pixel_ptr() -> *const u8 {
    ENGINE.with(|cell| cell.borrow().pixel_buf.as_ptr())
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn release_cache() {
    release_cache_inner()
}
