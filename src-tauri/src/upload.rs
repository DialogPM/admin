//! The video of a notice on its way to the server. It may be hundreds of megabytes, so it is
//! never whole in memory: the panel hands over the picked file in pieces, which are hashed and
//! written to a file next to the app's data ([`Staged`]); from there it is sent as it is read.

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use ed25519_dalek::SigningKey;
use sha2::{Digest, Sha256};

use crate::signing;

const FILE_NAME: &str = "notice-upload.tmp";
const PIECE: usize = 256 * 1024;
/// Path of the upload; the sha256 of the file follows.
const MEDIA_PATH: &str = "/v1/admin/notices/media/";

/// The picked file, copied so far. The copy goes away with it.
pub struct Staged {
    path: PathBuf,
    file: File,
    hash: Sha256,
    size: u64,
}

impl Drop for Staged {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Removes what a run that was killed left behind.
pub fn clean(dir: &Path) {
    let _ = std::fs::remove_file(dir.join(FILE_NAME));
}

impl Staged {
    pub fn begin(dir: &Path) -> std::io::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let path = dir.join(FILE_NAME);
        Ok(Self { file: File::create(&path)?, path, hash: Sha256::new(), size: 0 })
    }

    pub fn write(&mut self, data: &[u8]) -> std::io::Result<()> {
        self.file.write_all(data)?;
        self.hash.update(data);
        self.size += data.len() as u64;
        Ok(())
    }

    pub fn media(&self) -> signing::Media {
        signing::Media { sha256: hex::encode(self.hash.clone().finalize()), size: self.size, mime: signing::MEDIA_MIME.into() }
    }

    /// Sends the file; `progress` is told the bytes sent so far.
    pub async fn send(&self, http: &reqwest::Client, base: &str, key: &SigningKey, device: &str, for_server: bool, progress: impl Fn(u64) + Send + Sync + 'static) -> Result<reqwest::Response, String> {
        let media = self.media();
        let url = url::Url::parse(&format!("{base}{MEDIA_PATH}{}", media.sha256)).map_err(|_| "invalid_path")?;
        // The server verifies the signature over the hash before it reads the file.
        // (`for_server`: the server takes signatures that name it, signing.rs.)
        let h = if for_server { signing::sign_hash_for(key, "PUT", &url, &media.sha256) } else { signing::sign_hash(key, "PUT", url.path(), &media.sha256) };
        let file = File::open(&self.path).map_err(|e| format!("io: {e}"))?;
        let body = futures_util::stream::try_unfold((file, 0u64), move |(mut file, sent)| {
            let mut buf = vec![0u8; PIECE];
            let read = file.read(&mut buf);
            if let Ok(n) = read {
                progress(sent + n as u64);
            }
            async move {
                let n = read?;
                buf.truncate(n);
                Ok::<_, std::io::Error>((n > 0).then_some((buf, (file, sent + n as u64))))
            }
        });
        let put = if for_server { http.put(url).header(signing::VERSION_HEADER.0, signing::VERSION_HEADER.1) } else { http.put(url) };
        put.header("X-Admin-Key", h.key)
            .header("X-Admin-Timestamp", h.timestamp)
            .header("X-Admin-Nonce", h.nonce)
            .header("X-Admin-Signature", h.signature)
            .header(crate::DEVICE_HEADER, device)
            .header("Accept", "application/json")
            .header("Content-Type", media.mime)
            // The server wants to know the size before the first byte.
            .header("Content-Length", media.size)
            // As long as the server waits: five minutes and 64 KiB/s.
            .timeout(Duration::from_secs(300 + media.size / (64 << 10)))
            .body(reqwest::Body::wrap_stream(body))
            .send()
            .await
            .map_err(|e| if e.is_timeout() { "network: timeout".to_string() } else if e.is_connect() { "network: connect".to_string() } else { format!("network: {e}") })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn a_staged_file_is_sent_with_its_length_and_hash() {
        let dir = std::env::temp_dir().join(format!("dialog-admin-upload-{}", std::process::id()));
        let mut staged = Staged::begin(&dir).unwrap();
        let file: Vec<u8> = (0..700_000u32).map(|i| (i % 251) as u8).collect();
        for piece in file.chunks(300_000) {
            staged.write(piece).unwrap();
        }
        let media = staged.media();
        assert_eq!((media.size, media.sha256.as_str()), (700_000, hex::encode(Sha256::digest(&file)).as_str()));

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut c, _) = listener.accept().unwrap();
            let (mut got, mut buf) = (Vec::new(), [0u8; 65536]);
            let head_end = loop {
                let n = c.read(&mut buf).unwrap();
                got.extend_from_slice(&buf[..n]);
                if let Some(i) = got.windows(4).position(|w| w == b"\r\n\r\n") {
                    break i + 4;
                }
            };
            while got.len() < head_end + 700_000 {
                let n = c.read(&mut buf).unwrap();
                assert!(n > 0);
                got.extend_from_slice(&buf[..n]);
            }
            c.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}").unwrap();
            (String::from_utf8(got[..head_end].to_vec()).unwrap().to_lowercase(), got[head_end..].to_vec())
        });
        let seen = Arc::new(Mutex::new(Vec::new()));
        let seen2 = seen.clone();
        let key = SigningKey::from_bytes(&[5u8; 32]);
        let r = tauri::async_runtime::block_on(staged.send(&reqwest::Client::new(), &base, &key, "0123456789abcdef", false, move |n| seen2.lock().unwrap().push(n))).unwrap();
        assert_eq!(r.status(), 200);
        let (head, body) = server.join().unwrap();
        assert!(head.starts_with(&format!("put /v1/admin/notices/media/{} http/1.1", media.sha256)));
        assert!(head.contains("content-length: 700000\r\n") && !head.contains("transfer-encoding"), "{head}");
        assert!(body == file);
        let seen = seen.lock().unwrap();
        assert!(seen.is_sorted() && seen.last() == Some(&700_000));

        drop(staged);
        assert!(!dir.join(FILE_NAME).exists(), "the copy goes away");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
