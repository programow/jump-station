use super::Account;
use fs2::FileExt;
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::Path,
};

// The only value stored in the credential manager is a fixed-size encryption
// key, so large Google exports also fit on Windows Credential Manager.
fn key(create: bool) -> Result<aead::LessSafeKey, String> {
    let entry = keyring::Entry::new("com.programow.jumpstation.authenticator", "vault-v1")
        .map_err(|_| "Could not open the OS credential store.")?;
    let secret = match entry.get_secret() {
        Ok(bytes) => bytes,
        Err(keyring::Error::NoEntry) if create => {
            let mut bytes = vec![0; 32];
            SystemRandom::new()
                .fill(&mut bytes)
                .map_err(|_| "Could not generate a vault key.")?;
            entry
                .set_secret(&bytes)
                .map_err(|_| "Could not save the vault key in the OS credential store.")?;
            bytes
        }
        _ => return Err("Cannot unlock the authenticator. Check the OS credential store.".into()),
    };
    Ok(aead::LessSafeKey::new(
        aead::UnboundKey::new(&aead::AES_256_GCM, &secret).map_err(|_| "Invalid vault key.")?,
    ))
}

fn decrypt(key: &aead::LessSafeKey, bytes: &mut [u8]) -> Result<Vec<Account>, String> {
    if bytes.len() < 12 {
        return Err("Incomplete authenticator vault.".into());
    }
    let (nonce, ciphertext) = bytes.split_at_mut(12);
    let nonce =
        aead::Nonce::try_assume_unique_for_key(nonce).map_err(|_| "Invalid vault nonce.")?;
    let plain = key
        .open_in_place(nonce, aead::Aad::empty(), ciphertext)
        .map_err(|_| "Cannot decrypt the authenticator vault.")?;
    serde_json::from_slice(plain).map_err(|_| "Invalid authenticator vault.".into())
}

fn save(
    dir: &Path,
    path: &Path,
    key: &aead::LessSafeKey,
    accounts: &[Account],
) -> Result<(), String> {
    let mut nonce = [0u8; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| "Cannot generate encryption nonce.")?;
    let mut ciphertext = serde_json::to_vec(accounts).map_err(|_| "Cannot encode accounts.")?;
    key.seal_in_place_append_tag(
        aead::Nonce::assume_unique_for_key(nonce),
        aead::Aad::empty(),
        &mut ciphertext,
    )
    .map_err(|_| "Cannot encrypt accounts.")?;
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|_| "Cannot create vault file.")?;
    temp.write_all(&nonce)
        .and_then(|_| temp.write_all(&ciphertext))
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "Cannot write vault.")?;
    temp.persist(path).map_err(|_| "Cannot replace vault.")?;
    Ok(())
}

// Serialize read-modify-write across windows and app instances. An error from
// the operation discards all in-memory changes.
pub(super) fn access<T>(
    dir: &Path,
    operation: impl FnOnce(&mut Vec<Account>) -> Result<(T, bool), String>,
) -> Result<T, String> {
    fs::create_dir_all(dir).map_err(|_| "Cannot open authenticator directory.")?;
    let lock = fs::File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("authenticator.lock"))
        .map_err(|_| "Cannot open vault lock.")?;
    lock.lock_exclusive()
        .map_err(|_| "Cannot lock authenticator vault.")?;
    let path = dir.join("authenticator-v1.enc");
    let (mut accounts, existing_key) = match fs::read(&path) {
        Ok(mut bytes) => {
            let key = key(false)?;
            (decrypt(&key, &mut bytes)?, Some(key))
        }
        Err(e) if e.kind() == ErrorKind::NotFound => (vec![], None),
        Err(_) => return Err("Cannot read authenticator vault.".into()),
    };
    let (value, changed) = operation(&mut accounts)?;
    if changed {
        let key = match existing_key {
            Some(k) => k,
            None => key(true)?,
        };
        save(dir, &path, &key, &accounts)?;
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn saved_accounts_reopen_and_tampering_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault");
        let key =
            aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, &[42; 32]).unwrap());
        let page = crate::authenticator::decode_image(include_bytes!(
            "../../tests/fixtures/google-export.png"
        ))
        .unwrap();
        save(dir.path(), &path, &key, &page.accounts).unwrap();
        let mut bytes = fs::read(&path).unwrap();
        let mut corrupted = bytes.clone();
        corrupted[12] ^= 1;
        assert!(decrypt(&key, &mut corrupted).is_err());
        let saved = decrypt(&key, &mut bytes).unwrap();
        assert_eq!(saved.len(), 2);
        assert!(saved[0].same_token(&page.accounts[0]));
        assert_eq!(saved[1].code(59), "84755224");
    }
}
