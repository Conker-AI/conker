//! Windows only: the "Opening Conker…" screen. opening.rs says when it is up.
//!
//! A child window that lies over the web view and paints three things: the page's background,
//! the app's icon and the words, placed where ui/connect.css puts them so that the Connect page
//! underneath and this screen look the same. Nothing on it can be pressed.
//!
//! While it is up over a page of the server, the page is asked ten times a second whether it
//! has drawn anything (`opening::DRAWN`); the first yes takes the screen down.

use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::Duration,
};

use tauri::{window::Color, Theme, WebviewWindow};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Gdi::{
            BeginPaint, CreateFontW, CreateSolidBrush, DeleteObject, DrawTextW, EndPaint, FillRect, InvalidateRect, SelectObject,
            SetBkMode, SetTextColor, CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DT_CENTER, DT_NOPREFIX, DT_SINGLELINE,
            FW_BOLD, OUT_DEFAULT_PRECIS, PAINTSTRUCT, TRANSPARENT,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::GetDpiForWindow,
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyIcon, DrawIconEx, GetClientRect, GetWindow, GetWindowLongPtrW, LoadImageW,
                RegisterClassW, SetWindowLongPtrW, SetWindowPos, ShowWindowAsync, DI_NORMAL, GWLP_USERDATA, GWL_STYLE, GW_HWNDNEXT, HICON,
                HWND_TOP, IMAGE_ICON, LR_DEFAULTCOLOR, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE,
                SW_SHOWNA, WINDOW_EX_STYLE, WM_ERASEBKGND, WM_PAINT, WNDCLASSW, WS_CHILD, WS_CLIPSIBLINGS, WS_VISIBLE,
            },
        },
    },
};

use crate::opening::{self, Page, Seen};

/// How often the server's page is asked whether it has drawn.
const ASK_EVERY: Duration = Duration::from_millis(100);

/// The window this screen is over, and how to tell that it is still on the server.
struct Under {
    window: WebviewWindow,
    on_server: Box<dyn Fn() -> bool + Send + Sync>,
}

const CLASS: PCWSTR = w!("ConkerOpening");
/// The exe's own icon: the id tauri-build gives it (tauri_utils WINDOWS_APP_ICON_RESOURCE_ID).
const ICON: usize = 32512;
/// --bg and --fg of ui/connect.css as (red, green, blue): light, then dark.
const LIGHT: [(u8, u8, u8); 2] = [(0xff, 0xff, 0xff), (0x26, 0x26, 0x26)];
const DARK: [(u8, u8, u8); 2] = [(0x16, 0x16, 0x16), (0xf5, 0xf5, 0xf5)];

fn colours(dark: bool) -> [(u8, u8, u8); 2] {
    if dark {
        DARK
    } else {
        LIGHT
    }
}

fn colour((red, green, blue): (u8, u8, u8)) -> COLORREF {
    COLORREF(u32::from(red) | u32::from(green) << 8 | u32::from(blue) << 16)
}

#[derive(Default)]
pub struct Cover {
    /// The child window, kept as a number so this can be shared between threads.
    window: OnceLock<isize>,
    /// Whether the screen is down. It starts up.
    down: Mutex<bool>,
    /// Counts the changes, so a time limit set for one page cannot end the wait for a later one.
    turn: AtomicU64,
    /// The turn (plus one) in which the server's page is already being asked.
    asking: AtomicU64,
    under: OnceLock<Under>,
}

impl Cover {
    /// Put the screen over the window and give the window and the web view the same background,
    /// so nothing white shows through at any point. Call on the main thread, before the window
    /// is shown. `on_server` says whether the window is on a page of the saved server.
    pub fn over(self: &Arc<Self>, window: &WebviewWindow, on_server: impl Fn() -> bool + Send + Sync + 'static) {
        let _ = self.under.set(Under {
            window: window.clone(),
            on_server: Box::new(on_server),
        });
        self.limit(opening::LONGEST);
        let dark = window.theme().is_ok_and(|theme| theme == Theme::Dark);
        self.colour(window, dark);
        let Ok(parent) = window.hwnd() else { return };
        // SAFETY: plain window calls on the thread that owns the parent; `paint` matches the
        // signature a window class wants and only ever gets this class's windows.
        unsafe {
            let Ok(module) = GetModuleHandleW(None) else { return };
            let instance = HINSTANCE(module.0);
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(handle),
                hInstance: instance,
                lpszClassName: CLASS,
                ..Default::default()
            });
            let mut area = RECT::default();
            let _ = GetClientRect(parent, &mut area);
            let made = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                CLASS,
                w!(""),
                WS_CHILD | WS_VISIBLE,
                0,
                0,
                area.right,
                area.bottom,
                Some(parent),
                None,
                Some(instance),
                None,
            );
            if let Ok(cover) = made {
                // A new child window starts underneath the ones already there, and the web view
                // draws over anything above it unless it is told to leave room for its siblings.
                let _ = SetWindowPos(cover, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE);
                let mut below = GetWindow(cover, GW_HWNDNEXT);
                while let Ok(sibling) = below {
                    SetWindowLongPtrW(
                        sibling,
                        GWL_STYLE,
                        GetWindowLongPtrW(sibling, GWL_STYLE) | WS_CLIPSIBLINGS.0 as isize,
                    );
                    let _ = SetWindowPos(
                        sibling,
                        None,
                        0,
                        0,
                        0,
                        0,
                        SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
                    );
                    below = GetWindow(sibling, GW_HWNDNEXT);
                }
                SetWindowLongPtrW(cover, GWLP_USERDATA, isize::from(dark));
                let _ = self.window.set(cover.0 as isize);
            }
        }
    }

    fn window(&self) -> Option<HWND> {
        self.window.get().map(|&window| HWND(window as _))
    }

    fn colour(&self, window: &WebviewWindow, dark: bool) {
        let (red, green, blue) = colours(dark)[0];
        let _ = window.set_background_color(Some(Color(red, green, blue, 255)));
    }

    /// A page started or finished loading.
    pub fn page(self: &Arc<Self>, page: Page) {
        self.seen(Seen::Loading(page));
        if page == Page::Server {
            self.ask();
        }
    }

    /// The page has this title now. `page` says whose page that is.
    pub fn titled(self: &Arc<Self>, page: impl FnOnce() -> Page, title: &str) {
        let page = page();
        self.seen(Seen::Title { page, title });
        if page == Page::Server {
            self.ask();
        }
    }

    fn up(&self) -> bool {
        self.down.lock().is_ok_and(|down| !*down)
    }

    /// The web view reported something: put the screen up or take it down as opening.rs says.
    fn seen(self: &Arc<Self>, seen: Seen) {
        let up = {
            let mut down = self.down.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let up = opening::covered(!*down, seen);
            if up == !*down {
                return;
            }
            *down = !up;
            self.turn.fetch_add(1, Ordering::SeqCst);
            up
        };
        if let Some(window) = self.window() {
            // SAFETY: a message to a window this struct made. The "async" form does not wait
            // for the main thread, so the other threads here can call it too.
            unsafe {
                let _ = ShowWindowAsync(window, if up { SW_SHOWNA } else { SW_HIDE });
            }
        }
        if up {
            self.limit(opening::LONGEST);
        }
    }

    /// The screen comes down after this long if nothing has changed by then, so that it can
    /// never stay for good: over a server page that draws nothing, or a Connect page that broke.
    fn limit(self: &Arc<Self>, after: Duration) {
        let (cover, turn) = (self.clone(), self.turn.load(Ordering::SeqCst));
        std::thread::spawn(move || {
            std::thread::sleep(after);
            if cover.turn.load(Ordering::SeqCst) == turn {
                cover.seen(Seen::TimeUp);
            }
        });
    }

    /// The window is on a page of the server and the screen is over it: start its time limit
    /// and keep asking the page whether it has drawn, until the screen changes for any reason.
    /// The page is only read. A yes counts only while the window is still on the server.
    fn ask(self: &Arc<Self>) {
        let turn = self.turn.load(Ordering::SeqCst);
        if !self.up() || self.asking.swap(turn + 1, Ordering::SeqCst) == turn + 1 {
            return;
        }
        self.limit(opening::LIMIT);
        let cover = self.clone();
        std::thread::spawn(move || {
            let Some(under) = cover.under.get() else { return };
            while cover.turn.load(Ordering::SeqCst) == turn {
                let answered = cover.clone();
                let _ = under.window.eval_with_callback(opening::DRAWN, move |answer| {
                    let still = answered.turn.load(Ordering::SeqCst) == turn;
                    if still && opening::drawn(&answer) && answered.under.get().is_some_and(|under| (under.on_server)()) {
                        answered.seen(Seen::Drawn);
                    }
                });
                std::thread::sleep(ASK_EVERY);
            }
        });
    }

    /// The window changed size: keep covering all of it.
    pub fn fit(&self, width: u32, height: u32) {
        let Some(window) = self.window() else { return };
        // SAFETY: as in `over`; window events arrive on the main thread.
        unsafe {
            let (width, height) = (width.try_into().unwrap_or(i32::MAX), height.try_into().unwrap_or(i32::MAX));
            let _ = SetWindowPos(window, Some(HWND_TOP), 0, 0, width, height, SWP_NOACTIVATE);
            let _ = InvalidateRect(Some(window), None, false);
        }
    }

    /// The system changed between light and dark.
    pub fn theme(&self, window: &WebviewWindow, theme: Theme) {
        let dark = theme == Theme::Dark;
        self.colour(window, dark);
        let Some(cover) = self.window() else { return };
        // SAFETY: as in `fit`.
        unsafe {
            SetWindowLongPtrW(cover, GWLP_USERDATA, isize::from(dark));
            let _ = InvalidateRect(Some(cover), None, false);
        }
    }
}

unsafe extern "system" fn handle(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        // `paint` fills the whole window itself.
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            paint(window);
            LRESULT(0)
        }
        _ => DefWindowProcW(window, message, wparam, lparam),
    }
}

/// Background, icon, words. The sizes are the ones in ui/connect.css (1rem is 16 CSS pixels),
/// scaled to the screen: top padding max(1.5rem, 10vh), a 4rem logo, then a 1.5rem bold heading.
unsafe fn paint(window: HWND) {
    let mut painting = PAINTSTRUCT::default();
    let canvas = BeginPaint(window, &mut painting);
    let mut area = RECT::default();
    let _ = GetClientRect(window, &mut area);
    let [background, text] = colours(GetWindowLongPtrW(window, GWLP_USERDATA) != 0);
    let css = |pixels: i32| pixels * GetDpiForWindow(window) as i32 / 96;

    let brush = CreateSolidBrush(colour(background));
    FillRect(canvas, &area, brush);
    let _ = DeleteObject(brush.into());

    let (top, side) = (css(24).max(area.bottom / 10), css(64));
    if let Ok(module) = GetModuleHandleW(None) {
        let icon = LoadImageW(
            Some(HINSTANCE(module.0)),
            PCWSTR(ICON as _),
            IMAGE_ICON,
            side,
            side,
            LR_DEFAULTCOLOR,
        );
        if let Ok(icon) = icon.map(|icon| HICON(icon.0)) {
            let _ = DrawIconEx(canvas, (area.right - side) / 2, top, icon, side, side, 0, None, DI_NORMAL);
            let _ = DestroyIcon(icon);
        }
    }

    let font = CreateFontW(
        -css(24),
        0,
        0,
        0,
        FW_BOLD.0 as i32,
        0,
        0,
        0,
        DEFAULT_CHARSET,
        OUT_DEFAULT_PRECIS,
        CLIP_DEFAULT_PRECIS,
        CLEARTYPE_QUALITY,
        0,
        w!("Segoe UI"),
    );
    let before = SelectObject(canvas, font.into());
    SetTextColor(canvas, colour(text));
    SetBkMode(canvas, TRANSPARENT);
    let mut words: Vec<u16> = opening::TITLE.encode_utf16().collect();
    // 1rem under the logo, plus the few pixels a 1.3 line height puts above the letters.
    let mut line = RECT {
        left: 0,
        top: top + side + css(16) + css(3),
        right: area.right,
        bottom: area.bottom,
    };
    DrawTextW(canvas, &mut words, &mut line, DT_CENTER | DT_SINGLELINE | DT_NOPREFIX);
    SelectObject(canvas, before);
    let _ = DeleteObject(font.into());
    let _ = EndPaint(window, &painting);
}
