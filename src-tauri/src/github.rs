mod installer;

use std::{
    path::{Path, PathBuf},
    process::{Output, Stdio},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tokio::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubStatus {
    installed: bool,
    login: Option<String>,
}

fn private_bin(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|err| err.to_string())?
        .join("bin"))
}

fn find_gh(bin: &Path) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    [
        bin.to_owned(),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]
    .into_iter()
    .chain(std::env::split_paths(&path).filter(|path| path.is_absolute()))
    .map(|dir| dir.join("gh"))
    .find(|path| {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
    })
}

fn require_gh(app: &AppHandle) -> Result<PathBuf, String> {
    find_gh(&private_bin(app)?).ok_or_else(|| "Install GitHub CLI in Settings to continue.".into())
}

async fn output(gh: &Path, args: &[&str]) -> Result<Output, String> {
    run(gh, args, None).await
}

async fn run(gh: &Path, args: &[&str], token: Option<&str>) -> Result<Output, String> {
    let mut command = Command::new(gh);
    if let Some(token) = token {
        command.env("GH_TOKEN", token);
    }
    let output = command
        .args(args)
        .stdin(Stdio::null())
        .env("GH_HOST", "github.com")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .kill_on_drop(true)
        .output();
    tokio::time::timeout(Duration::from_secs(60), output)
        .await
        .map_err(|_| "GitHub timed out. Try refreshing again.".to_string())?
        .map_err(|err| err.to_string())
}

// Resolve and verify a credential once per operation. An account switch in another
// terminal cannot silently move an in-flight listing or review to another identity.
async fn account_token(gh: &Path, login: &str) -> Result<String, String> {
    let bytes = checked(output(gh, &["auth", "token", "--hostname", "github.com"]).await?)?;
    let token = String::from_utf8(bytes)
        .map_err(|_| "Invalid GitHub credential.")?
        .trim()
        .to_owned();
    let identity = checked(run(gh, &["api", "user", "--jq", ".login"], Some(&token)).await?)?;
    if !String::from_utf8_lossy(&identity)
        .trim()
        .eq_ignore_ascii_case(login)
    {
        return Err("GitHub account changed. Refresh the connection in Settings.".into());
    }
    Ok(token)
}

fn checked(out: Output) -> Result<Vec<u8>, String> {
    if out.status.success() {
        return Ok(out.stdout);
    }
    let msg = String::from_utf8_lossy(&out.stderr);
    Err(if msg.trim().is_empty() {
        format!("GitHub CLI exited with {}.", out.status)
    } else {
        msg.trim().to_owned()
    })
}

#[tauri::command]
pub async fn github_status(app: AppHandle) -> Result<GitHubStatus, String> {
    let Some(gh) = find_gh(&private_bin(&app)?) else {
        return Ok(GitHubStatus {
            installed: false,
            login: None,
        });
    };
    let out = output(&gh, &["api", "user", "--jq", ".login"]).await?;
    let detail = String::from_utf8_lossy(&out.stderr).to_ascii_lowercase();
    let login = if !out.status.success()
        && ["gh auth login", "http 401", "bad credentials"]
            .iter()
            .any(|s| detail.contains(s))
    {
        None
    } else {
        Some(
            String::from_utf8(checked(out)?)
                .map_err(|e| e.to_string())?
                .trim()
                .to_owned(),
        )
    };
    Ok(GitHubStatus {
        installed: true,
        login,
    })
}

#[tauri::command]
pub async fn install_github_cli(app: AppHandle) -> Result<(), String> {
    let bin = private_bin(&app)?;
    if find_gh(&bin).is_some() {
        return Ok(());
    }
    installer::install(&bin).await
}

#[tauri::command]
pub async fn login_github(app: AppHandle) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let gh = require_gh(&app)?;
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    let path = cache.join("Connect to GitHub.command");
    // Let gh manage its own interactive device code, browser launch and credential storage.
    // Opening a .command document works without Apple Events permission.
    let executable = gh
        .to_str()
        .ok_or_else(|| "GitHub CLI path contains invalid characters.".to_owned())?
        .replace('\'', "'\\''");
    let mut script = tempfile::NamedTempFile::new_in(&cache).map_err(|e| e.to_string())?;
    use std::io::Write;
    writeln!(script, "#!/bin/sh\nunset GH_PROMPT_DISABLED\nexec '{executable}' auth login --web --hostname github.com --git-protocol https").map_err(|e| e.to_string())?;
    script
        .as_file()
        .set_permissions(std::fs::Permissions::from_mode(0o700))
        .map_err(|e| e.to_string())?;
    script.persist(&path).map_err(|e| e.to_string())?;
    checked(
        Command::new("/usr/bin/open")
            .args(["-a", "Terminal"])
            .arg(&path)
            .output()
            .await
            .map_err(|e| e.to_string())?,
    )?;
    Ok(())
}

#[tauri::command]
pub async fn github_organizations(app: AppHandle) -> Result<Vec<String>, String> {
    let gh = require_gh(&app)?;
    let text = checked(
        output(
            &gh,
            &[
                "api",
                "--paginate",
                "user/orgs?per_page=100",
                "--jq",
                ".[].login",
            ],
        )
        .await?,
    )?;
    Ok(String::from_utf8(text)
        .map_err(|e| e.to_string())?
        .lines()
        .map(str::to_owned)
        .collect())
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    url: String,
    title: String,
    number: u64,
    is_draft: bool,
    repository: Repository,
    updated_at: String,
    author: Option<Author>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    name_with_owner: String,
}
#[derive(Serialize, Deserialize)]
struct Author {
    login: String,
}

fn owner_valid(owner: &str) -> bool {
    (1..=39).contains(&owner.len())
        && owner
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !owner.starts_with('-')
        && !owner.ends_with('-')
}

#[tauri::command]
pub async fn github_repositories(
    app: AppHandle,
    login: String,
    owner: String,
) -> Result<Vec<String>, String> {
    if !owner_valid(&owner) {
        return Err("Choose a valid GitHub organization.".into());
    }
    let gh = require_gh(&app)?;
    let token = account_token(&gh, &login).await?;
    let query = "query($owner: String!, $endCursor: String) {
        repositoryOwner(login: $owner) { repositories(first: 100, after: $endCursor, ownerAffiliations: [OWNER], orderBy: {field: NAME, direction: ASC}) {
            nodes { name } pageInfo { hasNextPage endCursor }
        } }
    }";
    let rows = checked(
        run(
            &gh,
            &[
                "api",
                "graphql",
                "--paginate",
                "-f",
                &format!("query={query}"),
                "-f",
                &format!("owner={owner}"),
                "--jq",
                ".data.repositoryOwner.repositories.nodes[].name",
            ],
            Some(&token),
        )
        .await?,
    )?;
    Ok(String::from_utf8(rows)
        .map_err(|e| e.to_string())?
        .lines()
        .map(str::to_owned)
        .collect())
}

fn repo_valid(repository: &str) -> bool {
    repository.split_once('/').is_some_and(|(owner, repo)| {
        owner_valid(owner)
            && !repo.is_empty()
            && repo != "."
            && repo != ".."
            && repo
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    })
}

fn search_args(
    sources: &[String],
    by_repo: bool,
    since: Option<&str>,
) -> Result<Vec<String>, String> {
    if sources.is_empty()
        || !sources.iter().all(|s| {
            if by_repo {
                repo_valid(s)
            } else {
                owner_valid(s)
            }
        })
    {
        return Err("Choose a valid GitHub organization or repository.".into());
    }
    let mut args = [
        "search",
        "prs",
        "--state=open",
        "--sort=updated",
        "--limit=200",
        "--json=url,title,number,isDraft,repository,updatedAt,author",
    ]
    .map(String::from)
    .to_vec();
    let qualifier = if by_repo { "--repo" } else { "--owner" };
    args.extend(sources.iter().map(|s| format!("{qualifier}={s}")));
    if let Some(since) = since {
        chrono::NaiveDate::parse_from_str(since, "%Y-%m-%d").map_err(|_| "Invalid date.")?;
        args.extend([
            format!("--created=>={since}"),
            "--".into(),
            "-author:@me".into(),
        ]);
    } else {
        args.push("--author=@me".into());
    }
    Ok(args)
}

fn pr_repository(url: &str) -> Option<&str> {
    let (repo, number) = url
        .strip_prefix("https://github.com/")?
        .rsplit_once("/pull/")?;
    (repo_valid(repo) && number.parse::<u64>().is_ok_and(|n| n > 0)).then_some(repo)
}

fn in_scope(repo: &str, organizations: &[String], repositories: &[String]) -> bool {
    repo.split_once('/')
        .is_some_and(|(owner, _)| organizations.iter().any(|o| o.eq_ignore_ascii_case(owner)))
        || repositories.iter().any(|r| r.eq_ignore_ascii_case(repo))
}

#[tauri::command]
pub async fn github_pull_requests(
    app: AppHandle,
    organizations: Vec<String>,
    repositories: Option<Vec<String>>,
    login: String,
    since: Option<String>,
) -> Result<Vec<PullRequest>, String> {
    let repositories = repositories.unwrap_or_default();
    if organizations.is_empty() && repositories.is_empty() {
        return Ok(vec![]);
    }
    let gh = require_gh(&app)?;
    let token = account_token(&gh, &login).await?;
    let mut list = vec![];
    // Batch owner and repository qualifiers separately so each search uses one scope.
    for (sources, by_repo) in organizations
        .chunks(4)
        .map(|s| (s, false))
        .chain(repositories.chunks(4).map(|s| (s, true)))
    {
        let args = search_args(sources, by_repo, since.as_deref())?;
        let args: Vec<_> = args.iter().map(String::as_str).collect();
        let mut rows: Vec<PullRequest> =
            serde_json::from_slice(&checked(run(&gh, &args, Some(&token)).await?)?)
                .map_err(|e| e.to_string())?;
        rows.retain(|p| {
            pr_repository(&p.url).is_some_and(|repo| {
                repo.eq_ignore_ascii_case(&p.repository.name_with_owner)
                    && in_scope(repo, &organizations, &repositories)
            })
        });
        list.extend(rows);
    }
    list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(list)
}

#[tauri::command]
pub async fn approve_github_pr(
    app: AppHandle,
    url: String,
    login: String,
    organizations: Vec<String>,
    repositories: Option<Vec<String>>,
) -> Result<bool, String> {
    if !pr_repository(&url).is_some_and(|repo| {
        in_scope(
            repo,
            &organizations,
            repositories.as_deref().unwrap_or_default(),
        )
    }) {
        return Err("Choose a pull request from your selected repositories.".into());
    }
    let gh = require_gh(&app)?;
    let token = account_token(&gh, &login).await?;
    let details = checked(
        run(
            &gh,
            &[
                "pr",
                "view",
                &url,
                "--json",
                "isDraft,state,author,latestReviews",
            ],
            Some(&token),
        )
        .await?,
    )?;
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Details {
        is_draft: bool,
        state: String,
        author: Option<Author>,
        latest_reviews: Vec<Review>,
    }
    #[derive(Deserialize)]
    struct Review {
        author: Option<Author>,
        state: String,
    }
    let pr: Details = serde_json::from_slice(&details).map_err(|e| e.to_string())?;
    let mine =
        |author: Option<&Author>| author.is_some_and(|a| a.login.eq_ignore_ascii_case(&login));
    if pr.is_draft || pr.state != "OPEN" || mine(pr.author.as_ref()) {
        return Ok(false);
    }
    if !pr
        .latest_reviews
        .iter()
        .any(|r| r.state == "APPROVED" && mine(r.author.as_ref()))
    {
        checked(run(&gh, &["pr", "review", &url, "--approve"], Some(&token)).await?)?;
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requests_always_scope_both_views_to_the_selected_owners() {
        let owners = ["acme".into(), "example-co".into()];
        for since in [None, Some("2026-10-01")] {
            let args = search_args(&owners, false, since).unwrap();
            assert!(
                args.contains(&"--owner=acme".into())
                    && args.contains(&"--owner=example-co".into())
            );
            assert!(args.contains(&if since.is_some() {
                "-author:@me".into()
            } else {
                "--author=@me".into()
            }));
        }
        assert!(search_args(&[], false, None).is_err());
        assert!(search_args(&["foo --repo=other".into()], false, None).is_err());
        assert!(search_args(&owners, false, Some("2026-13-99")).is_err());
    }
    #[test]
    fn selected_repositories_are_exact_search_and_review_scopes() {
        let owners = ["entire-org".into()];
        let repos = ["acme/app".into(), "acme/service".into()];
        for since in [None, Some("2026-10-01")] {
            let args = search_args(&repos, true, since).unwrap();
            assert!(args.contains(&"--repo=acme/app".into()));
            assert!(args.contains(&"--repo=acme/service".into()));
            assert!(!args.iter().any(|arg| arg.starts_with("--owner")));
        }
        for invalid in ["unqualified", "acme/..", "acme/two/parts", "--owner=x/app"] {
            assert!(search_args(&[invalid.into()], true, None).is_err());
        }
        assert!(in_scope("ACME/App", &owners, &repos));
        assert!(in_scope("Entire-Org/new", &owners, &repos));
        assert!(!in_scope("acme/app-v2", &owners, &repos));
        assert!(!in_scope("another/app", &owners, &repos));
    }

    #[test]
    fn only_real_pr_urls_can_open_or_receive_reviews() {
        assert!(pr_repository("https://github.com/Sample-org/my.repo/pull/15").is_some());
        for bad in [
            "https://github.com/Org/../pull/1",
            "https://github.com/x/repo/issues/3",
            "https://evil.com/a/b/pull/1",
            "https://github.com/x/y/pull/0",
            "https://github.com/x/y/pull/1?q=hi",
        ] {
            assert!(pr_repository(bad).is_none());
        }
    }
}
