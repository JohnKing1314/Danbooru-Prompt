#![deny(unsafe_code)]

use std::cell::RefCell;

const MAX_MENUS: usize = 64;
const MAX_ITEMS: usize = 48;
const FRAME_HEADER_LEN: usize = 24;
const FRAME_OUT_LEN: usize = FRAME_HEADER_LEN + MAX_ITEMS * 2; // 120 f32 slots
const MAX_OPTICS_W: usize = 512;
const MAX_OPTICS_H: usize = 640;
const MAX_OPTICS_BYTES: usize = MAX_OPTICS_W * MAX_OPTICS_H * 4;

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
struct MenuSlot {
    allocated: bool,
    is_open: bool,
    mode: u32, // 0 = stretch/gooey dropdown, 1 = morph/context menu
    quick: bool,
    reduced_motion: bool,
    item_count: usize,
    detached: bool,
    dir_sign: f32, // +1.0 downward, -1.0 upward
    trigger_w: f32,
    panel_w: f32,
    side_offset: f32,
    items_clock: f32,
    hovered_trig: bool,
    pressed_trig: bool,
    open_p: Spring,
    recoil: Spring,
    trig_press: Spring,
    trig_hx: Spring,
    trig_hy: Spring,
    trig_sag: Spring,
    pill_y: Spring,
    pill_h: Spring,
    pill_op: Spring,
    pill_danger: Spring,
    pill_accent: Spring,
    pill_has_pos: bool,
}

impl MenuSlot {
    const fn empty() -> Self {
        Self {
            allocated: false,
            is_open: false,
            mode: 0,
            quick: true,
            reduced_motion: false,
            item_count: 0,
            detached: false,
            dir_sign: 1.0,
            trigger_w: 120.0,
            panel_w: 180.0,
            side_offset: 10.0,
            items_clock: 0.0,
            hovered_trig: false,
            pressed_trig: false,
            open_p: Spring::new(0.0),
            recoil: Spring::new(0.0),
            trig_press: Spring::new(0.0),
            trig_hx: Spring::new(1.0),
            trig_hy: Spring::new(1.0),
            trig_sag: Spring::new(0.0),
            pill_y: Spring::new(6.0),
            pill_h: Spring::new(36.0),
            pill_op: Spring::new(0.0),
            pill_danger: Spring::new(0.0),
            pill_accent: Spring::new(0.0),
            pill_has_pos: false,
        }
    }

    fn reset_as(&mut self, mode: u32, quick: bool, reduced_motion: bool) {
        *self = Self::empty();
        self.allocated = true;
        self.mode = mode;
        self.quick = quick;
        self.reduced_motion = reduced_motion;
    }

    fn set_open(
        &mut self,
        open: bool,
        item_count: u32,
        dir_sign: f32,
        trigger_w: f32,
        panel_w: f32,
        side_offset: f32,
    ) {
        let was_open = self.is_open;
        self.is_open = open;
        self.item_count = (item_count as usize).min(MAX_ITEMS);
        self.dir_sign = if dir_sign < 0.0 { -1.0 } else { 1.0 };
        self.trigger_w = trigger_w.clamp(24.0, 480.0);
        self.panel_w = panel_w.clamp(80.0, 560.0);
        self.side_offset = side_offset.clamp(2.0, 32.0);
        self.open_p.target = if open { 1.0 } else { 0.0 };

        if open && !was_open {
            self.detached = false;
            self.items_clock = 0.0;
            self.pill_has_pos = false;
            self.pill_op.x = 0.0;
            self.pill_op.v = 0.0;
            self.pill_op.target = 0.0;
            self.trig_sag.target = if self.mode == 0 { 4.2 } else { 0.0 };
            self.trig_press.v += 2.6;
            if self.mode == 0 {
                self.open_p.v += 1.4;
            } else {
                self.open_p.v += 2.1;
            }
        } else if !open && was_open {
            self.trig_sag.target = 0.0;
            self.pill_op.target = 0.0;
            self.recoil.target = 0.0;
        }

        if self.reduced_motion {
            self.open_p.snap();
            self.recoil.target = 0.0;
            self.recoil.snap();
            self.trig_sag.target = 0.0;
            self.trig_sag.snap();
            self.items_clock = if open { 4.0 } else { 0.0 };
        }
    }

    fn set_trigger_pointer(&mut self, hovered: bool, pressed: bool) {
        self.hovered_trig = hovered;
        self.pressed_trig = pressed;
        if pressed {
            self.trig_press.target = 1.0;
            self.trig_hx.target = 1.042;
            self.trig_hy.target = 0.968;
        } else if hovered {
            self.trig_press.target = 0.28;
            self.trig_hx.target = 1.024;
            self.trig_hy.target = 1.024;
        } else {
            self.trig_press.target = 0.0;
            self.trig_hx.target = 1.0;
            self.trig_hy.target = 1.0;
        }
        if self.reduced_motion {
            self.trig_press.snap();
            self.trig_hx.snap();
            self.trig_hy.snap();
        }
    }

    fn set_pill_target(&mut self, visible: bool, y: f32, h: f32, tone: u32) {
        if !visible {
            self.pill_op.target = 0.0;
            if self.reduced_motion {
                self.pill_op.snap();
            }
            return;
        }
        let clamped_y = y.clamp(0.0, 2000.0);
        let clamped_h = h.clamp(16.0, 160.0);
        let danger_t = if tone == 1 { 1.0 } else { 0.0 };
        let accent_t = if tone == 2 { 1.0 } else { 0.0 };

        if !self.pill_has_pos || self.reduced_motion {
            self.pill_y.x = clamped_y;
            self.pill_y.v = 0.0;
            self.pill_h.x = clamped_h;
            self.pill_h.v = 0.0;
            self.pill_danger.x = danger_t;
            self.pill_danger.v = 0.0;
            self.pill_accent.x = accent_t;
            self.pill_accent.v = 0.0;
            self.pill_has_pos = true;
        }
        self.pill_y.target = clamped_y;
        self.pill_h.target = clamped_h;
        self.pill_op.target = 1.0;
        self.pill_danger.target = danger_t;
        self.pill_accent.target = accent_t;
        if self.reduced_motion {
            self.pill_op.snap();
        }
    }

    fn step_and_write(&mut self, dt_raw: f32, out: &mut [f32; FRAME_OUT_LEN]) -> u32 {
        let dt_total = dt_raw.clamp(0.0, 0.05);
        let speed_mul = if self.quick { 1.72 } else { 1.0 };

        if !self.reduced_motion && dt_total > 0.0 {
            // Fixed sub-steps (<= 1/120s) for unconditional spring stability across 60/120/144Hz
            let steps = ((dt_total / 0.0083333).ceil() as usize).clamp(1, 6);
            let sub_dt = dt_total / (steps as f32);

            let (open_omega, open_zeta) = if self.is_open {
                if self.mode == 0 {
                    (12.2 * speed_mul, 0.80)
                } else {
                    (13.8 * speed_mul, 0.78)
                }
            } else if self.mode == 0 {
                (23.5 * speed_mul, 0.96)
            } else {
                (25.0 * speed_mul, 0.96)
            };

            for _ in 0..steps {
                self.open_p.step(open_omega, open_zeta, sub_dt);
                if self.is_open && !self.detached && self.open_p.x >= 0.16 {
                    self.detached = true;
                    // Liquid neck snap releases trigger sag and fires gentle recoil kick
                    self.trig_sag.target = 0.0;
                    if self.mode == 0 {
                        self.recoil.v += 58.0;
                    } else {
                        self.recoil.v += 24.0;
                    }
                }
                self.recoil.step(11.5, 0.72, sub_dt);
                self.trig_press.step(16.0, 0.60, sub_dt);
                self.trig_hx.step(17.0, 0.42, sub_dt);
                self.trig_hy.step(12.0, 0.34, sub_dt);
                self.trig_sag.step(15.5, 0.62, sub_dt);

                self.pill_y.step(29.0, 0.78, sub_dt);
                self.pill_h.step(29.0, 0.80, sub_dt);
                self.pill_op.step(24.0, 0.90, sub_dt);
                self.pill_danger.step(22.0, 0.92, sub_dt);
                self.pill_accent.step(22.0, 0.92, sub_dt);

                if self.is_open {
                    if self.open_p.x >= 0.22 {
                        self.items_clock = (self.items_clock + sub_dt * speed_mul).min(5.0);
                    }
                } else {
                    self.items_clock = (self.items_clock - sub_dt * 6.5).max(0.0);
                }
            }
        }

        // Check whether all springs + stagger cascade have settled
        let stagger_done = if self.is_open {
            let need = (self.item_count as f32) * 0.042 + 0.26;
            self.items_clock >= need
        } else {
            self.items_clock <= 0.001
        };

        let all_settled = self.open_p.settled(0.0008, 0.0025)
            && self.recoil.settled(0.03, 0.15)
            && self.trig_press.settled(0.001, 0.003)
            && self.trig_hx.settled(0.0006, 0.002)
            && self.trig_hy.settled(0.0006, 0.002)
            && self.trig_sag.settled(0.03, 0.12)
            && self.pill_y.settled(0.08, 0.35)
            && self.pill_h.settled(0.08, 0.35)
            && self.pill_op.settled(0.002, 0.006)
            && self.pill_danger.settled(0.002, 0.006)
            && self.pill_accent.settled(0.002, 0.006)
            && stagger_done;

        if all_settled {
            self.open_p.snap();
            self.recoil.snap();
            self.trig_press.snap();
            self.trig_hx.snap();
            self.trig_hy.snap();
            self.trig_sag.snap();
            self.pill_y.snap();
            self.pill_h.snap();
            self.pill_op.snap();
            self.pill_danger.snap();
            self.pill_accent.snap();
        }

        // Map spring state to visual geometry (calibrated to LeiBox liquid-glass parameters)
        let p_raw = self.open_p.x;
        let p = p_raw.clamp(0.0, 1.0);
        let overshoot = (p_raw - 1.0).clamp(-0.08, 0.08);

        // Asymmetric morph curves: lead = 1 - (1 - p)^1.6, follow = p^1.4
        let lead = 1.0 - (1.0 - p).powf(1.6);
        let follow = p.powf(1.4);

        let (panel_sx, panel_sy, panel_ty, panel_opacity, panel_blur, panel_radius) =
            if self.mode == 0 {
                // Stretch / Gooey dropdown flowing out from pill trigger
                let sx = (0.72 + 0.28 * lead + overshoot * 0.22).clamp(0.65, 1.08);
                let sy = (0.48 + 0.52 * follow + overshoot * 0.34).clamp(0.40, 1.10);
                let travel = (1.0 - lead) * (-self.side_offset - 6.0);
                let ty = (travel + self.recoil.x * 0.65) * self.dir_sign;
                let op = smoothstep(0.02, 0.34, p);
                let blur = (1.0 - smoothstep(0.28, 0.85, p)) * 4.5;
                let rad = 24.0 - 4.0 * p;
                (sx, sy, ty, op, blur, rad)
            } else {
                // Morph / Context menu popping smoothly from cursor anchor
                let sx = (0.86 + 0.14 * lead + overshoot * 0.18).clamp(0.80, 1.06);
                let sy = (0.78 + 0.22 * follow + overshoot * 0.24).clamp(0.72, 1.08);
                let ty = ((1.0 - lead) * -8.0 + self.recoil.x * 0.35) * self.dir_sign;
                let op = smoothstep(0.0, 0.26, p);
                let blur = (1.0 - smoothstep(0.20, 0.78, p)) * 3.8;
                let rad = 22.0 - 2.0 * p;
                (sx, sy, ty, op, blur, rad)
            };

        // Velocity-coupled micro-stretch on gliding highlight pill
        let pill_speed = self.pill_y.v.abs();
        let pill_vel_norm = (pill_speed / 900.0).clamp(0.0, 1.0);
        let pill_sy = 1.0 + pill_vel_norm * 0.11;
        let pill_sx = 1.0 - pill_vel_norm * 0.028;

        // Gooey liquid neck geometry (active during stretch opening 0.02 < p < 0.68)
        let (neck_alpha, neck_top_hw, neck_mid_hw, neck_bot_hw, neck_h) = if self.mode == 0 {
            let attach = (1.0 - smoothstep(0.14, 0.64, p)) * smoothstep(0.01, 0.10, p);
            let pinch = 1.0 - smoothstep(0.08, 0.56, p) * 0.82;
            let base_hw = (self.trigger_w * 0.30).min(self.panel_w * 0.28).clamp(14.0, 56.0);
            let top_hw = base_hw * (0.72 + 0.28 * pinch);
            let mid_hw = (base_hw * 0.44 * pinch).max(2.0);
            let bot_hw = base_hw * (0.85 + 0.15 * pinch);
            let h = self.side_offset + 6.0;
            (attach, top_hw, mid_hw, bot_hw, h)
        } else {
            (0.0, 0.0, 0.0, 0.0, 0.0)
        };

        let visible_flag = if self.is_open || p > 0.012 { 1.0 } else { 0.0 };
        let moving_flag = if all_settled { 0.0 } else { 1.0 };

        out[0] = moving_flag;
        out[1] = p_raw;
        out[2] = panel_opacity;
        out[3] = panel_sx;
        out[4] = panel_sy;
        out[5] = panel_ty;
        out[6] = panel_blur;
        out[7] = panel_radius;
        out[8] = self.trig_hx.x.clamp(0.90, 1.12);
        out[9] = self.trig_hy.x.clamp(0.90, 1.12);
        out[10] = (self.trig_sag.x * self.dir_sign).clamp(-8.0, 8.0);
        out[11] = (p * 180.0).clamp(0.0, 180.0);
        out[12] = self.pill_y.x;
        out[13] = self.pill_h.x;
        out[14] = self.pill_op.x.clamp(0.0, 1.0);
        out[15] = pill_sx;
        out[16] = pill_sy;
        out[17] = self.pill_danger.x.clamp(0.0, 1.0);
        out[18] = neck_alpha;
        out[19] = neck_top_hw;
        out[20] = neck_mid_hw;
        out[21] = neck_bot_hw;
        out[22] = neck_h;
        out[23] = visible_flag;

        // Per-item staggered reveal curves (LeiBox itemsGap + itemsFade + 6px rise)
        let gap = 0.042_f32;
        let fade = 0.21_f32;
        for i in 0..self.item_count {
            let item_in = if self.reduced_motion {
                if self.is_open { 1.0 } else { 0.0 }
            } else if self.is_open {
                let raw = (self.items_clock - (i as f32) * gap) / fade;
                smoothstep(0.0, 1.0, raw)
            } else {
                smoothstep(0.05, 0.55, p)
            };
            let ty = (1.0 - item_in) * 6.0 * self.dir_sign;
            out[FRAME_HEADER_LEN + i * 2] = item_in;
            out[FRAME_HEADER_LEN + i * 2 + 1] = ty;
        }
        // Encode pill_accent in spare slot 119 when item_count < 48 (always accessible via export too)
        if all_settled { 0 } else { 1 }
    }
}

#[inline]
fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    if edge1 <= edge0 {
        return if x >= edge1 { 1.0 } else { 0.0 };
    }
    let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn clamp_u8(v: f32) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

struct EngineState {
    slots: [MenuSlot; MAX_MENUS],
    frame_out: [f32; FRAME_OUT_LEN],
    last_pill_accent: f32,
    optics_buf: Vec<u8>,
    optics_w: u32,
    optics_h: u32,
}

impl EngineState {
    const fn new() -> Self {
        Self {
            slots: [MenuSlot::empty(); MAX_MENUS],
            frame_out: [0.0; FRAME_OUT_LEN],
            last_pill_accent: 0.0,
            optics_buf: Vec::new(),
            optics_w: 0,
            optics_h: 0,
        }
    }
}

thread_local! {
    static ENGINE: RefCell<EngineState> = const { RefCell::new(EngineState::new()) };
}

fn create_menu_inner(mode: u32, quick: u32, reduced_motion: u32) -> i32 {
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        for (idx, slot) in st.slots.iter_mut().enumerate() {
            if !slot.allocated {
                slot.reset_as(mode, quick != 0, reduced_motion != 0);
                return idx as i32;
            }
        }
        -1
    })
}

fn destroy_menu_inner(handle: i32) {
    if handle < 0 || (handle as usize) >= MAX_MENUS {
        return;
    }
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.slots[handle as usize] = MenuSlot::empty();
    });
}

fn set_open_inner(
    handle: i32,
    open: u32,
    item_count: u32,
    dir_sign: f32,
    trigger_w: f32,
    panel_w: f32,
    side_offset: f32,
) {
    if handle < 0 || (handle as usize) >= MAX_MENUS {
        return;
    }
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        let slot = &mut st.slots[handle as usize];
        if !slot.allocated {
            return;
        }
        slot.set_open(open != 0, item_count, dir_sign, trigger_w, panel_w, side_offset);
    });
}

fn set_trigger_pointer_inner(handle: i32, hovered: u32, pressed: u32) {
    if handle < 0 || (handle as usize) >= MAX_MENUS {
        return;
    }
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        let slot = &mut st.slots[handle as usize];
        if !slot.allocated {
            return;
        }
        slot.set_trigger_pointer(hovered != 0, pressed != 0);
    });
}

fn set_pill_target_inner(handle: i32, visible: u32, y: f32, h: f32, tone: u32) {
    if handle < 0 || (handle as usize) >= MAX_MENUS {
        return;
    }
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        let slot = &mut st.slots[handle as usize];
        if !slot.allocated {
            return;
        }
        slot.set_pill_target(visible != 0, y, h, tone);
    });
}

fn step_menu_inner(handle: i32, dt: f32) -> u32 {
    if handle < 0 || (handle as usize) >= MAX_MENUS {
        return 0;
    }
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        let EngineState {
            slots,
            frame_out,
            last_pill_accent,
            ..
        } = &mut *st;
        let slot = &mut slots[handle as usize];
        if !slot.allocated {
            return 0;
        }
        let moving = slot.step_and_write(dt, frame_out);
        *last_pill_accent = slot.pill_accent.x.clamp(0.0, 1.0);
        moving
    })
}

/// Renders an analytical Signed-Distance Field (SDF) liquid-glass optical bezel,
/// Fresnel rim highlight, subtle prismatic edge dispersion, and top dome caustic
/// into `optics_buf` (RGBA8) for crisp overlay onto the menu panel `<canvas>`.
fn render_glass_optics_inner(
    width: u32,
    height: u32,
    radius_px: f32,
    bevel_px: f32,
    is_dark: u32,
    light_nx: f32,
    light_ny: f32,
) -> u32 {
    let w = (width as usize).clamp(16, MAX_OPTICS_W);
    let h = (height as usize).clamp(16, MAX_OPTICS_H);
    let byte_len = match w.checked_mul(h).and_then(|px| px.checked_mul(4)) {
        Some(n) if n <= MAX_OPTICS_BYTES => n,
        _ => return 0,
    };

    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        if byte_len > st.optics_buf.capacity() {
            let add = byte_len.saturating_sub(st.optics_buf.len());
            if st.optics_buf.try_reserve_exact(add).is_err() {
                return 0;
            }
        }
        st.optics_buf.resize(byte_len, 0);
        st.optics_w = w as u32;
        st.optics_h = h as u32;

        let fw = w as f32;
        let fh = h as f32;
        let half_w = fw * 0.5;
        let half_h = fh * 0.5;
        let r = radius_px.clamp(4.0, half_w.min(half_h) - 1.0);
        let bx = (half_w - r - 0.5).max(0.0);
        let by = (half_h - r - 0.5).max(0.0);
        let bevel = bevel_px.clamp(6.0, 32.0);
        let dark = is_dark != 0;

        let lpx = light_nx.clamp(0.0, 1.0) * fw;
        let lpy = light_ny.clamp(0.0, 1.0) * fh;
        let inv_diag = 1.0 / (fw.hypot(fh).max(1.0));

        // Primary diagonal light direction (top-left skylight)
        let ldx = -0.58_f32;
        let ldy = -0.81_f32;

        let buf = &mut st.optics_buf[..byte_len];

        for y in 0..h {
            let py_abs_c = (y as f32 + 0.5) - half_h;
            let sy = if py_abs_c >= 0.0 { 1.0_f32 } else { -1.0_f32 };
            let qy = py_abs_c.abs() - by;
            let row_off = y * w * 4;
            let v_norm = (y as f32 + 0.5) / fh;

            for x in 0..w {
                let px_abs_c = (x as f32 + 0.5) - half_w;
                let sx = if px_abs_c >= 0.0 { 1.0_f32 } else { -1.0_f32 };
                let qx = px_abs_c.abs() - bx;

                let ox = qx.max(0.0);
                let oy = qy.max(0.0);
                let out_len = ox.hypot(oy);
                let in_d = qx.max(qy).min(0.0);
                let sd = out_len + in_d - r;

                let idx = row_off + x * 4;
                if sd >= 0.75 {
                    buf[idx] = 0;
                    buf[idx + 1] = 0;
                    buf[idx + 2] = 0;
                    buf[idx + 3] = 0;
                    continue;
                }

                // Smooth anti-aliased shape mask
                let aa = (0.75 - sd).clamp(0.0, 1.0);
                let depth = (-sd).max(0.0);

                // Analytical outward SDF normal (gx, gy)
                let (gx, gy) = if out_len > 1e-4 {
                    (sx * (ox / out_len), sy * (oy / out_len))
                } else if qx > qy {
                    (sx, 0.0)
                } else {
                    (0.0, sy)
                };

                // Curved liquid-glass lens bevel profile (steep at outer lip, flat at optical center)
                let t = (depth / bevel).clamp(0.0, 1.0);
                let slope = 2.0 * (1.0 - t); // steep near rim, 0 in center
                let nz = 1.0 / (1.0 + slope * slope).sqrt();
                let fresnel = (1.0 - nz).powf(2.25);

                // Directional Fresnel rim specular + opposing caustic bounce
                let align_main = (gx * ldx + gy * ldy).max(0.0);
                let align_bounce = (gx * -ldx + gy * -ldy).max(0.0);
                let rim_spec = fresnel * (0.28 + 0.72 * align_main.powf(1.35));
                let rim_bounce = fresnel * 0.34 * align_bounce.powf(1.6);

                // Razor-thin outer refractive hairline (0.0 .. 1.6 px)
                let hairline = (1.0 - ((depth - 0.85).abs() / 0.95)).clamp(0.0, 1.0);

                // Subtle top specular dome reflection (confined to top 28%, crystal-clear center)
                let dome_y = (1.0 - smoothstep(0.0, 0.30, v_norm)) * smoothstep(0.0, 0.06, depth / bevel);
                let dome = dome_y * dome_y * (0.35 + 0.65 * (1.0 - ((x as f32 + 0.5) / fw - 0.5).abs() * 1.4).clamp(0.0, 1.0));

                // Pointer-tracked soft internal optical glow along rim & surface
                let dx_l = (x as f32 + 0.5) - lpx;
                let dy_l = (y as f32 + 0.5) - lpy;
                let dist_l = dx_l.hypot(dy_l) * inv_diag;
                let ptr_glow = (1.0 - smoothstep(0.0, 0.68, dist_l)) * (0.10 + 0.45 * fresnel);

                // Subtle prismatic RGB dispersion near outer bevel edge (R slightly warm, B slightly cool)
                let disp_band = fresnel * smoothstep(0.0, 0.25, 1.0 - t);
                let disp_phase = gx * 0.6 + gy * 0.8;

                let (r_col, g_col, b_col, alpha) = if dark {
                    let base_a = (rim_spec * 0.36
                        + rim_bounce * 0.20
                        + hairline * (0.20 + 0.26 * align_main)
                        + dome * 0.085
                        + ptr_glow * 0.16)
                        .clamp(0.0, 0.82);

                    let cr = (0.84 + 0.16 * align_main + disp_band * disp_phase * 0.14).clamp(0.0, 1.0);
                    let cg = (0.92 + 0.08 * align_main).clamp(0.0, 1.0);
                    let cb = (1.00 - disp_band * disp_phase * 0.12).clamp(0.0, 1.0);
                    (cr, cg, cb, base_a * aa)
                } else {
                    // Light theme: luminous white top rim + ultra-subtle cool slate bottom lip for crisp depth
                    let white_a = (rim_spec * 0.72
                        + hairline * (0.58 + 0.34 * align_main)
                        + dome * 0.26
                        + ptr_glow * 0.20)
                        .clamp(0.0, 0.92);
                    let shade_a = (hairline * 0.16 * align_bounce + rim_bounce * 0.10).clamp(0.0, 0.25);
                    let total_a = (white_a + shade_a).clamp(0.0, 0.94);

                    let mix_dark = if total_a > 1e-4 { shade_a / total_a } else { 0.0 };
                    let cr = (1.0 - mix_dark * 0.72 + disp_band * disp_phase * 0.06).clamp(0.0, 1.0);
                    let cg = (1.0 - mix_dark * 0.66).clamp(0.0, 1.0);
                    let cb = (1.0 - mix_dark * 0.54 - disp_band * disp_phase * 0.06).clamp(0.0, 1.0);
                    (cr, cg, cb, total_a * aa)
                };

                buf[idx] = clamp_u8(r_col);
                buf[idx + 1] = clamp_u8(g_col);
                buf[idx + 2] = clamp_u8(b_col);
                buf[idx + 3] = clamp_u8(alpha);
            }
        }

        byte_len as u32
    })
}

fn release_cache_inner() {
    ENGINE.with(|cell| {
        let mut st = cell.borrow_mut();
        st.optics_buf = Vec::new();
        st.optics_w = 0;
        st.optics_h = 0;
    });
}

// =========================================================================
// WebAssembly C-ABI exports (thin boundary wrappers)
// =========================================================================

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn create_menu(mode: u32, quick: u32, reduced_motion: u32) -> i32 {
    create_menu_inner(mode, quick, reduced_motion)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn destroy_menu(handle: i32) {
    destroy_menu_inner(handle)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn set_open(
    handle: i32,
    open: u32,
    item_count: u32,
    dir_sign: f32,
    trigger_w: f32,
    panel_w: f32,
    side_offset: f32,
) {
    set_open_inner(handle, open, item_count, dir_sign, trigger_w, panel_w, side_offset)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn set_trigger_pointer(handle: i32, hovered: u32, pressed: u32) {
    set_trigger_pointer_inner(handle, hovered, pressed)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn set_pill_target(handle: i32, visible: u32, y: f32, h: f32, tone: u32) {
    set_pill_target_inner(handle, visible, y, h, tone)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn step_menu(handle: i32, dt: f32) -> u32 {
    step_menu_inner(handle, dt)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_frame_out_ptr() -> *const f32 {
    ENGINE.with(|cell| cell.borrow().frame_out.as_ptr())
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_frame_out_len() -> u32 {
    FRAME_OUT_LEN as u32
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_last_pill_accent() -> f32 {
    ENGINE.with(|cell| cell.borrow().last_pill_accent)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn render_glass_optics(
    width: u32,
    height: u32,
    radius_px: f32,
    bevel_px: f32,
    is_dark: u32,
    light_nx: f32,
    light_ny: f32,
) -> u32 {
    render_glass_optics_inner(width, height, radius_px, bevel_px, is_dark, light_nx, light_ny)
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn get_optics_ptr() -> *const u8 {
    ENGINE.with(|cell| cell.borrow().optics_buf.as_ptr())
}

#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "C" fn release_cache() {
    release_cache_inner()
}
