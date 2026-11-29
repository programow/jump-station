use chrono::{DateTime, Days, NaiveDate, SecondsFormat, Utc};
use futures_util::{stream, StreamExt};
use reqwest::{Client, StatusCode};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, time::Duration};
use url::Url;

const API: &str = "https://www.googleapis.com/calendar/v3/";
const CALENDAR_FIELDS: &str = "nextPageToken,items(id,summary,summaryOverride,primary,selected)";
const EVENT_FIELDS: &str = "nextPageToken,items(id,status,summary,start(date,dateTime),end(date,dateTime),htmlLink,hangoutLink,conferenceData(entryPoints(entryPointType,uri)),location,description,attendees(self,responseStatus))";

#[derive(Serialize)]
pub struct Agenda {
    events: Vec<AgendaEvent>,
    warnings: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AgendaEvent {
    id: String,
    title: String,
    start: String,
    end: String,
    all_day: bool,
    account: String,
    calendar: String,
    meeting_url: Option<String>,
    event_url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Calendar {
    id: String,
    summary: Option<String>,
    summary_override: Option<String>,
    #[serde(default)]
    primary: bool,
    #[serde(default)]
    selected: bool,
}

impl Calendar {
    fn label(&self) -> &str {
        self.summary_override
            .as_deref()
            .or(self.summary.as_deref())
            .unwrap_or(&self.id)
    }
}

fn https_link(raw: &str) -> Option<Url> {
    super::calendar_url(raw).ok()
}

fn provider_link(text: &str) -> Option<Url> {
    text.split(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | '"' | '\'' | '(' | ')'))
        .filter(|word| word.starts_with("https://"))
        .filter_map(|word| {
            https_link(
                &word
                    .trim_end_matches(['.', ',', ';', ']'])
                    .replace("&amp;", "&"),
            )
        })
        .find(|url| {
            let host = url.domain().unwrap_or_default();
            let mut parts = url.path_segments().into_iter().flatten();
            let first = parts.next().unwrap_or_default();
            let has_id = parts.next().is_some_and(|s| !s.is_empty());
            match host {
                "meet.google.com" => first.split('-').count() == 3 || (first == "lookup" && has_id),
                "teams.microsoft.com" | "teams.cloud.microsoft" | "teams.live.com" => {
                    (url.path().starts_with("/l/meetup-join/") || first == "meet") && has_id
                }
                host if host == "zoom.us"
                    || host.ends_with(".zoom.us")
                    || host == "zoomgov.com"
                    || host.ends_with(".zoomgov.com") =>
                {
                    matches!(first, "j" | "my" | "w" | "s") && has_id
                }
                _ => false,
            }
        })
}

fn meeting_link(event: &Value) -> Option<String> {
    let video = event
        .pointer("/conferenceData/entryPoints")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|entry| entry["entryPointType"] == "video")
        .filter_map(|entry| https_link(entry["uri"].as_str()?))
        .next();
    video
        .or_else(|| event["hangoutLink"].as_str().and_then(https_link))
        .or_else(|| {
            ["location", "description"]
                .iter()
                .find_map(|key| provider_link(event[key].as_str()?))
        })
        .map(String::from)
}

fn calendar_link(raw: &str) -> Option<String> {
    let url = https_link(raw)?;
    let host = url.domain()?;
    let is_event = url.path().starts_with("/calendar/")
        && url
            .path_segments()?
            .any(|part| matches!(part, "event" | "eventedit"));
    (matches!(host, "www.google.com" | "calendar.google.com") && is_event)
        .then(|| String::from(url))
}

fn agenda_event(event: Value, calendar: &Calendar, email: &str) -> Option<AgendaEvent> {
    if event["status"] == "cancelled"
        || event["attendees"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|a| a["self"] == true && a["responseStatus"] == "declined")
    {
        return None;
    }
    // Google's date-only end is exclusive. Preserve both local calendar dates as-is.
    let (start, end, all_day) =
        if let Some(start) = event.pointer("/start/date").and_then(Value::as_str) {
            let end = event.pointer("/end/date")?.as_str()?;
            (
                start.parse::<NaiveDate>().ok()?.to_string(),
                end.parse::<NaiveDate>().ok()?.to_string(),
                true,
            )
        } else {
            let instant = |key: &str| {
                let value = DateTime::parse_from_rfc3339(event[key]["dateTime"].as_str()?).ok()?;
                Some(value.to_utc().to_rfc3339_opts(SecondsFormat::AutoSi, true))
            };
            (instant("start")?, instant("end")?, false)
        };
    Some(AgendaEvent {
        id: format!("{}:{}", calendar.id, event["id"].as_str()?),
        title: event["summary"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Untitled event")
            .into(),
        start,
        end,
        all_day,
        calendar: calendar.label().into(),
        account: email.into(),
        meeting_url: meeting_link(&event),
        event_url: event["htmlLink"].as_str().and_then(calendar_link),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page<T> {
    next_page_token: Option<String>,
    items: Option<Vec<T>>,
}

// Apply each page immediately so a failure on a later page preserves earlier events.
async fn for_each_item<T: DeserializeOwned>(
    client: &Client,
    url: Url,
    token: &str,
    mut accept: impl FnMut(T),
) -> Result<(), String> {
    let mut cursor = None;
    let mut seen = HashSet::new();
    loop {
        let mut request = client.get(url.clone()).bearer_auth(token);
        if let Some(page) = &cursor {
            request = request.query(&[("pageToken", page)]);
        }
        let response = request.send().await.map_err(|e| {
            if e.is_timeout() {
                "Google Calendar timed out. Try again."
            } else {
                "Could not reach Google Calendar."
            }
        })?;
        match response.status() {
            status if status.is_success() => {}
            StatusCode::UNAUTHORIZED => {
                return Err("Google Calendar authorization expired. Reconnect this account.".into())
            }
            StatusCode::FORBIDDEN => {
                return Err(
                    "Google denied calendar access. Check the account’s Calendar permissions."
                        .into(),
                )
            }
            StatusCode::TOO_MANY_REQUESTS => {
                return Err("Google Calendar is rate limiting requests. Try again shortly.".into())
            }
            status => {
                return Err(format!(
                    "Google Calendar request failed (HTTP {}).",
                    status.as_u16()
                ))
            }
        }
        let result: Page<T> = response
            .json()
            .await
            .map_err(|_| "Google returned an unreadable calendar response.")?;
        for item in result.items.into_iter().flatten() {
            accept(item);
        }
        cursor = result.next_page_token.filter(|s| !s.is_empty());
        match &cursor {
            None => return Ok(()),
            Some(value) if !seen.insert(value.clone()) => {
                return Err("Google returned a repeated calendar page.".into())
            }
            _ => {}
        }
    }
}

async fn fetch_agenda(
    client: &Client,
    base: &Url,
    token: &str,
    email: &str,
    now: DateTime<Utc>,
) -> Result<Agenda, String> {
    let mut url = base
        .join("users/me/calendarList")
        .expect("valid calendar API URL");
    url.query_pairs_mut().extend_pairs([
        ("minAccessRole", "reader"),
        ("maxResults", "250"),
        ("fields", CALENDAR_FIELDS),
    ]);
    let mut calendars = Vec::new();
    let mut warnings = Vec::new();
    if let Err(error) = for_each_item(client, url, token, |calendar: Calendar| {
        if calendar.primary || calendar.selected {
            calendars.push(calendar);
        }
    })
    .await
    {
        if calendars.is_empty() {
            return Err(error);
        }
        warnings.push(error);
    }

    // timeMin bounds the end (so ongoing meetings are included); timeMax bounds the start.
    let from = now.to_rfc3339_opts(SecondsFormat::Secs, true);
    let until = (now + Days::new(7)).to_rfc3339_opts(SecondsFormat::Secs, true);
    let mut pages = stream::iter(calendars)
        .map(|calendar| {
            let mut url = base.join("calendars/").expect("valid calendar API URL");
            url.path_segments_mut()
                .expect("hierarchical calendar URL")
                .pop_if_empty()
                .extend([&calendar.id, "events"]);
            url.query_pairs_mut().extend_pairs([
                ("timeMin", from.as_str()),
                ("timeMax", until.as_str()),
                ("singleEvents", "true"),
                ("orderBy", "startTime"),
                ("maxResults", "250"),
                ("maxAttendees", "1"),
                ("fields", EVENT_FIELDS),
            ]);
            async move {
                let mut events = Vec::new();
                let result = for_each_item(client, url, token, |event| {
                    if let Some(event) = agenda_event(event, &calendar, email) {
                        events.push(event);
                    }
                })
                .await;
                (
                    events,
                    result.err().map(|e| format!("{}: {e}", calendar.label())),
                )
            }
        })
        .buffer_unordered(4);
    let mut events = Vec::new();
    while let Some((mut batch, warning)) = pages.next().await {
        events.append(&mut batch);
        warnings.extend(warning);
    }
    Ok(Agenda { events, warnings })
}

#[tauri::command]
pub async fn list_calendar_agenda(app: tauri::AppHandle, email: String) -> Result<Agenda, String> {
    let token = super::access_token(&app, &email).await?;
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Could not initialize Google Calendar.")?;
    let base = Url::parse(API).expect("valid calendar API URL");
    fetch_agenda(&client, &base, &token, &email, Utc::now()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn sample_event() -> Value {
        json!({"id":"weekly_20261127", "summary":"Standup", "start":{"dateTime":"2026-11-27T09:00:00-03:00"}, "end":{"dateTime":"2026-11-27T09:30:00-03:00"}, "htmlLink":"https://www.google.com/calendar/event?eid=a"})
    }

    fn normalize(event: Value) -> Option<AgendaEvent> {
        let calendar = serde_json::from_value(
            json!({"id":"main@example.com", "summary":"Work", "primary":true}),
        )
        .unwrap();
        agenda_event(event, &calendar, "main@example.com")
    }

    #[test]
    fn structured_video_has_priority_and_calendar_fallback_is_available() {
        let mut event = sample_event();
        event["conferenceData"] = json!({"entryPoints":[{"entryPointType":"phone", "uri":"tel:123"},{"entryPointType":"video", "uri":"https://video.example.com/room"}]});
        event["hangoutLink"] = json!("https://meet.google.com/abc-defg-hij");
        let event = normalize(event).unwrap();
        assert_eq!(
            event.meeting_url.as_deref(),
            Some("https://video.example.com/room")
        );
        assert_eq!(
            event.event_url.as_deref(),
            Some("https://www.google.com/calendar/event?eid=a")
        );
        assert_eq!(event.account, "main@example.com");
        assert_eq!(event.calendar, "Work");
    }

    #[test]
    fn plain_text_and_html_offers_join_links_only_for_real_provider_hosts() {
        let mut event = sample_event();
        event["location"] =
            json!("https://zoom.us.wrong.example/j/123 and https://zoom.us@wrong.example/j/1");
        event["description"] =
            json!("<a href=\"https://us02web.zoom.us/j/123?pwd=foo&amp;invite=1\">Join</a>");
        let link = normalize(event.clone()).unwrap().meeting_url;
        assert_eq!(
            link.as_deref(),
            Some("https://us02web.zoom.us/j/123?pwd=foo&invite=1")
        );
        event["description"] = json!("More info https://zoom.us/support");
        event["htmlLink"] = json!("https://example.com/event");
        event["hangoutLink"] = json!("javascript:alert(1)");
        let event = normalize(event).unwrap();
        assert!(event.meeting_url.is_none());
        assert!(event.event_url.is_none());
    }

    #[test]
    fn preserves_all_day_exclusive_local_dates_and_skips_cancelled_or_declined() {
        let mut event = sample_event();
        event["start"] = json!({"date":"2026-11-27"});
        event["end"] = json!({"date":"2026-11-29"});
        event["attendees"] = json!([{"self":false, "responseStatus":"declined"}]);
        let all_day = normalize(event.clone()).unwrap();
        assert!(all_day.all_day);
        assert_eq!(all_day.start, "2026-11-27");
        assert_eq!(all_day.end, "2026-11-29");
        event["attendees"] = json!([{"self":true, "responseStatus":"declined"}]);
        assert!(normalize(event.clone()).is_none());
        event["attendees"] = json!([]);
        event["status"] = json!("cancelled");
        assert!(normalize(event).is_none());
    }
    #[test]
    fn pages_calendars_and_recurring_events_and_keeps_partial_failures() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = server.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            for _ in 0..5 {
                let (mut socket, _) = server.accept().unwrap();
                let mut request = String::new();
                BufReader::new(&socket).read_line(&mut request).unwrap();
                let url = Url::parse(&format!(
                    "http://localhost{}",
                    request.split_whitespace().nth(1).unwrap()
                ))
                .unwrap();
                let query: std::collections::HashMap<_, _> = url.query_pairs().collect();
                let mut status = "200 OK";
                let response = match (url.path(), query.get("pageToken").map(|s| s.as_ref())) {
                    ("/users/me/calendarList", None) => {
                        json!({"nextPageToken":"other", "items":[{"id":"work@example.com", "primary":true, "summary":"Work"}, {"id":"ignored","selected":false}]})
                    }
                    ("/users/me/calendarList", Some("other")) => {
                        json!({"items":[{"id":"team/#work","selected":true,"summary":"Team"}]})
                    }
                    ("/calendars/work@example.com/events", None) => {
                        assert_eq!(query["singleEvents"], "true");
                        assert_eq!(query["orderBy"], "startTime");
                        assert_eq!(query["timeMin"], "2026-11-27T12:15:00Z");
                        assert_eq!(query["timeMax"], "2026-12-04T12:15:00Z");
                        json!({"nextPageToken":"again", "items":[sample_event()]})
                    }
                    ("/calendars/work@example.com/events", Some("again")) => json!({"items":[]}),
                    ("/calendars/team%2F%23work/events", None) => {
                        status = "403 Forbidden";
                        json!({"error":"sensitive server text"})
                    }
                    other => panic!("Unexpected request {other:?}"),
                };
                let body = response.to_string();
                write!(socket,"HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\nContent-Type: application/json\r\n\r\n{body}",body.len()).unwrap();
            }
        });
        let base = Url::parse(&format!("http://{address}/")).unwrap();
        let start = "2026-11-27T12:15:00Z".parse().unwrap();
        let agenda = tauri::async_runtime::block_on(fetch_agenda(
            &Client::new(),
            &base,
            "fake",
            "work@example.com",
            start,
        ))
        .unwrap();
        handle.join().unwrap();
        assert_eq!(agenda.events.len(), 1);
        assert_eq!(agenda.events[0].start, "2026-11-27T12:00:00Z");
        assert_eq!(agenda.warnings.len(), 1);
        assert!(agenda.warnings[0].contains("Team"));
        assert!(!agenda.warnings[0].contains("sensitive server text"));
    }
}
