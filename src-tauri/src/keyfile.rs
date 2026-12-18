//! The admin key on disk (`admin-key.json`).
//!
//! The OS is treated as hostile: no keychain, unless the admin turns "unlock with Touch ID"
//! on (quick.rs). The 32-byte Ed25519 secret is encrypted with
//! AES-256-GCM under a key derived from the admin's password with Argon2id. The public key is
//! stored in clear (it is not secret and the UI shows it before unlocking) and is bound to the
//! ciphertext as associated data, so swapping it in the file makes decryption fail.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ed25519_dalek::SigningKey;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

pub const FILE_NAME: &str = "admin-key.json";
pub const VERSION: u32 = 1;
/// Minimum password length accepted by the Rust side (the UI applies the full rules).
pub const MIN_PASSWORD_CHARS: usize = 12;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct KdfParams {
    /// Memory cost in KiB.
    pub m_kib: u32,
    /// Iterations.
    pub t: u32,
    /// Lanes.
    pub p: u32,
}

impl KdfParams {
    /// Argon2id, 64 MiB, 3 passes, 1 lane.
    pub const DEFAULT: KdfParams = KdfParams { m_kib: 64 * 1024, t: 3, p: 1 };
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyFile {
    pub version: u32,
    pub kdf: String,
    pub kdf_params: KdfParams,
    pub cipher: String,
    /// base64, 16 bytes.
    pub salt: String,
    /// base64, 12 bytes.
    pub nonce: String,
    /// base64, 32-byte secret + 16-byte tag.
    pub ciphertext: String,
    /// base64 (standard, padded), 32 bytes.
    pub public_key: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum KeyError {
    WrongPassword,
    WeakPassword,
    Corrupt(String),
}

impl std::fmt::Display for KeyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            KeyError::WrongPassword => write!(f, "wrong_password"),
            KeyError::WeakPassword => write!(f, "weak_password"),
            KeyError::Corrupt(m) => write!(f, "corrupt_key_file: {m}"),
        }
    }
}

fn derive(password: &str, salt: &[u8], p: KdfParams) -> Result<Zeroizing<[u8; 32]>, KeyError> {
    let params = Params::new(p.m_kib, p.t, p.p, Some(32)).map_err(|e| KeyError::Corrupt(e.to_string()))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(password.as_bytes(), salt, out.as_mut())
        .map_err(|e| KeyError::Corrupt(e.to_string()))?;
    Ok(out)
}

fn aad(version: u32, public_key: &[u8]) -> Vec<u8> {
    let mut v = format!("dialog-admin-key-v{version}\n").into_bytes();
    v.extend_from_slice(public_key);
    v
}

/// Generates a fresh Ed25519 key.
pub fn generate() -> SigningKey {
    let mut seed = Zeroizing::new([0u8; 32]);
    rand::rng().fill_bytes(seed.as_mut());
    SigningKey::from_bytes(&seed)
}

pub fn public_key_b64(key: &SigningKey) -> String {
    B64.encode(key.verifying_key().as_bytes())
}

/// Encrypts `key` under `password`.
pub fn seal(key: &SigningKey, password: &str, params: KdfParams) -> Result<KeyFile, KeyError> {
    if password.chars().count() < MIN_PASSWORD_CHARS {
        return Err(KeyError::WeakPassword);
    }
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 12];
    rand::rng().fill_bytes(&mut salt);
    rand::rng().fill_bytes(&mut nonce);
    let dk = derive(password, &salt, params)?;
    let cipher = Aes256Gcm::new_from_slice(dk.as_ref()).map_err(|e| KeyError::Corrupt(e.to_string()))?;
    let public = key.verifying_key().to_bytes();
    let mut secret = key.to_bytes();
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: &secret, aad: &aad(VERSION, &public) })
        .map_err(|_| KeyError::Corrupt("encrypt".into()));
    secret.zeroize();
    Ok(KeyFile {
        version: VERSION,
        kdf: "argon2id".into(),
        kdf_params: params,
        cipher: "aes-256-gcm".into(),
        salt: B64.encode(salt),
        nonce: B64.encode(nonce),
        ciphertext: B64.encode(ct?),
        public_key: B64.encode(public),
    })
}

/// The decoded fields of a key file whose shape is right.
struct Fields {
    salt: Vec<u8>,
    nonce: Vec<u8>,
    ciphertext: Vec<u8>,
    public: Vec<u8>,
}

fn fields(file: &KeyFile) -> Result<Fields, KeyError> {
    if file.version != VERSION || file.kdf != "argon2id" || file.cipher != "aes-256-gcm" {
        return Err(KeyError::Corrupt("unsupported version or algorithm".into()));
    }
    let p = file.kdf_params;
    // Refuse absurd parameters (a tampered file could otherwise make us allocate gigabytes).
    if p.m_kib < 8 || p.m_kib > 1024 * 1024 || p.t == 0 || p.t > 64 || p.p == 0 || p.p > 16 {
        return Err(KeyError::Corrupt("bad kdf parameters".into()));
    }
    let dec = |s: &str| B64.decode(s).map_err(|e| KeyError::Corrupt(e.to_string()));
    let f = Fields { salt: dec(&file.salt)?, nonce: dec(&file.nonce)?, ciphertext: dec(&file.ciphertext)?, public: dec(&file.public_key)? };
    if f.nonce.len() != 12 || f.public.len() != 32 || f.salt.len() < 16 || f.salt.len() > 64 || f.ciphertext.len() != 48 {
        return Err(KeyError::Corrupt("bad field length".into()));
    }
    Ok(f)
}

/// The encrypted key and its server, as one device hands them to another (a QR code).
/// Nothing in it is readable without the password: it is the key file itself.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Transfer {
    /// Format marker and version.
    pub dialog_admin_key: u32,
    pub server: String,
    pub key: KeyFile,
}

pub const TRANSFER_VERSION: u32 = 1;
/// Longest code accepted (a real one is about 400 bytes).
pub const TRANSFER_MAX_BYTES: usize = 2048;

/// Reads a scanned code. The key inside is checked for shape only: the password proves it later.
pub fn parse_transfer(code: &str) -> Result<Transfer, KeyError> {
    if code.len() > TRANSFER_MAX_BYTES {
        return Err(KeyError::Corrupt("too long".into()));
    }
    let t: Transfer = serde_json::from_str(code.trim()).map_err(|e| KeyError::Corrupt(e.to_string()))?;
    if t.dialog_admin_key != TRANSFER_VERSION {
        return Err(KeyError::Corrupt("unsupported transfer version".into()));
    }
    fields(&t.key)?;
    Ok(t)
}

/// Decrypts the key with `password`.
pub fn open(file: &KeyFile, password: &str) -> Result<SigningKey, KeyError> {
    let Fields { salt, nonce, ciphertext: ct, public } = fields(file)?;
    let p = file.kdf_params;
    let dk = derive(password, &salt, p)?;
    let cipher = Aes256Gcm::new_from_slice(dk.as_ref()).map_err(|e| KeyError::Corrupt(e.to_string()))?;
    let secret = Zeroizing::new(
        cipher
            .decrypt(Nonce::from_slice(&nonce), Payload { msg: &ct, aad: &aad(file.version, &public) })
            .map_err(|_| KeyError::WrongPassword)?,
    );
    let bytes: &[u8; 32] = secret.as_slice().try_into().map_err(|_| KeyError::Corrupt("bad secret length".into()))?;
    let key = SigningKey::from_bytes(bytes);
    if key.verifying_key().as_bytes()[..] != public[..] {
        return Err(KeyError::Corrupt("public key mismatch".into()));
    }
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PW: &str = "Correct-Horse-42";

    #[test]
    fn round_trip_with_default_params() {
        let key = generate();
        let file = seal(&key, PW, KdfParams::DEFAULT).unwrap();
        assert_eq!(file.kdf_params, KdfParams { m_kib: 65536, t: 3, p: 1 });
        // Survives JSON serialization.
        let json = serde_json::to_string(&file).unwrap();
        let back: KeyFile = serde_json::from_str(&json).unwrap();
        let opened = open(&back, PW).unwrap();
        assert_eq!(opened.to_bytes(), key.to_bytes());
        assert_eq!(back.public_key, public_key_b64(&key));
    }

    #[test]
    fn wrong_password_rejected() {
        let small = KdfParams { m_kib: 64, t: 1, p: 1 };
        let key = generate();
        let file = seal(&key, PW, small).unwrap();
        assert_eq!(open(&file, "Correct-Horse-43").unwrap_err(), KeyError::WrongPassword);
        assert_eq!(open(&file, "").unwrap_err(), KeyError::WrongPassword);
    }

    #[test]
    fn swapped_public_key_rejected() {
        let small = KdfParams { m_kib: 64, t: 1, p: 1 };
        let mut file = seal(&generate(), PW, small).unwrap();
        file.public_key = public_key_b64(&generate());
        assert!(open(&file, PW).is_err());
    }

    #[test]
    fn short_password_refused() {
        assert_eq!(seal(&generate(), "short", KdfParams::DEFAULT).unwrap_err(), KeyError::WeakPassword);
    }

    #[test]
    fn a_transfer_code_round_trips_and_opens_with_the_password() {
        let small = KdfParams { m_kib: 64, t: 1, p: 1 };
        let key = generate();
        let t = Transfer { dialog_admin_key: TRANSFER_VERSION, server: "https://chat.example".into(), key: seal(&key, PW, small).unwrap() };
        let code = serde_json::to_string(&t).unwrap();
        assert!(code.len() < 600, "fits a QR code: {}", code.len());
        let back = parse_transfer(&code).unwrap();
        assert_eq!(back.server, "https://chat.example");
        assert_eq!(open(&back.key, PW).unwrap().to_bytes(), key.to_bytes());
        assert_eq!(open(&back.key, "Correct-Horse-43").unwrap_err(), KeyError::WrongPassword);
    }

    #[test]
    fn a_wrong_transfer_code_is_refused() {
        let small = KdfParams { m_kib: 64, t: 1, p: 1 };
        let mut t = Transfer { dialog_admin_key: TRANSFER_VERSION, server: String::new(), key: seal(&generate(), PW, small).unwrap() };
        for bad in ["", "chatapp://add?n=1", "{}", "{\"dialog_admin_key\":1}"] {
            assert!(parse_transfer(bad).is_err(), "{bad}");
        }
        t.dialog_admin_key = 2;
        assert!(parse_transfer(&serde_json::to_string(&t).unwrap()).is_err());
        t.dialog_admin_key = TRANSFER_VERSION;
        t.key.ciphertext = B64.encode([0u8; 20]);
        assert!(parse_transfer(&serde_json::to_string(&t).unwrap()).is_err());
        t.key.ciphertext = B64.encode([0u8; 48]);
        t.key.kdf_params.m_kib = u32::MAX;
        assert!(parse_transfer(&serde_json::to_string(&t).unwrap()).is_err());
        assert!(parse_transfer(&"x".repeat(TRANSFER_MAX_BYTES + 1)).is_err());
    }

    #[test]
    fn absurd_params_refused() {
        let small = KdfParams { m_kib: 64, t: 1, p: 1 };
        let mut file = seal(&generate(), PW, small).unwrap();
        file.kdf_params.m_kib = u32::MAX;
        assert!(matches!(open(&file, PW), Err(KeyError::Corrupt(_))));
    }
}
