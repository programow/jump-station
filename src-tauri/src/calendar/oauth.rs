use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::{
    digest,
    rand::{SecureRandom, SystemRandom},
};
use serde::Deserialize;
use std::time::Duration;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
};
use url::Url;

const SCOPES: &str = "https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly";

#[derive(Deserialize)]
pub(super) struct Client {
    client_id: String,
    client_secret: String,
}

#[derive(Deserialize)]
pub(super) struct Tokens {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: u64,
    scope: Option<String>,
}

impl Client {
    pub(super) fn load() -> Result<Self, String> {
        serde_json::from_slice(include_bytes!(concat!(env!("OUT_DIR"), "/google-desktop-client.json")))
            .map_err(|_| "This development build does not have a Google desktop OAuth client. See docs/google-calendar.md.".to_string())
    }

    fn sign_in_url(&self, redirect: &str, state: &str, verifier: &str, email: Option<&str>) -> Url {
        let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
        url.query_pairs_mut().extend_pairs([
            ("client_id", self.client_id.as_str()),
            ("response_type", "code"),
            ("scope", SCOPES),
            ("access_type", "offline"),
            (
                "prompt",
                if email.is_some() {
                    "consent"
                } else {
                    "select_account consent"
                },
            ),
            ("redirect_uri", redirect),
            ("state", state),
            ("code_challenge_method", "S256"),
            ("code_challenge", &challenge(verifier)),
        ]);
        if let Some(hint) = email {
            url.query_pairs_mut().append_pair("login_hint", hint);
        }
        url
    }

    pub(super) async fn authorize(
        &self,
        http: &reqwest::Client,
        email: Option<&str>,
    ) -> Result<Tokens, String> {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|_| "Could not open the local Google sign-in callback.")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Could not read the sign-in callback address.")?;
        let redirect = format!("http://{address}/");
        let state = random_secret()?;
        let verifier = random_secret()?;
        let url = self.sign_in_url(&redirect, &state, &verifier, email);
        super::open_calendar_url(url.to_string())
            .map_err(|_| "Could not open the browser for Google sign-in.")?;
        let code = timeout(
            Duration::from_secs(300),
            wait_for_callback(listener, &state),
        )
        .await
        .map_err(|_| "Google sign-in timed out. Connect the account again.")??;
        let tokens = self
            .exchange(
                http,
                &[
                    ("grant_type", "authorization_code"),
                    ("code", &code),
                    ("code_verifier", &verifier),
                    ("redirect_uri", &redirect),
                ],
            )
            .await?;
        if let Some(granted) = &tokens.scope {
            if !SCOPES
                .split_whitespace()
                .all(|required| granted.split_whitespace().any(|scope| scope == required))
            {
                return Err(
                    "Connect the account again and allow both Google Calendar permissions.".into(),
                );
            }
        }
        Ok(tokens)
    }

    pub(super) async fn refresh(
        &self,
        http: &reqwest::Client,
        token: &str,
    ) -> Result<Tokens, String> {
        self.exchange(
            http,
            &[("grant_type", "refresh_token"), ("refresh_token", token)],
        )
        .await
    }

    async fn exchange(
        &self,
        http: &reqwest::Client,
        fields: &[(&str, &str)],
    ) -> Result<Tokens, String> {
        let mut fields = fields.to_vec();
        fields.extend([
            ("client_id", self.client_id.as_str()),
            ("client_secret", self.client_secret.as_str()),
        ]);
        let response = http
            .post("https://oauth2.googleapis.com/token")
            .form(&fields)
            .send()
            .await
            .map_err(|_| "Could not reach Google to authorize Calendar. Try again.")?;
        if !response.status().is_success() {
            #[derive(Deserialize)]
            struct Failure {
                error: String,
            }
            let error = response.json::<Failure>().await.ok().map(|body| body.error);
            return Err(match error.as_deref() {
                Some("invalid_grant") => {
                    "Google Calendar authorization expired. Connect this account again."
                }
                Some("invalid_client") => "Google rejected Jump Station's OAuth desktop client.",
                _ => "Google could not authorize Calendar. Try again.",
            }
            .into());
        }
        response
            .json()
            .await
            .map_err(|_| "Google returned an incomplete authorization response.".into())
    }
}

pub(super) fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not initialize the Google Calendar connection.".into())
}

pub(super) async fn primary_account(http: &reqwest::Client, token: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Primary {
        id: String,
    }
    let response = http
        .get("https://www.googleapis.com/calendar/v3/users/me/calendarList/primary")
        .query(&[("fields", "id")])
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Could not reach Google Calendar to identify this account.")?
        .error_for_status()
        .map_err(|_| {
            "Could not read the primary calendar. Check Calendar access for this account."
        })?;
    let primary: Primary = response
        .json()
        .await
        .map_err(|_| "Google did not return a primary calendar ID.")?;
    if primary.id.trim().is_empty() {
        return Err("Google did not return a primary calendar ID.".into());
    }
    Ok(primary.id)
}

fn random_secret() -> Result<String, String> {
    let mut bytes = [0; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "Could not start a secure Google sign-in.")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(digest::digest(&digest::SHA256, verifier.as_bytes()))
}

// None is an unrelated or malformed browser request. Keep waiting for Google.
fn parse_callback(line: &str, expected_state: &str) -> Option<Result<String, String>> {
    let target = line.strip_prefix("GET ")?.split_once(" HTTP/1.")?.0;
    let query = target.strip_prefix("/?")?;
    let mut state = None;
    let mut code = None;
    let mut error = None;
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        let slot = match key.as_ref() {
            "state" => &mut state,
            "code" => &mut code,
            "error" => &mut error,
            _ => continue,
        };
        if value.is_empty() || slot.replace(value).is_some() {
            return None;
        }
    }
    if state.as_deref() != Some(expected_state) {
        return None;
    }
    match (code, error) {
        (Some(code), None) => Some(Ok(code.into_owned())),
        (None, Some(_)) => Some(Err(
            "Google sign-in was cancelled or access was denied.".into()
        )),
        _ => None,
    }
}

async fn read_callback(stream: &mut TcpStream, state: &str) -> Option<Result<String, String>> {
    let mut buf = [0; 8192];
    let mut len = 0;
    while len < buf.len() {
        let n = stream.read(&mut buf[len..]).await.ok()?;
        if n == 0 {
            break;
        }
        len += n;
        if buf[..len].windows(4).any(|s| s == b"\r\n\r\n") {
            let line = std::str::from_utf8(&buf[..len]).ok()?.lines().next()?;
            return parse_callback(line, state);
        }
    }
    None
}

async fn wait_for_callback(listener: TcpListener, state: &str) -> Result<String, String> {
    loop {
        let (mut stream, _) = listener
            .accept()
            .await
            .map_err(|_| "Could not receive the Google sign-in callback.")?;
        let result = timeout(Duration::from_secs(2), read_callback(&mut stream, state))
            .await
            .ok()
            .flatten();
        let (status, message) = match &result {
            Some(Ok(_)) => (
                "200 OK",
                "You can close this tab and reopen Jump Station from the menu bar to finish setup.",
            ),
            Some(Err(_)) => (
                "200 OK",
                "Google sign-in was cancelled. Reopen Jump Station from the menu bar to try again.",
            ),
            None => (
                "400 Bad Request",
                "This is not a valid Jump Station Calendar sign-in request.",
            ),
        };
        let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{message}", message.len());
        let _ = timeout(
            Duration::from_secs(2),
            stream.write_all(response.as_bytes()),
        )
        .await;
        if let Some(result) = result {
            return result;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_callback_waits_through_unrelated_requests() {
        tauri::async_runtime::block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let addr = listener.local_addr().unwrap();
            let callback =
                tokio::spawn(async move { wait_for_callback(listener, "expected").await });
            for (path, expected_status) in [
                ("/favicon.ico", "400"),
                ("/?code=accepted&state=expected", "200"),
            ] {
                let mut stream = TcpStream::connect(addr).await.unwrap();
                let request = format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\n\r\n");
                stream.write_all(request.as_bytes()).await.unwrap();
                let mut reply = String::new();
                stream.read_to_string(&mut reply).await.unwrap();
                assert!(reply.starts_with(&format!("HTTP/1.1 {expected_status}")));
                assert!(!reply.contains("accepted"));
            }
            assert_eq!(callback.await.unwrap().unwrap(), "accepted");
        });
    }

    #[test]
    fn new_accounts_get_a_picker_and_reconnects_request_the_same_account() {
        use std::collections::HashMap;
        let client = Client {
            client_id: "desktop-id".into(),
            client_secret: "never-in-browser".into(),
        };
        for hint in [None, Some("another@example.com")] {
            let url = client.sign_in_url("http://127.0.0.1:5050/", "state", "test-verifier", hint);
            let pairs = url.query_pairs().collect::<HashMap<_, _>>();
            assert_eq!(pairs.get("login_hint").map(|s| s.as_ref()), hint);
            assert_eq!(
                pairs["prompt"],
                if hint.is_some() {
                    "consent"
                } else {
                    "select_account consent"
                }
            );
            assert_eq!(pairs["code_challenge_method"], "S256");
            assert_eq!(pairs["scope"], SCOPES);
            assert!(!url.as_str().contains("never-in-browser"));
            assert!(!url.as_str().contains("test-verifier"));
        }
    }

    #[test]
    fn challenge_matches_rfc7636() {
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn callback_requires_the_expected_state_and_exact_path() {
        for line in [
            "GET /?code=a HTTP/1.1",
            "GET /?code=a&state=elsewhere HTTP/1.1",
            "GET /?code=a&state=ok&state=x HTTP/1.1",
            "GET /wrong?code=a&state=ok HTTP/1.1",
            "POST /?code=a&state=ok HTTP/1.1",
            "GET //attacker/?code=a&state=ok HTTP/1.1",
            "GET /?error=access_denied&state=wrong HTTP/1.1",
        ] {
            assert_eq!(parse_callback(line, "ok"), None, "{line}");
        }
        assert_eq!(
            parse_callback("GET /?state=ok&code=hello%2Fworld HTTP/1.1", "ok"),
            Some(Ok("hello/world".into()))
        );
        assert!(matches!(
            parse_callback("GET /?state=ok&error=access_denied HTTP/1.1", "ok"),
            Some(Err(_))
        ));
    }
}
