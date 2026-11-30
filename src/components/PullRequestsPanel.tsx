import { invoke } from '@tauri-apps/api/core';
import {
    BookMarked,
    Building2,
    Check,
    CheckCheck,
    ChevronRight,
    EyeOff,
    GitPullRequest,
    GitPullRequestDraft,
    Link2,
    Pin,
    RefreshCw,
    UserRound,
    UsersRound,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import {
    type PullRequest,
    currentPrSources,
    listPullRequests,
    prSources,
    prsKey,
    selectedPrs,
    useGitHubList,
    useGitHubStatus,
    useRepositoryFilters,
} from '../lib/github';
import { approvalScope, approvePr } from '../lib/githubApproval';
import { useCachedList } from '../lib/listCache';
import { HomeWidgetActions } from './HomeWidgetActions';
import './PullRequestsPanel.css';

interface Props {
    compact?: boolean;
    onOpenPr?: () => void;
    onOpenSettings?: () => void;
}
const normalize = (name: string) => name.toLowerCase();
function orgColor(org: string) {
    let h = 0;
    for (const c of normalize(org)) h = (h * 31 + c.charCodeAt(0)) | 0;
    return `hsl(${Math.abs(h) % 360} 55% 59%)`;
}
function OrgBadge({ name }: { name: string }) {
    return (
        <span
            className="pr-owner-badge"
            style={{ '--pr-org-color': orgColor(name) } as CSSProperties}
        >
            {name}
        </span>
    );
}
function group(prs: PullRequest[], orgs: string[]) {
    const grouped = new Map<string, Map<string, PullRequest[]>>();
    for (const pr of prs) {
        const [org = '', repo = ''] = pr.repository.nameWithOwner.split('/');
        const key = normalize(org);
        const repos = grouped.get(key) ?? new Map<string, PullRequest[]>();
        const list = repos.get(repo) ?? [];
        list.push(pr);
        repos.set(repo, list);
        grouped.set(key, repos);
    }
    return orgs.flatMap((org) => {
        const repos = grouped.get(normalize(org));
        return repos ? [{ org, repos: [...repos].sort(([a], [b]) => a.localeCompare(b)) }] : [];
    });
}

export function PullRequestsPanel({ compact = false, onOpenPr, onOpenSettings }: Props) {
    const { status, error: accountError } = useGitHubStatus();
    const login = status?.login;
    const [orgs, saveOrgs] = useGitHubList(login, 'orgs');
    const [pins, savePins] = useGitHubList(login, 'pins');
    const [approved] = useGitHubList(login, 'approved');
    const [consent, saveConsent] = useGitHubList(login, 'autoApprove');
    const sources = prSources(orgs, useRepositoryFilters(login));
    const scope = approvalScope(sources);
    const [friends, setFriends] = useState(false);
    const [days, setDays] = useState(2);
    const [actionError, setActionError] = useState('');
    const [copied, setCopied] = useState('');
    const [collapsed, setCollapsed] = useState<string[]>([]);
    const [busy, setBusy] = useState<string[]>([]);
    const pending = useRef(new Set<string>());
    const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(copyTimer.current), []);
    const since =
        !compact && friends
            ? new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
            : null;
    const key = prsKey(login, sources, since);
    const { data, loading, error, refresh } = useCachedList(key, () =>
        listPullRequests(login ?? '', sources, since),
    );
    const visible = selectedPrs(data ?? [], sources);
    const pinned = friends ? [] : pins.flatMap((url) => visible.find((p) => p.url === url) ?? []);
    const grouped = group(
        visible.filter((pr) => friends || !pins.includes(pr.url)),
        orgs,
    );
    const approvable = visible.filter(
        (pr) => !pr.isDraft && !approved.includes(pr.url) && !pending.current.has(pr.url),
    );

    function collapse(name: string) {
        setCollapsed((list) =>
            list.includes(name) ? list.filter((n) => n !== name) : [...list, name],
        );
    }
    async function open(url: string) {
        setActionError('');
        try {
            await invoke('open_url', { url });
            onOpenPr?.();
        } catch (err) {
            setActionError(String(err));
        }
    }
    async function copy(url: string) {
        setActionError('');
        try {
            await navigator.clipboard.writeText(url);
            setCopied(url);
            clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopied(''), 1500);
        } catch (err) {
            setActionError(String(err));
        }
    }
    async function approve(prs: PullRequest[]) {
        if (!login) return;
        const batch = prs.filter(
            (pr) => !pr.isDraft && !approved.includes(pr.url) && !pending.current.has(pr.url),
        );
        for (const pr of batch) pending.current.add(pr.url);
        setBusy([...pending.current]);
        setActionError('');
        try {
            for (const pr of batch) {
                if (approvalScope(currentPrSources(login)) !== scope) break;
                await approvePr(login, sources, pr.url);
            }
        } catch (err) {
            setActionError(String(err));
        } finally {
            for (const pr of batch) pending.current.delete(pr.url);
            setBusy([...pending.current]);
        }
    }
    const refreshButton = (
        <button
            type="button"
            className="panel-refresh"
            title="Refresh pull requests"
            aria-label="Refresh pull requests"
            disabled={loading || !key}
            onClick={() => void refresh()}
        >
            <RefreshCw size={15} />
        </button>
    );
    const errorMessage = actionError || accountError || error;
    const empty = !status
        ? accountError
            ? ''
            : 'Checking GitHub…'
        : !login
          ? 'Connect GitHub in Settings to see pull requests.'
          : !orgs.length
            ? 'Choose GitHub organizations in Settings to see pull requests.'
            : !sources.length
              ? 'Choose repositories in Settings to see pull requests.'
              : loading && !data
                ? 'Loading pull requests…'
                : !error && !visible.length
                  ? friends
                      ? `No new open pull requests in the last ${days} ${days === 1 ? 'day' : 'days'}.`
                      : 'You have no open pull requests in your selected repositories.'
                  : '';
    const feedback = (
        <>
            {errorMessage && (
                <p role="alert" className="panel-error">
                    {errorMessage}
                </p>
            )}
            {empty && (
                <div className="panel-empty">
                    {empty}{' '}
                    {status && (!login || !sources.length) && onOpenSettings && (
                        <button type="button" onClick={onOpenSettings}>
                            Open Settings
                        </button>
                    )}
                </div>
            )}
        </>
    );

    function copyLinkButton(pr: PullRequest) {
        const isCopied = copied === pr.url;
        return (
            <button
                type="button"
                className={`pr-icon-action${isCopied ? ' is-copied' : ''}`}
                title={isCopied ? 'Copied' : 'Copy link'}
                aria-label={`Copy link to PR #${pr.number}`}
                onClick={() => void copy(pr.url)}
            >
                {isCopied ? <Check size={15} /> : <Link2 size={15} />}
            </button>
        );
    }

    if (compact) {
        const ordered = [
            ...pinned,
            ...grouped.flatMap((g) => g.repos.flatMap(([, list]) => list)),
        ].slice(0, 5);
        return (
            <div className="home-prs">
                <HomeWidgetActions>{refreshButton}</HomeWidgetActions>
                {feedback}
                {ordered.length > 0 && (
                    <ul>
                        {ordered.map((pr) => {
                            const [org = '', repo = ''] = pr.repository.nameWithOwner.split('/');
                            return (
                                <li key={pr.url}>
                                    <button
                                        type="button"
                                        className="home-pr-open"
                                        onClick={() => void open(pr.url)}
                                    >
                                        <span className="home-pr-mark">
                                            {pins.includes(pr.url) ? (
                                                <Pin size={15} />
                                            ) : (
                                                <GitPullRequest size={15} />
                                            )}
                                        </span>
                                        <span className="home-pr-text">
                                            <strong>{pr.title}</strong>
                                            <span className="home-pr-ownership">
                                                <OrgBadge name={org} />
                                                <small>
                                                    {repo} · #{pr.number}
                                                </small>
                                            </span>
                                        </span>
                                        {pr.isDraft && <small className="pr-draft">Draft</small>}
                                    </button>
                                    {copyLinkButton(pr)}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        );
    }

    function row(pr: PullRequest, pinnedList = false) {
        const [org = '', repo = ''] = pr.repository.nameWithOwner.split('/');
        const isPinned = pins.includes(pr.url);
        const done = approved.includes(pr.url);
        const Icon = pr.isDraft ? GitPullRequestDraft : GitPullRequest;
        return (
            <li key={pr.url} className="pr-item">
                <button
                    type="button"
                    className="pr-row"
                    title={pr.title}
                    onClick={() => void open(pr.url)}
                >
                    <Icon size={17} className={`pr-state-icon${pr.isDraft ? ' is-draft' : ''}`} />
                    <span className="pr-title">{pr.title}</span>
                </button>
                <div className="pr-meta">
                    <span className="pr-number">#{pr.number}</span>
                    {pinnedList && (
                        <>
                            <OrgBadge name={org} />
                            {repo}
                        </>
                    )}
                    {friends && pr.author && <span className="pr-author">@{pr.author.login}</span>}
                    {pr.isDraft && <span className="pr-draft">Draft</span>}
                </div>
                <div className="pr-row-actions">
                    {copyLinkButton(pr)}
                    {friends ? (
                        <button
                            type="button"
                            disabled={done || busy.includes(pr.url) || pr.isDraft}
                            aria-label={`${done ? 'Approved' : 'Approve'} PR #${pr.number}`}
                            title={done ? 'Approved' : 'Approve pull request'}
                            className={`pr-icon-action pr-approve${done ? ' is-approved' : ''}`}
                            onClick={() => void approve([pr])}
                        >
                            {done ? <CheckCheck size={16} /> : <Check size={16} />}
                        </button>
                    ) : (
                        <button
                            type="button"
                            aria-pressed={isPinned}
                            className="pr-icon-action"
                            title={isPinned ? 'Unpin' : 'Pin to top'}
                            aria-label={`${isPinned ? 'Unpin' : 'Pin'} PR #${pr.number}`}
                            onClick={() =>
                                savePins((list) =>
                                    list.includes(pr.url)
                                        ? list.filter((url) => url !== pr.url)
                                        : [...list, pr.url],
                                )
                            }
                        >
                            <Pin size={15} fill={isPinned ? 'currentColor' : 'none'} />
                        </button>
                    )}
                </div>
            </li>
        );
    }
    return (
        <div className="panel-content pull-requests-panel">
            <div className="pr-toolbar">
                <div className="pr-tabs" role="tablist" aria-label="Pull request tabs">
                    <button
                        type="button"
                        className="pr-tab"
                        role="tab"
                        aria-selected={!friends}
                        onClick={() => setFriends(false)}
                    >
                        <UserRound size={15} />
                        Mine
                    </button>
                    <button
                        type="button"
                        className="pr-tab"
                        role="tab"
                        aria-selected={friends}
                        onClick={() => setFriends(true)}
                    >
                        <UsersRound size={15} />
                        Friends
                    </button>
                </div>
                <div className="panel-actions">
                    {friends && scope && (
                        <label
                            className="pr-auto"
                            title={`Automatically approve open, non-draft PRs created since yesterday in ${sources.join(', ')}`}
                        >
                            <input
                                type="checkbox"
                                checked={consent[0] === scope}
                                onChange={(e) =>
                                    saveConsent(() => (e.target.checked ? [scope] : []))
                                }
                            />
                            Auto-approve
                        </label>
                    )}
                    {friends && (
                        <>
                            <select
                                aria-label="Friends' PR age"
                                value={days}
                                onChange={(e) => setDays(Number(e.target.value))}
                            >
                                {[1, 2, 3].map((n) => (
                                    <option key={n} value={n}>
                                        Last {n} {n === 1 ? 'day' : 'days'}
                                    </option>
                                ))}
                            </select>
                            {approvable.length > 1 && (
                                <button
                                    type="button"
                                    className="panel-approve-all"
                                    disabled={busy.length > 0}
                                    onClick={() => void approve(approvable)}
                                >
                                    Approve all ({approvable.length})
                                </button>
                            )}
                        </>
                    )}
                    {refreshButton}
                </div>
            </div>
            {feedback}
            {visible.length > 0 && (
                <div className="pr-list">
                    {pinned.length > 0 && (
                        <section className="pr-pinned">
                            <h2 className="pr-pinned-title">
                                <Pin size={15} />
                                Pinned
                            </h2>
                            <ul className="pr-repo-list">{pinned.map((pr) => row(pr, true))}</ul>
                        </section>
                    )}
                    {grouped.map(({ org, repos }) => (
                        <section
                            key={org}
                            className="pr-org"
                            aria-label={org}
                            style={{ '--pr-org-color': orgColor(org) } as CSSProperties}
                        >
                            <div className="pr-org-toolbar">
                                <h3 className="pr-org-name">
                                    <button
                                        type="button"
                                        className="pr-org-header"
                                        aria-expanded={!collapsed.includes(org)}
                                        onClick={() => collapse(org)}
                                    >
                                        <span className="pr-org-mark">
                                            <Building2 size={17} />
                                        </span>
                                        <span className="pr-org-label">{org}</span>
                                        <ChevronRight size={14} className="pr-disclosure-icon" />
                                    </button>
                                </h3>
                                <span className="pr-org-total">
                                    {repos.reduce((n, [, list]) => n + list.length, 0)} PRs
                                </span>
                                <button
                                    type="button"
                                    className="pr-org-more"
                                    aria-label={`Hide ${org}`}
                                    title="Hide organization"
                                    onClick={() =>
                                        saveOrgs((list) => list.filter((o) => o !== org))
                                    }
                                >
                                    <EyeOff size={15} />
                                </button>
                            </div>
                            {!collapsed.includes(org) && (
                                <div className="pr-org-body">
                                    {repos.map(([repo, list]) => {
                                        const id = `${org}/${repo}`;
                                        return (
                                            <div key={id} className="pr-repo">
                                                <button
                                                    type="button"
                                                    className="pr-repo-header"
                                                    aria-expanded={!collapsed.includes(id)}
                                                    onClick={() => collapse(id)}
                                                >
                                                    <BookMarked size={14} />
                                                    <span className="pr-repo-name">{repo}</span>
                                                    <ChevronRight
                                                        size={12}
                                                        className="pr-disclosure-icon"
                                                    />
                                                </button>
                                                {!collapsed.includes(id) && (
                                                    <ul className="pr-repo-list">
                                                        {list.map((pr) => row(pr))}
                                                    </ul>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    ))}
                </div>
            )}
        </div>
    );
}
