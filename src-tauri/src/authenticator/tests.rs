use super::*;

// Synthetic export with the public RFC 4226 test seed. The second account is HOTP.
#[test]
fn imports_google_export_image_and_generates_reference_codes() {
    let page = decode_image(include_bytes!("../../tests/fixtures/google-export.png")).unwrap();
    assert_eq!(page.parts, ["1 of 2"]);
    assert_eq!(page.accounts.len(), 2);
    assert_eq!(page.accounts[0].name, "alice");
    assert_eq!(page.accounts[0].code(59), "94287082");
    assert_eq!(page.accounts[1].code(59), "84755224");
}

// A synthetic photo of the same public test QR, off-center on a larger canvas,
// with perspective distortion, uneven illumination, blur and JPEG compression.
#[cfg(target_os = "macos")]
#[test]
fn imports_uncropped_angled_google_export() {
    let page = decode_image(include_bytes!(
        "../../tests/fixtures/angled-google-export.jpg"
    ))
    .unwrap();
    assert_eq!(page.parts, ["1 of 2"]);
    assert_eq!(page.accounts.len(), 2);
    assert_eq!(page.accounts[0].code(59), "94287082");
    assert_eq!(page.accounts[1].code(59), "84755224");
}

#[test]
fn standard_uri_preserves_totp_settings() {
    let page = parse_uri(
        "otpauth://totp/Example%3Aalice?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&period=60&digits=8",
    )
    .unwrap();
    let account = &page.accounts[0];
    assert_eq!(
        (&account.issuer, &account.name),
        (&"Example".into(), &"alice".into())
    );
    assert_eq!(account.code(119), "94287082");
    assert!(parse_uri("otpauth://totp/alice?secret=BAD&period=0").is_err());
    assert!(decode_image(b"not an image").is_err());
}

#[test]
fn google_version_two_accepts_known_accounts_and_rejects_unknown_versions() {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    // One six-digit TOTP account named "test" with a synthetic four-byte seed.
    let mut wire = vec![
        10, 14, 10, 4, 1, 2, 3, 4, 18, 4, 116, 101, 115, 116, 48, 2, 16, 2,
    ];
    let uri = |wire: &[u8]| {
        format!(
            "otpauth-migration://offline?data={}",
            URL_SAFE_NO_PAD.encode(wire)
        )
    };
    assert_eq!(parse_uri(&uri(&wire)).unwrap().accounts.len(), 1);
    *wire.last_mut().unwrap() = 99;
    assert!(parse_uri(&uri(&wire)).is_err());
}

#[test]
fn card_edits_survive_serialization_and_preserve_import_identity() {
    let uri = "otpauth://totp/Example%3Aalice?secret=GEZDGNBVGY3TQOJQ";
    let mut accounts = parse_uri(uri).unwrap().accounts;
    let original = parse_uri(uri).unwrap().accounts.pop().unwrap();
    let mut second = parse_uri(uri).unwrap().accounts.pop().unwrap();
    second.id = "second".into();
    accounts.push(second);
    let first = accounts[0].id.clone();
    accounts[0].label = Some("Work".into());
    assert!(move_account(&mut accounts, &first, "second", true).unwrap());
    let saved: Vec<Account> =
        serde_json::from_slice(&serde_json::to_vec(&accounts).unwrap()).unwrap();
    assert_eq!(saved[0].id, "second");
    assert_eq!(saved[1].label.as_deref(), Some("Work"));
    assert!(saved[1].same_token(&original));
    assert!(move_account(&mut accounts, &first, "second", false).unwrap());
    assert_eq!(accounts[0].id, first);
}
