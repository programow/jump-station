import { invoke } from '@tauri-apps/api/core';
import {
    ArrowDown,
    ArrowUp,
    Check,
    ChevronDown,
    Download,
    ExternalLink,
    GitPullRequest,
    Plus,
    RefreshCw,
    Search,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
    checkGitHub,
    setRepositoryFilter,
    useGitHubList,
    useGitHubStatus,
    useRepositoryFilters,
} from '../lib/github';
import { useCachedList } from '../lib/listCache';
import './GitHubSettings.css';

export function GitHubSettings() {
    const { status, error: statusError } = useGitHubStatus();
    const login = status?.login;
    const [orgs, save] = useGitHubList(login, 'orgs');
    const filters = useRepositoryFilters(login);
    const [expanded, setExpanded] = useState<string>();
    const openOrg = expanded ?? orgs[0]?.toLowerCase();
    const [names, setNames] = useState<string[]>([]);
    const [custom, setCustom] = useState('');
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [waiting, setWaiting] = useState(false);
    const [reload, setReload] = useState(0);
    const [orgError, setOrgError] = useState('');

    // biome-ignore lint/correctness/useExhaustiveDependencies: Reload is an explicit refresh of organization membership.
    useEffect(() => {
        setNames([]);
        setOrgError('');
        if (!login) return;
        let current = true;
        void invoke<string[]>('github_organizations').then(
            (values) => {
                if (current) setNames(values);
            },
            (err) => {
                if (current) setOrgError(String(err));
            },
        );
        return () => {
            current = false;
        };
    }, [login, reload]);

    useEffect(() => {
        if (!waiting || login) return;
        const poll = () => {
            void checkGitHub(true);
        };
        const interval = window.setInterval(poll, 5000);
        window.addEventListener('focus', poll);
        return () => {
            window.clearInterval(interval);
            window.removeEventListener('focus', poll);
        };
    }, [waiting, login]);

    async function act(command: 'install_github_cli' | 'login_github') {
        setBusy(command);
        setError('');
        try {
            await invoke(command);
            if (command === 'login_github') setWaiting(true);
            await checkGitHub(true);
        } catch (err) {
            setError(String(err));
        } finally {
            setBusy('');
        }
    }
    function toggle(name: string) {
        const key = name.toLowerCase();
        if (orgs.some((org) => org.toLowerCase() === key)) {
            if (openOrg === key) setExpanded(undefined);
            save((list) => list.filter((org) => org.toLowerCase() !== key));
        } else {
            save((list) => [...list, name]);
            setExpanded(key);
        }
    }
    function move(name: string, by: number) {
        save((list) => {
            const index = list.indexOf(name);
            const next = index + by;
            if (index >= 0 && next >= 0 && next < list.length) {
                list.splice(index, 1);
                list.splice(next, 0, name);
            }
            return list;
        });
    }
    function add(event: React.FormEvent) {
        event.preventDefault();
        const name = custom.trim();
        if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(name)) {
            setError('Enter an organization name, such as github.');
            return;
        }
        save((list) =>
            list.some((o) => o.toLowerCase() === name.toLowerCase()) ? list : [...list, name],
        );
        setExpanded(name.toLowerCase());
        setCustom('');
        setError('');
    }
    const unselected = names.filter(
        (name) => !orgs.some((o) => o.toLowerCase() === name.toLowerCase()),
    );
    return (
        <section className="gh-settings" aria-label="GitHub">
            <header className="gh-settings-header">
                <GitPullRequest size={19} />
                <h3>GitHub</h3>
                {login && (
                    <span className="gh-account">
                        <Check size={13} /> @{login}
                    </span>
                )}
                <button
                    type="button"
                    className="gh-icon"
                    aria-label="Refresh GitHub connection"
                    title="Refresh GitHub connection"
                    onClick={() => {
                        void checkGitHub(true);
                        setReload((value) => value + 1);
                    }}
                >
                    <RefreshCw size={15} />
                </button>
            </header>
            {(statusError || error) && (
                <p className="panel-error" role="alert">
                    {error || statusError}
                </p>
            )}
            {!status ? (
                !statusError && <p>Checking GitHub CLI…</p>
            ) : !status.installed ? (
                <>
                    <p>Install GitHub CLI to see pull requests from your organizations.</p>
                    <button
                        type="button"
                        className="gh-action"
                        disabled={!!busy}
                        onClick={() => void act('install_github_cli')}
                    >
                        <Download size={15} />
                        {busy ? 'Installing GitHub CLI…' : 'Install GitHub CLI'}
                    </button>
                </>
            ) : !login ? (
                <>
                    <p>
                        {waiting
                            ? 'Finish GitHub sign-in in Terminal, then return here.'
                            : 'Connect your GitHub account to choose organizations.'}
                    </p>
                    <button
                        type="button"
                        className="gh-action"
                        disabled={!!busy}
                        onClick={() => void act('login_github')}
                    >
                        <ExternalLink size={15} />
                        {waiting ? 'Reopen sign-in' : 'Sign in to GitHub'}
                    </button>
                </>
            ) : (
                <>
                    <h4>Organizations</h4>
                    <p>Choose organizations, then pick which repositories to follow.</p>
                    {orgError && (
                        <p role="alert" className="panel-error">
                            {orgError}
                        </p>
                    )}
                    <ul className="gh-orgs">
                        {[...orgs, ...unselected].map((name) => {
                            const key = name.toLowerCase();
                            const index = orgs.indexOf(name);
                            const selected = filters.get(key);
                            const open = openOrg === key && index >= 0;
                            return (
                                <li key={key}>
                                    <div className="gh-org-row">
                                        <label>
                                            <input
                                                type="checkbox"
                                                checked={index >= 0}
                                                onChange={() => toggle(name)}
                                            />{' '}
                                            {name}
                                        </label>
                                        {index >= 0 && (
                                            <button
                                                type="button"
                                                className="gh-repo-toggle"
                                                aria-expanded={open}
                                                aria-label={`Choose repositories for ${name}`}
                                                onClick={() => setExpanded(open ? '' : key)}
                                            >
                                                {selected === null
                                                    ? 'All repos'
                                                    : selected?.length
                                                      ? `${selected.length} selected`
                                                      : 'Choose repos'}{' '}
                                                <ChevronDown size={14} />
                                            </button>
                                        )}
                                        {index >= 0 && orgs.length > 1 && (
                                            <>
                                                <button
                                                    type="button"
                                                    className="gh-icon"
                                                    aria-label={`Move ${name} up`}
                                                    disabled={!index}
                                                    onClick={() => move(name, -1)}
                                                >
                                                    <ArrowUp size={14} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="gh-icon"
                                                    aria-label={`Move ${name} down`}
                                                    disabled={index === orgs.length - 1}
                                                    onClick={() => move(name, 1)}
                                                >
                                                    <ArrowDown size={14} />
                                                </button>
                                            </>
                                        )}
                                    </div>
                                    {open && (
                                        <RepositoryPicker
                                            key={`${login}/${name}`}
                                            login={login}
                                            owner={name}
                                            selected={selected}
                                            focusSearch={expanded === key}
                                        />
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    <form className="gh-add" onSubmit={add}>
                        <input
                            type="text"
                            aria-label="GitHub organization name"
                            placeholder="Organization name"
                            value={custom}
                            onChange={(e) => setCustom(e.target.value)}
                        />
                        <button type="submit" disabled={!custom.trim()} className="gh-action">
                            <Plus size={15} /> Add
                        </button>
                    </form>
                </>
            )}
        </section>
    );
}

function RepositoryPicker({
    login,
    owner,
    selected = [],
    focusSearch,
}: { login: string; owner: string; selected?: string[] | null; focusSearch: boolean }) {
    const [query, setQuery] = useState('');
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (focusSearch) input.current?.focus();
    }, [focusSearch]);
    const [limit, setLimit] = useState(50);
    const { data, loading, error, refresh } = useCachedList<string[]>(
        `github:repos:${login.toLowerCase()}:${owner.toLowerCase()}`,
        () => invoke('github_repositories', { login, owner }),
    );
    const names = new Map((selected ?? []).map((name) => [name, name]));
    for (const name of data ?? []) names.set(name.toLowerCase(), name);
    const checked = new Set(selected ?? names.keys());
    const search = query.trim().toLowerCase();
    const matches = [...names.values()]
        .filter((name) => name.toLowerCase().includes(search))
        .sort((a, b) => a.localeCompare(b));
    return (
        <fieldset className="gh-picker" aria-label={`Repositories for ${owner}`}>
            <label className="gh-repo-search">
                <Search size={15} aria-hidden="true" />
                <input
                    ref={input}
                    type="search"
                    aria-label={`Search repositories in ${owner}`}
                    placeholder="Find a repository…"
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setLimit(50);
                    }}
                />
            </label>
            {error && (
                <p role="alert" className="panel-error">
                    {error}{' '}
                    <button type="button" onClick={() => void refresh()}>
                        Retry
                    </button>
                </p>
            )}
            {(loading || (!data && !error)) && <output>Loading repositories…</output>}
            <div className="gh-repo-list">
                {matches.slice(0, limit).map((name) => {
                    const key = name.toLowerCase();
                    return (
                        <label key={key}>
                            <input
                                type="checkbox"
                                checked={checked.has(key)}
                                onChange={(e) =>
                                    setRepositoryFilter(
                                        login,
                                        owner,
                                        e.target.checked
                                            ? [...checked, key]
                                            : [...checked].filter((r) => r !== key),
                                    )
                                }
                            />
                            {name}
                        </label>
                    );
                })}
                {matches.length > limit && (
                    <button
                        className="gh-action"
                        type="button"
                        onClick={() => setLimit(limit + 50)}
                    >
                        Show more repositories
                    </button>
                )}
            </div>
            {data && !matches.length && !error && !loading && (
                <p>{search ? 'No matching repositories.' : 'No repositories available.'}</p>
            )}
            <div className="gh-repo-actions">
                {!search && selected !== null && (
                    <button
                        type="button"
                        title={`Follow every current and future repository in ${owner}`}
                        onClick={() => setRepositoryFilter(login, owner, null)}
                    >
                        Follow all repositories
                    </button>
                )}
                {(selected === null || selected.length > 0) && (
                    <button type="button" onClick={() => setRepositoryFilter(login, owner, [])}>
                        Clear selection
                    </button>
                )}
            </div>
        </fieldset>
    );
}
