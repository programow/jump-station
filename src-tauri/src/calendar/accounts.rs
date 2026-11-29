use fs2::FileExt;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};

const KEYRING_SERVICE: &str = "com.programow.jumpstation.google-calendar";

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
enum State {
    Connected,
    Updating,
}

// Only account IDs and transaction markers go into this file. Before editing a
// Keychain entry, record its ID so interruption at any point is recoverable.
pub(super) struct Index {
    _lock: fs::File,
    path: PathBuf,
    accounts: BTreeMap<String, State>,
}

impl Index {
    pub(super) fn open(dir: &Path) -> Result<Self, String> {
        Self::load(dir, |email| Ok(read_secret(email)?.is_some()))
    }

    fn load(dir: &Path, has_secret: impl Fn(&str) -> Result<bool, String>) -> Result<Self, String> {
        fs::create_dir_all(dir).map_err(|_| "Could not open the calendar account directory.")?;
        let lock = fs::File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .read(true)
            .open(dir.join("accounts.lock"))
            .map_err(|_| "Could not open the calendar account lock.")?;
        lock.lock_exclusive()
            .map_err(|_| "Could not lock the calendar account list.")?;
        let path = dir.join("accounts.json");
        let accounts = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|_| "The calendar account list is unreadable.")?,
            Err(err) if err.kind() == ErrorKind::NotFound => BTreeMap::new(),
            Err(_) => return Err("Could not read the calendar account list.".into()),
        };
        let mut index = Self {
            _lock: lock,
            accounts,
            path,
        };
        let pending: Vec<_> = index
            .accounts
            .iter()
            .filter(|(_, s)| **s == State::Updating)
            .map(|(email, _)| email.clone())
            .collect();
        for email in pending {
            let state = has_secret(&email)?.then_some(State::Connected);
            index.set(&email, state)?;
        }
        Ok(index)
    }

    fn set(&mut self, email: &str, state: Option<State>) -> Result<(), String> {
        if let Some(state) = state {
            self.accounts.insert(email.into(), state);
        } else {
            self.accounts.remove(email);
        }
        let dir = self.path.parent().unwrap();
        let mut temp = tempfile::NamedTempFile::new_in(dir)
            .map_err(|_| "Could not create the calendar account file.")?;
        serde_json::to_writer(&mut temp, &self.accounts)
            .map_err(|_| "Could not write the calendar account list.")?;
        temp.flush()
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| "Could not save the calendar account list.")?;
        temp.persist(&self.path)
            .map_err(|_| "Could not replace the calendar account list.")?;
        #[cfg(unix)]
        fs::File::open(dir)
            .and_then(|folder| folder.sync_all())
            .map_err(|_| "Could not save the calendar account directory.")?;
        Ok(())
    }

    pub(super) fn contains(&self, email: &str) -> bool {
        self.accounts.contains_key(email)
    }

    pub(super) fn emails(&self) -> Vec<String> {
        self.accounts.keys().cloned().collect()
    }

    pub(super) fn token(&self, email: &str) -> Result<String, String> {
        if !self.contains(email) {
            return Err("This Google account is no longer connected.".into());
        }
        read_secret(email)?.ok_or_else(|| {
            "Calendar credentials are missing. Connect this Google account again.".into()
        })
    }

    pub(super) fn connect(&mut self, email: &str, token: &str) -> Result<(), String> {
        self.set(email, Some(State::Updating))?;
        entry(email)?
            .set_password(token)
            .map_err(|_| "Could not save the Google account in the OS credential store.")?;
        self.set(email, Some(State::Connected))
    }

    pub(super) fn disconnect(&mut self, email: &str) -> Result<(), String> {
        if !self.contains(email) {
            return Ok(());
        }
        self.set(email, Some(State::Updating))?;
        match entry(email)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => self.set(email, None),
            Err(_) => {
                Err("Could not remove the Google account from the OS credential store.".into())
            }
        }
    }
}

fn entry(email: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, email)
        .map_err(|_| "Could not open the OS credential store.".into())
}

fn read_secret(email: &str) -> Result<Option<String>, String> {
    match entry(email)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(
            "Could not read Google credentials. Unlock the OS credential store and try again."
                .into(),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interrupted_updates_recover_from_credential_store_and_keep_other_accounts() {
        let dir = tempfile::tempdir().unwrap();
        let mut accounts = Index::load(dir.path(), |_| panic!()).unwrap();
        accounts
            .set("work@example.com", Some(State::Connected))
            .unwrap();
        accounts
            .set("first@example.com", Some(State::Updating))
            .unwrap();
        accounts
            .set("second@example.com", Some(State::Updating))
            .unwrap();
        drop(accounts);
        let accounts = Index::load(dir.path(), |email| Ok(email == "second@example.com")).unwrap();
        assert_eq!(
            accounts.emails(),
            vec!["second@example.com", "work@example.com"]
        );
        drop(accounts);
        let recovered = Index::load(dir.path(), |_| panic!("no unfinished updates")).unwrap();
        assert_eq!(
            recovered.emails(),
            vec!["second@example.com", "work@example.com"]
        );
    }
}
