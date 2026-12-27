//! Locks the app by itself: the key leaves the memory after some minutes in which nobody used the
//! window, when the computer slept, and (macOS) when its screen is locked.
//!
//! Tauri reports neither sleep nor a locked screen, so a thread looks every few seconds: a sleep
//! is time that passed on the clock but not for the running system. Only a person counts as use
//! (`admin_activity`, sent by the window on clicks and keys): the panel's own requests do not.

use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use tauri::{AppHandle, Emitter, Manager};

/// The times offered in the settings, in minutes.
pub const CHOICES: [u32; 5] = [5, 10, 30, 60, 240];
pub const DEFAULT_MINUTES: u32 = 10;
/// Told to the window when the app locked itself.
pub const LOCKED_EVENT: &str = "admin_locked";

const LOOK_EVERY: Duration = Duration::from_secs(5);
/// More time than this gone between two looks, unseen by the running system: it slept.
const SLEPT: Duration = Duration::from_secs(30);

/// A moment on both clocks: the system's own may stand still during sleep, the wall clock may be set.
#[derive(Clone, Copy)]
struct Moment {
    running: Instant,
    wall: SystemTime,
}

impl Moment {
    fn now() -> Self {
        Self { running: Instant::now(), wall: SystemTime::now() }
    }

    /// Time since then: (of the running system, on the wall clock).
    fn elapsed(&self) -> (Duration, Duration) {
        (self.running.elapsed(), self.wall.elapsed().unwrap_or_default())
    }
}

/// When the app was last used and last unlocked.
pub struct Use(Mutex<(Moment, Moment)>);

impl Default for Use {
    fn default() -> Self {
        let now = Moment::now();
        Self(Mutex::new((now, now)))
    }
}

impl Use {
    /// Someone did something in the window, or a long upload they started is going on.
    pub fn used(&self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).0 = Moment::now();
    }

    /// Call it before the key is put in place.
    pub fn unlocked(&self) {
        let now = Moment::now();
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = (now, now);
    }
}

fn idle_too_long((running, wall): (Duration, Duration), minutes: u32) -> bool {
    running.max(wall) >= Duration::from_secs(u64::from(minutes) * 60)
}

/// Whether the system slept in a gap between two looks. On Windows the running time goes on
/// during sleep, but the gap itself is longer than any delay of the thread.
fn slept((running, wall): (Duration, Duration), counts_sleep: bool) -> bool {
    wall.saturating_sub(running) >= SLEPT || (counts_sleep && running >= LOOK_EVERY + SLEPT)
}

/// The screen of this session is locked, or another user is in front.
#[cfg(target_os = "macos")]
fn screen_locked() -> bool {
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyObject;
    use objc2_foundation::NSString;
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        /// A dictionary to be released by the caller, or null.
        fn CGSessionCopyCurrentDictionary() -> *mut AnyObject;
    }
    autoreleasepool(|_| {
        // SAFETY: the function follows the "copy" rule, and a CFDictionary is an NSDictionary.
        let Some(session) = (unsafe { Retained::from_raw(CGSessionCopyCurrentDictionary()) }) else { return false };
        let key = NSString::from_str("CGSSessionScreenIsLocked");
        // SAFETY: the value is a CFBoolean (an NSNumber), or null when the screen is not locked.
        unsafe {
            let value: *mut AnyObject = objc2::msg_send![&*session, objectForKey: &*key];
            !value.is_null() && objc2::msg_send![value, boolValue]
        }
    })
}

#[cfg(not(target_os = "macos"))]
fn screen_locked() -> bool {
    false
}

/// Looks for a reason to lock for as long as the app runs.
pub fn watch(app: AppHandle) {
    let spawned = std::thread::Builder::new().name("auto-lock".into()).spawn(move || {
        let mut last = Moment::now();
        loop {
            std::thread::sleep(LOOK_EVERY);
            let previous = std::mem::replace(&mut last, Moment::now());
            // A phone suspends every app it does not show: only the idle time counts there.
            let slept = cfg!(desktop) && slept(gap(&previous, &last), cfg!(windows));
            let state = app.state::<crate::AdminState>();
            let locked = {
                let Ok(mut inner) = state.inner.lock() else { return };
                if inner.key.is_none() {
                    continue;
                }
                let (used, unlocked) = *state.activity.0.lock().unwrap_or_else(|e| e.into_inner());
                // Unlocked after waking up, before this look: that sleep is over.
                let slept = slept && unlocked.running <= previous.running;
                if !slept && !idle_too_long(used.elapsed(), inner.auto_lock_minutes) && !screen_locked() {
                    false
                } else {
                    // Dropping the SigningKey zeroizes it.
                    inner.key = None;
                    true
                }
            };
            if locked {
                log::info!("locked after inactivity or sleep");
                let _ = app.emit(LOCKED_EVENT, ());
            }
        }
    });
    if let Err(e) = spawned {
        log::warn!("auto-lock: {e}");
    }
}

fn gap(from: &Moment, to: &Moment) -> (Duration, Duration) {
    (to.running.duration_since(from.running), to.wall.duration_since(from.wall).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: fn(u64) -> Duration = Duration::from_secs;

    #[test]
    fn locks_after_the_chosen_time() {
        assert!(CHOICES.contains(&DEFAULT_MINUTES));
        assert!(!idle_too_long((S(599), S(599)), 10));
        assert!(idle_too_long((S(600), S(600)), 10));
        // Asleep, or with the clock set back: the longer of the two counts.
        assert!(idle_too_long((S(3), S(4000)), 10));
        assert!(idle_too_long((S(700), S(0)), 10));
    }

    #[test]
    fn a_sleep_is_told_from_a_late_look() {
        assert!(!slept((S(5), S(5)), false));
        assert!(!slept((S(50), S(50)), false), "the thread was held up");
        assert!(slept((S(5), S(300)), false));
        assert!(slept((S(300), S(300)), true), "Windows");
        assert!(!slept((S(6), S(6)), true));
    }

    /// Checks the calls into the system: a test runs in a session that may be locked or have no
    /// screen at all, so only that it answers.
    #[test]
    fn the_screen_is_asked() {
        println!("screen locked: {}", screen_locked());
    }
}
