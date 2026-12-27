//! Request signing for the admin API (docs/ADMIN-API.md).
//!
//! The signed message is the UTF-8 string
//! `"dialog-admin-v1\n" + METHOD + "\n" + PATH_WITH_QUERY + "\n" + TIMESTAMP + "\n" + NONCE + "\n" + hex(sha256(body))`
//! and is sent with the headers `X-Admin-Key`, `X-Admin-Timestamp`, `X-Admin-Nonce` and
//! `X-Admin-Signature` (base64, standard alphabet, padded).
//!
//! `sign_for` and `sign_hash_for` name the server the request is for too, so that another server
//! that trusts the same key does not accept it:
//! `"dialog-admin-v2\n" + ORIGIN + "\n" + METHOD + "\n" + ...` as above, sent with
//! `X-Admin-Signature-Version: 2`. Only for a server that announces `admin_signature_version: 2`
//! in `GET /v1/info`: the others refuse it.

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use rand::Rng;
use sha2::{Digest, Sha256};

pub const DOMAIN: &str = "dialog-admin-v1";
pub const NONCE_LEN: usize = 24;
const NONCE_ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/// Headers of one signed request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedHeaders {
    pub key: String,
    pub timestamp: String,
    pub nonce: String,
    pub signature: String,
}

/// The exact string that is signed.
pub fn canonical_string(method: &str, path_with_query: &str, timestamp_ms: u64, nonce: &str, body: &[u8]) -> String {
    canonical_of_hash(method, path_with_query, timestamp_ms, nonce, &hex::encode(Sha256::digest(body)))
}

fn canonical_of_hash(method: &str, path_with_query: &str, timestamp_ms: u64, nonce: &str, body_hash: &str) -> String {
    format!("{DOMAIN}\n{}\n{path_with_query}\n{timestamp_ms}\n{nonce}\n{body_hash}", method.to_ascii_uppercase())
}

/// A random 24-character nonce from `[A-Za-z0-9_-]`.
pub fn random_nonce() -> String {
    let mut rng = rand::rng();
    (0..NONCE_LEN).map(|_| NONCE_ALPHABET[rng.random_range(0..NONCE_ALPHABET.len())] as char).collect()
}

/// Signs a request with explicit timestamp and nonce (deterministic: used by tests).
pub fn sign_with(key: &SigningKey, method: &str, path_with_query: &str, timestamp_ms: u64, nonce: &str, body: &[u8]) -> SignedHeaders {
    headers(key, canonical_string(method, path_with_query, timestamp_ms, nonce, body), timestamp_ms, nonce)
}

fn headers(key: &SigningKey, msg: String, timestamp_ms: u64, nonce: &str) -> SignedHeaders {
    let sig = key.sign(msg.as_bytes());
    SignedHeaders {
        key: B64.encode(key.verifying_key().as_bytes()),
        timestamp: timestamp_ms.to_string(),
        nonce: nonce.to_string(),
        signature: B64.encode(sig.to_bytes()),
    }
}

pub const DOMAIN_V2: &str = "dialog-admin-v2";
/// The header that goes with the signatures of `sign_for` and `sign_hash_for`, and its value.
pub const VERSION_HEADER: (&str, &str) = ("X-Admin-Signature-Version", "2");

/// The string of version 2: that of version 1 with its context replaced and the origin after it.
fn for_origin(v1: &str, url: &url::Url) -> String {
    let fields = v1.strip_prefix(DOMAIN).expect("begins with its context");
    format!("{DOMAIN_V2}\n{}{fields}", url.origin().ascii_serialization())
}

/// Signs a request to `url` now, for that server only. The path and query are those of `url`.
pub fn sign_for(key: &SigningKey, method: &str, url: &url::Url, body: &[u8]) -> SignedHeaders {
    sign_hash_for(key, method, url, &hex::encode(Sha256::digest(body)))
}

/// `sign_for` for a body too large to have in memory, by its sha256 (lower case hex).
pub fn sign_hash_for(key: &SigningKey, method: &str, url: &url::Url, body_hash: &str) -> SignedHeaders {
    sign_hash_for_with(key, method, url, now_ms(), &random_nonce(), body_hash)
}

fn sign_hash_for_with(key: &SigningKey, method: &str, url: &url::Url, timestamp_ms: u64, nonce: &str, body_hash: &str) -> SignedHeaders {
    let target = match url.query() {
        Some(q) => format!("{}?{q}", url.path()),
        None => url.path().to_string(),
    };
    headers(key, for_origin(&canonical_of_hash(method, &target, timestamp_ms, nonce, body_hash), url), timestamp_ms, nonce)
}

/// Signs a request now, with a fresh nonce.
pub fn sign(key: &SigningKey, method: &str, path_with_query: &str, body: &[u8]) -> SignedHeaders {
    sign_with(key, method, path_with_query, now_ms(), &random_nonce(), body)
}

/// `sign` for a body too large to have in memory, by its sha256 (lower case hex).
pub fn sign_hash(key: &SigningKey, method: &str, path_with_query: &str, body_hash: &str) -> SignedHeaders {
    let (now, nonce) = (now_ms(), random_nonce());
    headers(key, canonical_of_hash(method, path_with_query, now, &nonce, body_hash), now, &nonce)
}

// --- operator statements -------------------------------------------------------------------
//
// What the apps verify: the badge of an official account and notices from the operator
// (server-rs/src/operator.rs has the formats). They are built here from their fields, never
// signed as free text handed over by the panel: a string of the panel's choosing could be an
// admin request.

pub const BADGE_CONTEXT: &str = "dialog-operator-badge-v1";
pub const NOTICE_CONTEXT: &str = "dialog-operator-notice-v1";
pub const NOTICE_MEDIA_CONTEXT: &str = "dialog-operator-notice-media-v1";
pub const MEDIA_MIME: &str = "video/mp4";

/// A signed statement: the time put into it, the signing key and the signature (base64).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Statement {
    pub time: u64,
    pub key: String,
    pub signature: String,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// No line breaks or other control characters: a field must not be able to start another.
fn one_line(s: &str) -> bool {
    !s.is_empty() && !s.chars().any(char::is_control)
}

fn statement(key: &SigningKey, time: u64, message: String) -> Statement {
    Statement { time, key: B64.encode(key.verifying_key().as_bytes()), signature: B64.encode(key.sign(message.as_bytes()).to_bytes()) }
}

pub fn badge_string(account_id: &str, identity_key: &str, issued_at: u64, label: &str) -> String {
    format!("{BADGE_CONTEXT}\n{account_id}\n{identity_key}\n{issued_at}\n{label}")
}

pub fn notice_string(target: &str, created_at: u64, title: &str, body: &str) -> String {
    format!("{NOTICE_CONTEXT}\n{target}\n{created_at}\n{}\n{}", hex::encode(Sha256::digest(title.as_bytes())), hex::encode(Sha256::digest(body.as_bytes())))
}

/// The file of a notice, as the statement about it names it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Media {
    /// Lower case hex.
    pub sha256: String,
    pub size: u64,
    pub mime: String,
}

pub fn notice_media_string(target: &str, created_at: u64, title: &str, body: &str, m: &Media) -> String {
    let fields = notice_string(target, created_at, title, body);
    let fields = fields.strip_prefix(NOTICE_CONTEXT).expect("begins with its context");
    format!("{NOTICE_MEDIA_CONTEXT}{fields}\n{}\n{}\n{}", m.sha256, m.size, m.mime)
}

/// "This file belongs to that notice": `notice` is the statement of [`sign_notice`] over the same
/// target and text. Returns the signature (base64).
pub fn sign_notice_media(key: &SigningKey, target: &str, title: &str, body: &str, notice: &Statement, m: &Media) -> Result<String, String> {
    let hash_ok = m.sha256.len() == 64 && m.sha256.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    if !hash_ok || m.size == 0 || m.mime != MEDIA_MIME {
        return Err("invalid_media".into());
    }
    Ok(statement(key, notice.time, notice_media_string(target, notice.time, title, body, m)).signature)
}

/// "This account, with this identity key, is official under this label."
pub fn sign_badge(key: &SigningKey, account_id: &str, identity_key: &str, label: &str) -> Result<Statement, String> {
    let id_ok = account_id.len() == 36 && account_id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-');
    let key_ok = B64.decode(identity_key).is_ok_and(|k| !k.is_empty());
    if !id_ok || !key_ok || !one_line(label) || label.trim() != label || label.chars().count() > 40 {
        return Err("invalid_statement".into());
    }
    let time = now_ms();
    Ok(statement(key, time, badge_string(account_id, identity_key, time, label)))
}

/// A notice for one account (its id) or for everyone (`*`).
pub fn sign_notice(key: &SigningKey, target: &str, title: &str, body: &str) -> Result<Statement, String> {
    let target_ok = target == "*" || (target.len() == 36 && target.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'));
    let body_ok = !body.is_empty() && body.trim() == body && !body.chars().any(|c| c.is_control() && c != '\n') && body.chars().count() <= 2000;
    if !target_ok || !one_line(title) || title.trim() != title || title.chars().count() > 120 || !body_ok {
        return Err("invalid_statement".into());
    }
    let time = now_ms();
    Ok(statement(key, time, notice_string(target, time, title, body)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signature, Verifier};

    #[test]
    fn operator_statements_match_the_server_format() {
        // The same strings as server-rs/src/operator.rs `the_signed_strings_are_fixed`.
        assert_eq!(
            badge_string("0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11", "BQEC", 1790000000000, "Dialog Support"),
            "dialog-operator-badge-v1\n0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11\nBQEC\n1790000000000\nDialog Support"
        );
        assert_eq!(
            notice_string("*", 1790000000000, "Hi", "there"),
            "dialog-operator-notice-v1\n*\n1790000000000\n3639efcd08abb273b1619e82e78c29a7df02c1051b1820e99fc395dcaa3326b8\ne244f187f696561d5fd7e00f618e7ba641dc52e3c137380f6fa23a854b773aac"
        );
        let key = test_key();
        let s = sign_badge(&key, "0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11", "BQEC", "Dialog Support").unwrap();
        let sig = Signature::from_slice(&B64.decode(&s.signature).unwrap()).unwrap();
        let msg = badge_string("0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11", "BQEC", s.time, "Dialog Support");
        assert!(key.verifying_key().verify(msg.as_bytes(), &sig).is_ok());
        let n = sign_notice(&key, "*", "Maintenance", "Tonight.\nSorry.").unwrap();
        let sig = Signature::from_slice(&B64.decode(&n.signature).unwrap()).unwrap();
        assert!(key.verifying_key().verify(notice_string("*", n.time, "Maintenance", "Tonight.\nSorry.").as_bytes(), &sig).is_ok());
    }

    #[test]
    fn the_statement_about_a_video_matches_the_server_format() {
        // The same string as server-rs/src/operator.rs.
        let m = Media { sha256: "ab".repeat(32), size: 734003, mime: MEDIA_MIME.into() };
        assert_eq!(
            notice_media_string("*", 1790000000000, "Hi", "there", &m),
            format!("dialog-operator-notice-media-v1\n*\n1790000000000\n3639efcd08abb273b1619e82e78c29a7df02c1051b1820e99fc395dcaa3326b8\ne244f187f696561d5fd7e00f618e7ba641dc52e3c137380f6fa23a854b773aac\n{}\n734003\nvideo/mp4", "ab".repeat(32))
        );
        let key = test_key();
        let n = sign_notice(&key, "*", "Hi", "there").unwrap();
        let sig = Signature::from_slice(&B64.decode(sign_notice_media(&key, "*", "Hi", "there", &n, &m).unwrap()).unwrap()).unwrap();
        assert!(key.verifying_key().verify(notice_media_string("*", n.time, "Hi", "there", &m).as_bytes(), &sig).is_ok());
        for bad in [
            Media { sha256: "AB".repeat(32), ..m.clone() },
            Media { sha256: String::new(), ..m.clone() },
            Media { size: 0, ..m.clone() },
            Media { mime: "video/mp4\nx".into(), ..m.clone() },
        ] {
            assert!(sign_notice_media(&key, "*", "Hi", "there", &n, &bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn signing_a_hash_is_signing_the_body() {
        let key = test_key();
        let h = sign_hash(&key, "PUT", "/v1/admin/notices/media/x", &hex::encode(Sha256::digest(b"file")));
        assert_eq!(h, sign_with(&key, "PUT", "/v1/admin/notices/media/x", h.timestamp.parse().unwrap(), &h.nonce, b"file"));
    }

    /// The same signature as server-rs/src/admin/auth.rs `a_request_for_one_server_is_not_taken_by_another`.
    #[test]
    fn a_request_names_its_server() {
        let key = test_key();
        let empty = hex::encode(Sha256::digest(b""));
        let sig = |url: &str| sign_hash_for_with(&key, "GET", &url::Url::parse(url).unwrap(), 1_790_000_000_000, "0123456789abcdef", &empty).signature;
        assert_eq!(sig("https://chat.example.com/v1/admin/overview"), "fnrmJMUfINpuXbvbYkjucDu1xPoe95jZHC0DB9N3XtdVPbatiyArH+LEnoTiWgsG0ULsIq9ORRGTq4702sRYDw==");
        // The same address in other spellings, and other servers.
        assert_eq!(sig("https://CHAT.example.com:443/v1/admin/overview"), sig("https://chat.example.com/v1/admin/overview"));
        assert_ne!(sig("https://other.example.com/v1/admin/overview"), sig("https://chat.example.com/v1/admin/overview"));
        assert_ne!(sig("https://chat.example.com:8443/v1/admin/overview"), sig("https://chat.example.com/v1/admin/overview"));
        let url = url::Url::parse("https://chat.example.com/v1/admin/accounts?query=a%20b").unwrap();
        let h = sign_for(&key, "get", &url, b"");
        assert_eq!(h, sign_hash_for_with(&key, "GET", &url, h.timestamp.parse().unwrap(), &h.nonce, &empty));
    }

    #[test]
    fn statements_cannot_smuggle_another_message() {
        let key = test_key();
        // A label or title with a line break could continue as other fields; an admin request
        // has another context and is never produced by these functions.
        assert!(sign_badge(&key, "0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11", "BQEC", "Support\nextra").is_err());
        assert!(sign_badge(&key, "not-an-account", "BQEC", "Support").is_err());
        assert!(sign_badge(&key, "0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11", "not base64!", "Support").is_err());
        assert!(sign_badge(&key, "0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11", "BQEC", " padded").is_err());
        assert!(sign_notice(&key, "everyone", "Hi", "there").is_err());
        assert!(sign_notice(&key, "*", "Hi\nthere", "x").is_err());
        assert!(sign_notice(&key, "*", "Hi", "").is_err());
        assert!(!badge_string("a", "b", 1, "c").starts_with(DOMAIN));
    }

    /// Deterministic test key: the 32-byte seed 0x00, 0x01, ..., 0x1f.
    fn test_key() -> SigningKey {
        let mut seed = [0u8; 32];
        for (i, b) in seed.iter_mut().enumerate() {
            *b = i as u8;
        }
        SigningKey::from_bytes(&seed)
    }

    #[test]
    fn canonical_string_empty_body() {
        let s = canonical_string("get", "/v1/admin/accounts?query=abc&limit=20", 1_700_000_000_000, "AbCdEfGhIjKlMnOpQrStUv_-", b"");
        assert_eq!(
            s,
            "dialog-admin-v1\nGET\n/v1/admin/accounts?query=abc&limit=20\n1700000000000\nAbCdEfGhIjKlMnOpQrStUv_-\n\
             e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn canonical_string_with_body() {
        let body = br#"{"reason":"spam"}"#;
        let s = canonical_string("POST", "/v1/admin/accounts/abc/ban", 1, "n", body);
        let expected_hash = hex::encode(Sha256::digest(body));
        assert!(s.ends_with(&format!("\n{expected_hash}")));
        assert!(s.starts_with("dialog-admin-v1\nPOST\n/v1/admin/accounts/abc/ban\n1\nn\n"));
    }

    #[test]
    fn signature_verifies_and_is_deterministic() {
        let key = test_key();
        let h = sign_with(&key, "GET", "/v1/admin/overview", 1_700_000_000_000, "AAAAAAAAAAAAAAAAAAAAAAAA", b"");
        assert_eq!(h.key, "A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=");
        assert_eq!(h.timestamp, "1700000000000");
        let h2 = sign_with(&key, "GET", "/v1/admin/overview", 1_700_000_000_000, "AAAAAAAAAAAAAAAAAAAAAAAA", b"");
        assert_eq!(h, h2);
        let sig_bytes: [u8; 64] = B64.decode(&h.signature).unwrap().try_into().unwrap();
        let msg = canonical_string("GET", "/v1/admin/overview", 1_700_000_000_000, "AAAAAAAAAAAAAAAAAAAAAAAA", b"");
        key.verifying_key().verify(msg.as_bytes(), &Signature::from_bytes(&sig_bytes)).unwrap();
        // Any change to the signed fields breaks the signature.
        let other = canonical_string("GET", "/v1/admin/overview?x=1", 1_700_000_000_000, "AAAAAAAAAAAAAAAAAAAAAAAA", b"");
        assert!(key.verifying_key().verify(other.as_bytes(), &Signature::from_bytes(&sig_bytes)).is_err());
        assert_eq!(h.signature, TEST_VECTOR_SIGNATURE);
    }

    /// Own deterministic vector (seed 00..1f, GET /v1/admin/overview, ts 1700000000000,
    /// nonce 24 x 'A', empty body). Ed25519 signatures are deterministic; cross-checked with
    /// Python `cryptography` (Ed25519PrivateKey.from_private_bytes(bytes(range(32)))).
    const TEST_VECTOR_SIGNATURE: &str =
        "Z8uebpJXFDc6BIbmkhcB8ts7BMekmOHzuMFgIdpVWXY+a/mkIgyVrcMppJFZE12AJr6BGveFimACXxCmAleRBQ==";

    #[test]
    fn nonce_shape() {
        for _ in 0..50 {
            let n = random_nonce();
            assert_eq!(n.len(), NONCE_LEN);
            assert!(n.bytes().all(|b| NONCE_ALPHABET.contains(&b)));
        }
        assert_ne!(random_nonce(), random_nonce());
    }

    /// The worked example of docs/ADMIN-API.md (computed by the server's own signer): the
    /// client must produce byte-identical signatures.
    #[test]
    fn matches_the_server_worked_example() {
        use base64::Engine as _;
        let seed: [u8; 32] = core::array::from_fn(|i| i as u8);
        let key = SigningKey::from_bytes(&seed);
        let b64 = base64::engine::general_purpose::STANDARD;
        assert_eq!(b64.encode(key.verifying_key().to_bytes()), "A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=");
        let get = sign_with(&key, "GET", "/v1/admin/accounts?query=abc&limit=20", 1_790_000_000_000, "0123456789abcdef", b"");
        assert_eq!(get.signature, "Lv+e12xoXB4MjXPbKaOBr/E00DxX1wtfNT5IjT/imxwzYfbeOCLrmJ3wAb1a8WPqGW85ALlOMERdy1wjFvXvBA==");
        let post = sign_with(
            &key,
            "POST",
            "/v1/admin/accounts/0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11/ban",
            1_790_000_000_000,
            "nonce_example_0002",
            br#"{"reason":"spam"}"#,
        );
        assert_eq!(post.signature, "jvGyG9VLxrl9DqRfX5DsCdJb65YP73+z9YH2T/56l+uui8P46e/Umvb/YeHTPe16Zm8UjWtQK6fjEFCpjZkxBg==");
    }
}
