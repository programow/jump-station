import { invoke } from '@tauri-apps/api/core';
import {
    ArrowDown,
    ArrowUp,
    Check,
    Download,
    ExternalLink,
    GitPullRequest,
    Plus,
    RefreshCw,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkGitHub, useGitHubList, useGitHubStatus } from '../lib/github';
import './GitHubSettings.css';

export function GitHubSettings() {
    const { status, error: statusError } = useGitHubStatus();
    const login = status?.login;
    const [orgs, save] = useGitHubList(login, 'orgs');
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
        save((list) =>
            list.some((o) => o.toLowerCase() === name.toLowerCase())
                ? list.filter((o) => o.toLowerCase() !== name.toLowerCase())
                : [...list, name],
        );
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
                    <p>Include pull requests from these organizations in your workspace.</p>
                    {orgError && (
                        <p role="alert" className="panel-error">
                            {orgError}
                        </p>
                    )}
                    <ul className="gh-orgs">
                        {[...orgs, ...unselected].map((name) => {
                            const index = orgs.indexOf(name);
                            return (
                                <li key={name.toLowerCase()}>
                                    <label>
                                        <input
                                            type="checkbox"
                                            checked={index >= 0}
                                            onChange={() => toggle(name)}
                                        />{' '}
                                        {name}
                                    </label>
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
