//! Unlocking with Touch ID (macOS) or Face ID / Touch ID (iPhone, iPad), for an admin who asked
//! for it.
//!
//! Off by default: the key then lives only in the password-sealed file (keyfile.rs). When the
//! admin turns it on, the 32-byte secret is also kept in the login Keychain, as an item of
//! this app, and the app reads it only after Touch ID accepted a fingerprint. The Keychain
//! lets an app read its own items by its code signature: a build signed with the same
//! Developer ID reads them silently, any other program makes macOS ask the user first.
//!
//! The set of enrolled fingerprints is remembered when the option is turned on. If it changes
//! (someone added a finger), the saved key is deleted and the password is asked again.
//!
//! On a phone the item sits in the app's own Keychain, which no other app can read.
//!
//! On other systems nothing here is available and the commands answer `unsupported`.

use ed25519_dalek::SigningKey;

#[derive(Debug, PartialEq, Eq)]
pub enum QuickError {
    /// Not a Mac, or a Mac without Touch ID (or with no fingerprint enrolled).
    Unsupported,
    /// The user closed the Touch ID prompt.
    Cancelled,
    /// Touch ID refused (no match, locked out).
    Failed,
    /// The enrolled fingerprints are not the ones from when the option was turned on.
    Changed,
    /// The Keychain has no key of this app (deleted by hand, another Mac's settings).
    Missing,
    Keychain(String),
}

impl std::fmt::Display for QuickError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            QuickError::Unsupported => write!(f, "touch_id_unsupported"),
            QuickError::Cancelled => write!(f, "touch_id_cancelled"),
            QuickError::Failed => write!(f, "touch_id_failed"),
            QuickError::Changed => write!(f, "touch_id_changed"),
            QuickError::Missing => write!(f, "touch_id_missing"),
            QuickError::Keychain(m) => write!(f, "keychain: {m}"),
        }
    }
}

/// The Keychain item of one admin key: named after its public key, so the key of another
/// installation (or of a reset) is never taken for this one.
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
fn account(public_key: &str) -> String {
    format!("admin-key:{public_key}")
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod imp {
    use super::{account, QuickError};
    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine;
    use block2::RcBlock;
    use ed25519_dalek::SigningKey;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;
    use zeroize::Zeroizing;

    #[link(name = "LocalAuthentication", kind = "framework")]
    extern "C" {}

    /// LAPolicyDeviceOwnerAuthenticationWithBiometrics: a fingerprint, never the Mac's password.
    const POLICY_BIOMETRICS: isize = 1;
    // LAError codes of a prompt the user (or the system) closed.
    const LA_USER_CANCEL: isize = -2;
    const LA_SYSTEM_CANCEL: isize = -4;
    const LA_APP_CANCEL: isize = -9;

    fn context() -> Retained<AnyObject> {
        unsafe { msg_send![class!(LAContext), new] }
    }

    fn can_evaluate(ctx: &AnyObject) -> bool {
        unsafe { msg_send![ctx, canEvaluatePolicy: POLICY_BIOMETRICS, error: std::ptr::null_mut::<*mut AnyObject>()] }
    }

    /// The enrolled fingerprints as an opaque value (hex): it changes when one is added or
    /// removed. `None` when Touch ID cannot be used.
    pub fn fingerprints() -> Option<String> {
        let ctx = context();
        if !can_evaluate(&ctx) {
            return None;
        }
        unsafe {
            let data: *mut AnyObject = msg_send![&*ctx, evaluatedPolicyDomainState];
            if data.is_null() {
                return None;
            }
            let len: usize = msg_send![data, length];
            let ptr: *const u8 = msg_send![data, bytes];
            if ptr.is_null() || len == 0 {
                return None;
            }
            Some(hex::encode(std::slice::from_raw_parts(ptr, len)))
        }
    }

    /// What the device reads: "face" (Face ID) or "touch" (a fingerprint). `None` when neither
    /// can be used. Asked after `canEvaluatePolicy`, which is what fills it in.
    pub fn biometry() -> Option<&'static str> {
        let ctx = context();
        if !can_evaluate(&ctx) {
            return None;
        }
        // LABiometryType: 1 Touch ID, 2 Face ID.
        let kind: isize = unsafe { msg_send![&*ctx, biometryType] };
        Some(if kind == 2 { "face" } else { "touch" })
    }

    /// Shows the Touch ID prompt and waits for the answer. Blocking: call it off the main thread.
    pub fn authenticate(reason: &str) -> Result<(), QuickError> {
        let ctx = context();
        if !can_evaluate(&ctx) {
            return Err(QuickError::Unsupported);
        }
        let (tx, rx) = std::sync::mpsc::channel::<Result<(), QuickError>>();
        let reply = RcBlock::new(move |ok: Bool, error: *mut AnyObject| {
            let result = if ok.as_bool() {
                Ok(())
            } else {
                let code: isize = if error.is_null() { 0 } else { unsafe { msg_send![error, code] } };
                Err(match code {
                    LA_USER_CANCEL | LA_SYSTEM_CANCEL | LA_APP_CANCEL => QuickError::Cancelled,
                    _ => QuickError::Failed,
                })
            };
            let _ = tx.send(result);
        });
        unsafe {
            // No "Enter password" button: the other way in is the admin password, in the app.
            let _: () = msg_send![&*ctx, setLocalizedFallbackTitle: &*NSString::from_str("")];
            let _: () = msg_send![&*ctx, evaluatePolicy: POLICY_BIOMETRICS, localizedReason: &*NSString::from_str(reason), reply: &*reply];
        }
        rx.recv().unwrap_or(Err(QuickError::Failed))
    }

    fn entry(service: &str, public_key: &str) -> Result<keyring::Entry, QuickError> {
        keyring::Entry::new(service, &account(public_key)).map_err(|e| QuickError::Keychain(e.to_string()))
    }

    pub fn save(service: &str, public_key: &str, key: &SigningKey) -> Result<(), QuickError> {
        let secret = Zeroizing::new(B64.encode(key.to_bytes()));
        entry(service, public_key)?.set_password(&secret).map_err(|e| QuickError::Keychain(e.to_string()))
    }

    pub fn load(service: &str, public_key: &str) -> Result<SigningKey, QuickError> {
        let secret = match entry(service, public_key)?.get_password() {
            Ok(s) => Zeroizing::new(s),
            Err(keyring::Error::NoEntry) => return Err(QuickError::Missing),
            Err(e) => return Err(QuickError::Keychain(e.to_string())),
        };
        let bytes = Zeroizing::new(B64.decode(secret.as_bytes()).map_err(|_| QuickError::Missing)?);
        let seed: &[u8; 32] = bytes.as_slice().try_into().map_err(|_| QuickError::Missing)?;
        let key = SigningKey::from_bytes(seed);
        // The item must hold the very key of the file on disk.
        if B64.encode(key.verifying_key().as_bytes()) != public_key {
            return Err(QuickError::Missing);
        }
        Ok(key)
    }

    pub fn forget(service: &str, public_key: &str) -> Result<(), QuickError> {
        match entry(service, public_key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(QuickError::Keychain(e.to_string())),
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
mod imp {
    use super::QuickError;
    use ed25519_dalek::SigningKey;

    pub fn fingerprints() -> Option<String> {
        None
    }
    pub fn biometry() -> Option<&'static str> {
        None
    }
    pub fn authenticate(_reason: &str) -> Result<(), QuickError> {
        Err(QuickError::Unsupported)
    }
    pub fn save(_service: &str, _public_key: &str, _key: &SigningKey) -> Result<(), QuickError> {
        Err(QuickError::Unsupported)
    }
    pub fn load(_service: &str, _public_key: &str) -> Result<SigningKey, QuickError> {
        Err(QuickError::Unsupported)
    }
    pub fn forget(_service: &str, _public_key: &str) -> Result<(), QuickError> {
        Ok(())
    }
}

/// Whether this computer can unlock with Touch ID right now.
pub fn available() -> bool {
    imp::fingerprints().is_some()
}

/// "face" or "touch": what the quick unlock of this device reads ("" when it has none).
pub fn biometry() -> &'static str {
    imp::biometry().unwrap_or("")
}

/// Asks for a fingerprint, then keeps `key` in the Keychain. Returns the fingerprint set to
/// remember. Blocking.
pub fn enable(service: &str, public_key: &str, key: &SigningKey, reason: &str) -> Result<String, QuickError> {
    let prints = imp::fingerprints().ok_or(QuickError::Unsupported)?;
    imp::authenticate(reason)?;
    imp::save(service, public_key, key)?;
    Ok(prints)
}

/// Asks for a fingerprint, then reads the key back. `remembered` is the fingerprint set from
/// [`enable`]: when it is no longer the current one, the saved key is deleted. Blocking.
pub fn unlock(service: &str, public_key: &str, remembered: &str, reason: &str) -> Result<SigningKey, QuickError> {
    let prints = imp::fingerprints().ok_or(QuickError::Unsupported)?;
    if prints != remembered {
        let _ = imp::forget(service, public_key);
        return Err(QuickError::Changed);
    }
    imp::authenticate(reason)?;
    imp::load(service, public_key)
}

pub fn forget(service: &str, public_key: &str) -> Result<(), QuickError> {
    imp::forget(service, public_key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_item_is_named_after_the_public_key() {
        assert_eq!(account("abc="), "admin-key:abc=");
    }

    /// No prompt: only asks the system whether Touch ID can be used, which also checks the
    /// calls into LocalAuthentication.
    #[test]
    fn availability_is_answered() {
        let prints = imp::fingerprints();
        assert_eq!(available(), prints.is_some());
        println!("touch id available: {}", prints.is_some());
    }

    /// Round trip through the real Keychain and a real Touch ID prompt: run on purpose, on a
    /// Mac, with `cargo test -p dialog-admin -- --ignored touch_id_round_trip`.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn touch_id_round_trip() {
        use base64::engine::general_purpose::STANDARD as B64;
        use base64::Engine;
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let public = B64.encode(key.verifying_key().as_bytes());
        let service = "pm.dialog.admin.test";
        let prints = enable(service, &public, &key, "test the admin key").unwrap();
        assert_eq!(unlock(service, &public, &prints, "test the admin key").unwrap().to_bytes(), key.to_bytes());
        assert_eq!(unlock(service, &public, "other", "x").unwrap_err(), QuickError::Changed);
        assert_eq!(imp::load(service, &public).unwrap_err(), QuickError::Missing);
        forget(service, &public).unwrap();
    }
}
