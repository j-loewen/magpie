//! The address of the Magpie server: reading what the user typed and checking who answers there.
//! The Android app does the same (Server.kt); both are tested with clients/address-cases.json.

use std::{pin::pin, time::Duration};

use serde::Deserialize;
use url::Url;

/// Why an address can't be used. The names are keys of TEXT.errors in clients/connect/connect.js.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AddressError {
    Invalid,
    Unreachable,
    Certificate,
    NotMagpie,
}

impl AddressError {
    pub fn code(self) -> &'static str {
        match self {
            Self::Invalid => "invalid",
            Self::Unreachable => "unreachable",
            Self::Certificate => "certificate",
            Self::NotMagpie => "not_magpie",
        }
    }
}

/// Scheme, host and port of an address, e.g. `http://192.168.1.5:8085`.
fn origin(address: &str) -> Option<String> {
    let url = Url::parse(address).ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(str::is_empty) {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

/// The servers to try for what the user typed. Without a scheme: HTTPS first, then HTTP.
pub fn candidates(input: &str) -> Option<Vec<String>> {
    let input = input.trim();
    if input.is_empty() {
        return None;
    }
    if input.contains("://") {
        return Some(vec![origin(input)?]);
    }
    Some(vec![origin(&format!("https://{input}"))?, origin(&format!("http://{input}"))?])
}

/// Finds the Magpie server for what the user typed. Returns its final address, after redirects.
/// `timeout` is for servers that don't react at all; see `first_response`.
pub async fn find(input: &str, timeout: Duration) -> Result<String, AddressError> {
    let mut error = AddressError::Unreachable;
    for candidate in candidates(input).ok_or(AddressError::Invalid)? {
        match check(&candidate, timeout).await {
            Ok(server) => return Ok(server),
            // Of several errors, keep the one that says most.
            Err(e) if error == AddressError::Unreachable || e == AddressError::Certificate => error = e,
            Err(_) => {}
        }
    }
    Err(error)
}

#[derive(Deserialize)]
struct Health {
    ok: bool,
    app: Option<String>,
}

async fn check(server: &str, timeout: Duration) -> Result<String, AddressError> {
    let client = reqwest::Client::builder().timeout(SLOW_TIMEOUT).build().map_err(|_| AddressError::Unreachable)?;
    let response = first_response(&client, server, timeout).await?;
    let server = response.url().origin().ascii_serialization();
    let body = response.text().await.map_err(connection_error)?;
    let health: Health = serde_json::from_str(&body).map_err(|_| AddressError::NotMagpie)?;
    if health.ok && health.app.as_deref() == Some("magpie") {
        Ok(server)
    } else {
        Err(AddressError::NotMagpie)
    }
}

/// Windows can take 15 seconds to find out that it doesn't know a certificate's issuer.
const SLOW_TIMEOUT: Duration = Duration::from_secs(30);

/// Asks for the health check. After `timeout`, goes on waiting only if the server at least accepts
/// connections: an address where nothing answers shouldn't keep the user waiting.
async fn first_response(client: &reqwest::Client, server: &str, timeout: Duration) -> Result<reqwest::Response, AddressError> {
    let accepts = tokio::spawn(accepts_connections(server.to_owned()));
    let mut request = pin!(client.get(format!("{server}/api/health")).send());
    let result = match tokio::time::timeout(timeout, &mut request).await {
        Ok(result) => result,
        Err(_) if accepts.is_finished() && accepts.await.unwrap_or(false) => request.await,
        Err(_) => return Err(AddressError::Unreachable),
    };
    result.map_err(connection_error)
}

async fn accepts_connections(server: String) -> bool {
    let Ok(url) = Url::parse(&server) else { return false };
    let (Some(host), Some(port)) = (url.host_str(), url.port_or_known_default()) else { return false };
    tokio::net::TcpStream::connect((host.trim_matches(['[', ']']), port)).await.is_ok()
}

/// Tells an untrusted certificate from a server that doesn't answer. Goes by Windows' error codes,
/// because its messages are in the user's language. native-tls doesn't hand out the code, but
/// prints it in its debug text.
fn connection_error(error: reqwest::Error) -> AddressError {
    const CERTIFICATE_ERRORS: [u32; 7] = [
        0x800B_0101, // CERT_E_EXPIRED
        0x800B_0109, // CERT_E_UNTRUSTEDROOT
        0x800B_010A, // CERT_E_CHAINING
        0x800B_010F, // CERT_E_CN_NO_MATCH
        0x8009_0322, // SEC_E_WRONG_PRINCIPAL
        0x8009_0325, // SEC_E_UNTRUSTED_ROOT
        0x8009_0328, // SEC_E_CERT_EXPIRED
    ];
    let text = format!("{error:?}");
    if CERTIFICATE_ERRORS.iter().any(|&code| text.contains(&format!("code: {}", code as i32))) {
        AddressError::Certificate
    } else {
        AddressError::Unreachable
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[derive(Deserialize)]
    struct Case {
        input: String,
        r#try: Option<Vec<String>>,
    }

    #[test]
    fn reads_addresses() {
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../../address-cases.json")).unwrap();
        for case in cases {
            assert_eq!(candidates(&case.input), case.r#try, "{:?}", case.input);
        }
    }

    /// A web server answering `(path, status line, body)`; everything else is 404.
    async fn serve(answers: Vec<(&'static str, String, String)>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let mut buffer = [0; 2048];
                let n = stream.read(&mut buffer).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..n]).into_owned();
                let path = request.split(' ').nth(1).unwrap_or("");
                let (head, body) = answers
                    .iter()
                    .find(|(p, _, _)| *p == path)
                    .map_or(("404 Not Found".into(), String::new()), |(_, h, b)| (h.clone(), b.clone()));
                let reply = format!("HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = stream.write_all(reply.as_bytes()).await;
            }
        });
        format!("http://{address}")
    }

    const SOON: Duration = Duration::from_secs(5);
    fn ok(path: &'static str, body: &str) -> (&'static str, String, String) {
        (path, "200 OK".into(), body.into())
    }

    #[tokio::test]
    async fn recognizes_magpie() {
        let server = serve(vec![ok("/api/health", r#"{"ok":true,"app":"magpie"}"#)]).await;
        assert_eq!(find(&format!("{server}/search"), SOON).await, Ok(server.clone()));
        // Without a scheme: HTTPS fails there, HTTP works.
        assert_eq!(find(server.trim_start_matches("http://"), SOON).await, Ok(server));
    }

    #[tokio::test]
    async fn refuses_other_apps() {
        // The second one: Magpie up to 0.5, which the apps don't support.
        for body in [r#"{"ok":true,"app":"siduri"}"#, r#"{"ok":true}"#] {
            let server = serve(vec![ok("/api/health", body)]).await;
            assert_eq!(find(&server, SOON).await, Err(AddressError::NotMagpie));
        }
    }

    #[tokio::test]
    async fn follows_redirects_to_the_final_address() {
        let server = serve(vec![ok("/api/health", r#"{"ok":true,"app":"magpie"}"#)]).await;
        let old = serve(vec![("/api/health", format!("301 Moved Permanently\r\nLocation: {server}/api/health"), String::new())]).await;
        assert_eq!(find(&old, SOON).await, Ok(server));
    }

    #[tokio::test]
    async fn waits_for_slow_servers_but_not_for_silent_ones() {
        let slow = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let server = format!("http://{}", slow.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = slow.accept().await {
                tokio::spawn(async move {
                    let _ = stream.read(&mut [0; 2048]).await;
                    tokio::time::sleep(Duration::from_millis(600)).await;
                    let body = r#"{"ok":true,"app":"magpie"}"#;
                    let reply = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                    let _ = stream.write_all(reply.as_bytes()).await;
                });
            }
        });
        let short = Duration::from_millis(200);
        assert_eq!(find(&server, short).await, Ok(server));
        // An address reserved for documentation: packets to it get no answer.
        let start = std::time::Instant::now();
        assert_eq!(find("http://192.0.2.1", short).await, Err(AddressError::Unreachable));
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[tokio::test]
    async fn reports_what_is_wrong() {
        let other = serve(vec![ok("/api/health", "<html>hello</html>")]).await;
        assert_eq!(find(&other, SOON).await, Err(AddressError::NotMagpie));
        assert_eq!(find("my notes", SOON).await, Err(AddressError::Invalid));
        // Nothing listens on port 1.
        assert_eq!(find("http://127.0.0.1:1", SOON).await, Err(AddressError::Unreachable));
    }
}
