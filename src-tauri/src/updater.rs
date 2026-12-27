//! Signed auto-updates (tauri-plugin-updater), **off** unless the build sets both:
//!
//! * `DIALOG_UPDATER_PUBKEY`: the minisign public key printed by `pnpm tauri signer generate`
//!   (base64, as printed; the private key never goes near the build machine's repository);
//! * `DIALOG_UPDATER_ENDPOINT`: the https URL of the update manifest (may contain `{{target}}`,
//!   `{{arch}}` and `{{current_version}}`).
//!
//! And only in a copy that can replace itself (`self_updating`): never one that came from a
//! store or from a system package.
//!
//! The plugin verifies every downloaded update against the built-in public key before
//! installing it; there is no option to skip that check, and plain http endpoints are refused.
//! The web UI cannot call the plugin directly (no `updater:` permission in capabilities): it
//! only has the commands below. Nothing is downloaded or installed until the admin agrees.

#[cfg(desktop)]
pub use desktop::*;
#[cfg(mobile)]
pub use mobile::*;

#[derive(Clone, serde::Serialize)]
pub struct UpdateAvailable {
    version: String,
    notes: Option<String>,
}

#[derive(Clone, serde::Serialize)]
pub struct UpdateStatus {
    /// False: this copy is updated by a store, by the system or by hand.
    enabled: bool,
    available: Option<UpdateAvailable>,
}

/// Phones: the app never replaces itself (the store, or the package the admin downloads, does),
/// so there is no updater plugin. The commands stay, for the interface that asks them, and
/// answer that this copy does not update itself.
#[cfg(mobile)]
mod mobile {
    use super::UpdateStatus;

    pub fn configure(_ctx: &mut tauri::Context) -> bool {
        false
    }

    #[tauri::command]
    pub fn update_status() -> UpdateStatus {
        UpdateStatus { enabled: false, available: None }
    }

    #[tauri::command]
    pub async fn update_check() -> Result<UpdateStatus, String> {
        Ok(update_status())
    }

    #[tauri::command]
    pub async fn update_install(_version: String) -> Result<(), String> {
        Err("forbidden: this copy of the app does not update itself".into())
    }
}

#[cfg(desktop)]
mod desktop {
    use super::{UpdateAvailable, UpdateStatus};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use std::time::Duration;

    use tauri::utils::config::BundleType;
    use tauri::AppHandle;
    use tauri_plugin_updater::UpdaterExt;

    /// The app runs for days: it looks again this often after the check at start.
    const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

    /// The public key and endpoint, when both are configured (https only).
    fn settings() -> Option<(&'static str, &'static str)> {
        let pubkey = option_env!("DIALOG_UPDATER_PUBKEY").map(str::trim).filter(|k| !k.is_empty())?;
        let endpoint = option_env!("DIALOG_UPDATER_ENDPOINT").map(str::trim).filter(|e| e.starts_with("https://"))?;
        Some((pubkey, endpoint))
    }

    /// Only installs that can replace themselves without another package manager: the Windows
    /// setup program (NSIS), the AppImage and the macOS app. The .msi, .deb and .rpm packages are
    /// updated by the system or by hand, never by the app.
    fn self_updating(bundle: Option<BundleType>, store_receipt: bool) -> bool {
        match bundle {
            Some(BundleType::Nsis | BundleType::AppImage) => true,
            Some(BundleType::App) => !store_receipt,
            _ => false,
        }
    }

    /// A copy from the Mac App Store carries a receipt in its bundle.
    fn store_receipt() -> bool {
        #[cfg(target_os = "macos")]
        {
            // …/Dialog Admin.app/Contents/MacOS/dialog-admin -> …/Contents/_MASReceipt
            std::env::current_exe()
                .ok()
                .and_then(|exe| Some(exe.parent()?.parent()?.join("_MASReceipt")))
                .is_some_and(|receipt| receipt.exists())
        }
        #[cfg(not(target_os = "macos"))]
        {
            false
        }
    }

    /// Whether this copy of the app updates itself.
    fn enabled() -> bool {
        settings().is_some() && self_updating(tauri::utils::platform::bundle_type(), store_receipt())
    }

    /// Puts the updater configuration (`plugins.updater`) into the app config so the plugin can
    /// start. Returns false, changing nothing, when this copy does not update itself.
    pub fn configure(ctx: &mut tauri::Context) -> bool {
        if !enabled() {
            return false;
        }
        let Some((pubkey, endpoint)) = settings() else {
            return false;
        };
        ctx.config_mut()
            .plugins
            .0
            .insert("updater".into(), serde_json::json!({ "pubkey": pubkey, "endpoints": [endpoint] }));
        true
    }

    pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry, tauri_plugin_updater::Config> {
        tauri_plugin_updater::Builder::new().build()
    }

    /// The update found by the last check (the UI may start after it, or be reloaded).
    static AVAILABLE: Mutex<Option<UpdateAvailable>> = Mutex::new(None);
    /// One installation at a time.
    static INSTALLING: AtomicBool = AtomicBool::new(false);

    /// Asks the endpoint once and remembers the answer (the UI reads it with `update_status`).
    async fn check(app: &AppHandle) -> Result<Option<UpdateAvailable>, String> {
        let found = app
            .updater()
            .map_err(|e| format!("internal: {e}"))?
            .check()
            .await
            .map_err(|e| format!("network: {e}"))?
            .map(|u| UpdateAvailable { version: u.version.clone(), notes: u.body.clone() });
        if let Some(update) = &found {
            log::info!("update available: {}", update.version);
        }
        *AVAILABLE.lock().unwrap() = found.clone();
        Ok(found)
    }

    /// Looks for an update at start and then every few hours (a thread of its own that sleeps in
    /// between: no timer of an async runtime, which not every platform's build has here).
    pub fn spawn_check(app: AppHandle) {
        let spawned = std::thread::Builder::new().name("update-check".into()).spawn(move || loop {
            if !INSTALLING.load(Ordering::SeqCst) {
                if let Err(e) = tauri::async_runtime::block_on(check(&app)) {
                    log::warn!("update check: {e}");
                }
            }
            std::thread::sleep(CHECK_EVERY);
        });
        if let Err(e) = spawned {
            log::warn!("update check: {e}");
        }
    }

    /// Whether this copy updates itself, and the update the last check found.
    #[tauri::command]
    pub fn update_status() -> UpdateStatus {
        UpdateStatus { enabled: enabled(), available: AVAILABLE.lock().unwrap().clone() }
    }

    /// Looks for an update now (the button in the settings).
    #[tauri::command]
    pub async fn update_check(app: AppHandle) -> Result<UpdateStatus, String> {
        if !enabled() {
            return Ok(update_status());
        }
        let available = check(&app).await?;
        Ok(UpdateStatus { enabled: true, available })
    }

    /// Downloads the update, verifies its signature, installs it and restarts. Called by the UI
    /// only after the admin agreed.
    #[tauri::command]
    /// `version` is the one the window showed: when the endpoint has another one by now,
    /// nothing is installed and that one is remembered, for the window to show.
    pub async fn update_install(app: AppHandle, version: String) -> Result<(), String> {
        if !enabled() {
            return Err("forbidden: this copy of the app does not update itself".into());
        }
        if INSTALLING.swap(true, Ordering::SeqCst) {
            return Err("conflict: an update is already being installed".into());
        }
        let result = install(&app, &version).await;
        INSTALLING.store(false, Ordering::SeqCst);
        result?;
        app.restart()
    }

    async fn install(app: &AppHandle, version: &str) -> Result<(), String> {
        let update = app
            .updater()
            .map_err(|e| format!("internal: {e}"))?
            .check()
            .await
            .map_err(|e| format!("network: {e}"))?
            .ok_or_else(|| "not_found: no update available".to_string())?;
        if update.version != version {
            *AVAILABLE.lock().unwrap() = Some(UpdateAvailable { version: update.version.clone(), notes: update.body.clone() });
            return Err(format!("update_changed: {} is available now, not {version}", update.version));
        }
        update.download_and_install(|_, _| {}, || {}).await.map_err(|e| format!("internal: {e}"))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn only_installs_that_replace_themselves_update() {
            assert!(self_updating(Some(BundleType::Nsis), false));
            assert!(self_updating(Some(BundleType::AppImage), false));
            assert!(self_updating(Some(BundleType::App), false));
            // A store copy, system packages, and a binary run outside any package.
            assert!(!self_updating(Some(BundleType::App), true));
            assert!(!self_updating(Some(BundleType::Msi), false));
            assert!(!self_updating(Some(BundleType::Deb), false));
            assert!(!self_updating(Some(BundleType::Rpm), false));
            assert!(!self_updating(None, false));
        }
    }
}
