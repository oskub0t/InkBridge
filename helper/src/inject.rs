//! Turns normalized Pencil points into Windows pen or mouse input.
//!
//! Pen input uses `InjectSyntheticPointerInput`, which needs no admin rights. Apps then see a real
//! pen with pressure, as with a Surface Pen. It cannot reach apps running as administrator.

pub const DOWN: u16 = 0;
pub const MOVE: u16 = 1;
pub const UP: u16 = 2;
pub const HOVER: u16 = 3;
pub const LEAVE: u16 = 4;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Off,
    Pen,
    Mouse,
}

impl Mode {
    pub fn parse(s: &str) -> Mode {
        match s {
            "pen" => Mode::Pen,
            "mouse" => Mode::Mouse,
            _ => Mode::Off,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Mode::Off => "off",
            Mode::Pen => "pen",
            Mode::Mouse => "mouse",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Monitor {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub primary: bool,
}

pub struct Injector {
    pub mode: Mode,
    pub monitors: Vec<Monitor>,
    pub monitor: usize,
    pub injected: u64,
    pub error: Option<String>,
    in_range: bool,
    down: bool,
    last: (i32, i32),
    pen: Option<usize>,
}

impl Injector {
    pub fn new() -> Injector {
        sys::init();
        let monitors = sys::monitors();
        let monitor = monitors.iter().position(|m| m.primary).unwrap_or(0);
        Injector {
            mode: Mode::Pen,
            monitors,
            monitor,
            injected: 0,
            error: None,
            in_range: false,
            down: false,
            last: (0, 0),
            pen: None,
        }
    }

    pub fn refresh_monitors(&mut self) {
        self.monitors = sys::monitors();
        if self.monitor >= self.monitors.len() {
            self.monitor = 0;
        }
    }

    pub fn configure(&mut self, mode: Mode, monitor: usize) {
        if mode != self.mode || monitor != self.monitor {
            self.release();
        }
        self.mode = mode;
        if monitor < self.monitors.len() {
            self.monitor = monitor;
        }
        self.error = None;
    }

    /// Lifts the pen and takes it out of range, e.g. when the iPad disconnects mid-stroke.
    pub fn release(&mut self) {
        let (x, y) = self.last;
        match self.mode {
            Mode::Pen => {
                if self.down {
                    self.pen_frame(sys::FLAG_INRANGE | sys::FLAG_UP, x, y, 0);
                }
                if self.in_range {
                    self.pen_frame(sys::FLAG_UPDATE, x, y, 0);
                }
            }
            Mode::Mouse if self.down => self.mouse(x, y, sys::MOUSE_UP),
            _ => {}
        }
        self.down = false;
        self.in_range = false;
    }

    /// Moves the pointer to the middle of the chosen monitor, so the user sees which one it is.
    /// A plain mouse move, whatever the mode: the user asked for it by picking a monitor.
    pub fn locate(&mut self) {
        self.release();
        let Some(m) = self.monitors.get(self.monitor) else { return };
        let (x, y) = (m.x + m.w / 2, m.y + m.h / 2);
        self.last = (x, y);
        if let Err(e) = sys::inject_mouse(x, y, 0) {
            self.error = Some(e);
        }
    }

    /// x, y and pressure are 0..=65535, as sent by the iPad page.
    pub fn point(&mut self, kind: u16, x: u16, y: u16, p: u16) {
        let Some(m) = self.monitors.get(self.monitor) else { return };
        let px = m.x + ((x as i64 * (m.w - 1).max(0) as i64) / 65535) as i32;
        let py = m.y + ((y as i64 * (m.h - 1).max(0) as i64) / 65535) as i32;
        let pressure = ((p as u32 * 1024) / 65535).max(1); // Windows pen pressure is 0..=1024
        self.last = (px, py);
        match self.mode {
            Mode::Off => {}
            Mode::Pen => self.pen_point(kind, px, py, pressure),
            Mode::Mouse => self.mouse_point(kind, px, py),
        }
    }

    fn pen_point(&mut self, kind: u16, x: i32, y: i32, pressure: u32) {
        use sys::*;
        match kind {
            DOWN => {
                if !self.in_range {
                    // Windows ignores a pen that touches down without first coming into range.
                    self.pen_frame(FLAG_INRANGE | FLAG_UPDATE, x, y, 0);
                }
                self.pen_frame(FLAG_INRANGE | FLAG_INCONTACT | FLAG_DOWN, x, y, pressure);
                self.down = true;
                self.in_range = true;
            }
            MOVE if self.down => self.pen_frame(FLAG_INRANGE | FLAG_INCONTACT | FLAG_UPDATE, x, y, pressure),
            MOVE | HOVER if !self.down => {
                self.pen_frame(FLAG_INRANGE | FLAG_UPDATE, x, y, 0);
                self.in_range = true;
            }
            UP if self.down => {
                self.pen_frame(FLAG_INRANGE | FLAG_UP, x, y, 0);
                self.down = false;
            }
            LEAVE if !self.down && self.in_range => {
                self.pen_frame(FLAG_UPDATE, x, y, 0);
                self.in_range = false;
            }
            _ => {}
        }
    }

    fn pen_frame(&mut self, flags: u32, x: i32, y: i32, pressure: u32) {
        if self.pen.is_none() {
            match sys::create_pen() {
                Ok(h) => self.pen = Some(h),
                Err(e) => {
                    self.error = Some(format!("cannot create a pen device ({e})"));
                    return;
                }
            }
        }
        match sys::inject_pen(self.pen.unwrap(), flags, x, y, pressure) {
            Ok(()) => self.injected += 1,
            Err(e) => self.error = Some(e),
        }
    }

    fn mouse_point(&mut self, kind: u16, x: i32, y: i32) {
        match kind {
            DOWN => {
                self.mouse(x, y, sys::MOUSE_DOWN);
                self.down = true;
            }
            MOVE | HOVER => self.mouse(x, y, 0),
            UP if self.down => {
                self.mouse(x, y, sys::MOUSE_UP);
                self.down = false;
            }
            _ => {}
        }
    }

    fn mouse(&mut self, x: i32, y: i32, button: u32) {
        match sys::inject_mouse(x, y, button) {
            Ok(()) => self.injected += 1,
            Err(e) => self.error = Some(e),
        }
    }
}

#[cfg(windows)]
mod sys {
    use super::Monitor;
    use windows_sys::Win32::Foundation::{GetLastError, BOOL, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW,
    };
    use windows_sys::Win32::UI::Controls::{
        CreateSyntheticPointerDevice, HSYNTHETICPOINTERDEVICE, POINTER_FEEDBACK_DEFAULT,
        POINTER_TYPE_INFO,
    };
    use windows_sys::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_LEFTDOWN,
        MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_VIRTUALDESK, MOUSEINPUT,
    };
    use windows_sys::Win32::UI::Input::Pointer::{
        InjectSyntheticPointerInput, POINTER_FLAG_DOWN, POINTER_FLAG_INCONTACT, POINTER_FLAG_INRANGE, POINTER_FLAG_UP,
        POINTER_FLAG_UPDATE,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, MONITORINFOF_PRIMARY, PEN_MASK_PRESSURE, PT_PEN, SM_CXVIRTUALSCREEN,
        SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };

    pub const FLAG_INRANGE: u32 = POINTER_FLAG_INRANGE;
    pub const FLAG_INCONTACT: u32 = POINTER_FLAG_INCONTACT;
    pub const FLAG_DOWN: u32 = POINTER_FLAG_DOWN;
    pub const FLAG_UP: u32 = POINTER_FLAG_UP;
    pub const FLAG_UPDATE: u32 = POINTER_FLAG_UPDATE;
    pub const MOUSE_DOWN: u32 = MOUSEEVENTF_LEFTDOWN;
    pub const MOUSE_UP: u32 = MOUSEEVENTF_LEFTUP;

    /// Physical pixel coordinates everywhere, also on scaled (e.g. 150 %) monitors.
    pub fn init() {
        unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    }

    pub fn monitors() -> Vec<Monitor> {
        unsafe extern "system" fn each(h: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
            let list = &mut *(data as *mut Vec<Monitor>);
            let mut mi: MONITORINFOEXW = std::mem::zeroed();
            mi.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(h, &mut mi as *mut MONITORINFOEXW as *mut MONITORINFO) != 0 {
                let r = mi.monitorInfo.rcMonitor;
                list.push(Monitor {
                    x: r.left,
                    y: r.top,
                    w: r.right - r.left,
                    h: r.bottom - r.top,
                    primary: mi.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                });
            }
            1
        }
        let mut list: Vec<Monitor> = Vec::new();
        unsafe {
            EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                Some(each),
                &mut list as *mut Vec<Monitor> as LPARAM,
            )
        };
        // Left-to-right order matches how people think about their desks.
        list.sort_by_key(|m| (m.x, m.y));
        list
    }

    fn last_error() -> String {
        match unsafe { GetLastError() } {
            5 => "access denied (is the target app running as administrator?)".into(),
            e => format!("Windows error {e}"),
        }
    }

    pub fn create_pen() -> Result<usize, String> {
        let h = unsafe { CreateSyntheticPointerDevice(PT_PEN, 1, POINTER_FEEDBACK_DEFAULT) };
        if h.is_null() {
            Err(last_error())
        } else {
            Ok(h as usize)
        }
    }

    pub fn inject_pen(dev: usize, flags: u32, x: i32, y: i32, pressure: u32) -> Result<(), String> {
        let mut info: POINTER_TYPE_INFO = unsafe { std::mem::zeroed() };
        info.r#type = PT_PEN;
        unsafe {
            let pen = &mut info.Anonymous.penInfo;
            pen.pointerInfo.pointerType = PT_PEN;
            pen.pointerInfo.pointerFlags = flags;
            pen.pointerInfo.ptPixelLocation = POINT { x, y };
            pen.penMask = PEN_MASK_PRESSURE;
            pen.pressure = pressure;
        }
        let ok = unsafe { InjectSyntheticPointerInput(dev as HSYNTHETICPOINTERDEVICE, &info, 1) };
        if ok == 0 {
            Err(last_error())
        } else {
            Ok(())
        }
    }

    pub fn inject_mouse(x: i32, y: i32, button: u32) -> Result<(), String> {
        let (vx, vy, vw, vh) = unsafe {
            (
                GetSystemMetrics(SM_XVIRTUALSCREEN),
                GetSystemMetrics(SM_YVIRTUALSCREEN),
                GetSystemMetrics(SM_CXVIRTUALSCREEN),
                GetSystemMetrics(SM_CYVIRTUALSCREEN),
            )
        };
        // Absolute mouse coordinates are 0..65535 across the whole virtual desktop.
        let dx = ((x - vx) as i64 * 65535 / (vw - 1).max(1) as i64) as i32;
        let dy = ((y - vy) as i64 * 65535 / (vh - 1).max(1) as i64) as i32;
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: 0,
                    dwFlags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK | button,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let sent = unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) };
        if sent == 1 {
            Ok(())
        } else {
            Err(last_error())
        }
    }
}

/// Stand-in for other systems, so the server, pages and pen logic can be tested anywhere.
/// It records what would have been injected.
#[cfg(not(windows))]
mod sys {
    use super::Monitor;
    use std::sync::Mutex;
    pub const FLAG_INRANGE: u32 = 0x2;
    pub const FLAG_INCONTACT: u32 = 0x4;
    pub const FLAG_DOWN: u32 = 0x10000;
    pub const FLAG_UP: u32 = 0x40000;
    pub const FLAG_UPDATE: u32 = 0x20000;
    pub const MOUSE_DOWN: u32 = 0x2;
    pub const MOUSE_UP: u32 = 0x4;
    pub static LOG: Mutex<Vec<(char, u32, i32, i32, u32)>> = Mutex::new(Vec::new());
    pub fn init() {}
    pub fn monitors() -> Vec<Monitor> {
        vec![
            Monitor { x: -1920, y: 0, w: 1920, h: 1080, primary: false },
            Monitor { x: 0, y: 0, w: 2560, h: 1440, primary: true },
        ]
    }
    pub fn create_pen() -> Result<usize, String> {
        Ok(1)
    }
    pub fn inject_pen(_: usize, flags: u32, x: i32, y: i32, p: u32) -> Result<(), String> {
        LOG.lock().unwrap().push(('p', flags, x, y, p));
        Ok(())
    }
    pub fn inject_mouse(x: i32, y: i32, button: u32) -> Result<(), String> {
        LOG.lock().unwrap().push(('m', button, x, y, 0));
        Ok(())
    }
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::sys::*;
    use super::*;

    // Tests share one recording log, so they run one at a time.
    static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());
    fn serial() -> std::sync::MutexGuard<'static, ()> {
        SERIAL.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn take() -> Vec<(char, u32, i32, i32, u32)> {
        std::mem::take(&mut *LOG.lock().unwrap())
    }

    #[test]
    fn pen_stroke_without_hover() {
        let _g = serial();
        let _ = take();
        let mut inj = Injector::new();
        assert_eq!(inj.monitor, 1, "primary monitor is the default");
        inj.point(DOWN, 0, 0, 65535);
        inj.point(MOVE, 32768, 32768, 32768);
        inj.point(UP, 65535, 65535, 0);
        inj.point(LEAVE, 65535, 65535, 0);
        let log = take();
        let flags: Vec<u32> = log.iter().map(|e| e.1).collect();
        assert_eq!(
            flags,
            vec![
                FLAG_INRANGE | FLAG_UPDATE,                  // comes into range first
                FLAG_INRANGE | FLAG_INCONTACT | FLAG_DOWN,   // touches
                FLAG_INRANGE | FLAG_INCONTACT | FLAG_UPDATE, // draws
                FLAG_INRANGE | FLAG_UP,                      // lifts
                FLAG_UPDATE,                                 // leaves range
            ]
        );
        assert_eq!((log[1].2, log[1].3, log[1].4), (0, 0, 1024), "top-left, full pressure");
        assert_eq!((log[2].2, log[2].3), (1279, 719), "middle of 2560x1440");
        assert_eq!((log[3].2, log[3].3), (2559, 1439), "bottom-right pixel");
    }

    #[test]
    fn hover_then_stroke_and_second_monitor() {
        let _g = serial();
        let _ = take();
        let mut inj = Injector::new();
        inj.configure(Mode::Pen, 0); // the monitor left of the main one
        inj.point(HOVER, 0, 0, 0);
        inj.point(DOWN, 0, 0, 100);
        inj.point(UP, 0, 0, 0);
        inj.point(HOVER, 65535, 0, 0);
        let log = take();
        assert_eq!(log.len(), 4, "no extra in-range frame when already hovering: {log:?}");
        assert_eq!(log[0].2, -1920);
        assert_eq!(log[3].2, -1, "right edge of the left monitor");
        assert_eq!(log[1].4, 1, "pressure never 0 while touching");
    }

    #[test]
    fn release_lifts_a_pressed_pen() {
        let _g = serial();
        let _ = take();
        let mut inj = Injector::new();
        inj.point(DOWN, 100, 100, 30000);
        inj.release();
        let flags: Vec<u32> = take().iter().map(|e| e.1).collect();
        assert_eq!(flags[flags.len() - 2..], [FLAG_INRANGE | FLAG_UP, FLAG_UPDATE]);
        inj.point(MOVE, 200, 200, 30000);
        assert_eq!(take()[0].1, FLAG_INRANGE | FLAG_UPDATE, "after release a move is only a hover");
    }

    #[test]
    fn locate_moves_the_mouse_to_the_middle() {
        let _g = serial();
        let _ = take();
        let mut inj = Injector::new();
        inj.configure(Mode::Pen, 0);
        inj.point(DOWN, 0, 0, 30000);
        let _ = take();
        inj.locate();
        let log = take();
        assert_eq!(log[0].1, FLAG_INRANGE | FLAG_UP, "lifts a pressed pen first");
        assert_eq!(*log.last().unwrap(), ('m', 0, -960, 540, 0), "middle of the left monitor");
        assert_eq!(inj.injected, 4, "only pen frames count as injected input, not the locate move");
    }

    #[test]
    fn mouse_mode_and_off() {
        let _g = serial();
        let _ = take();
        let mut inj = Injector::new();
        inj.configure(Mode::Mouse, 1);
        inj.point(DOWN, 0, 0, 0);
        inj.point(MOVE, 100, 100, 0);
        inj.point(UP, 100, 100, 0);
        let buttons: Vec<u32> = take().iter().map(|e| e.1).collect();
        assert_eq!(buttons, vec![MOUSE_DOWN, 0, MOUSE_UP]);
        inj.configure(Mode::Off, 1);
        inj.point(DOWN, 0, 0, 0);
        assert!(take().is_empty());
    }
}
