import { getVersion } from '@tauri-apps/api/app';
import { ask } from '@tauri-apps/plugin-dialog';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdaterStatus, UseUpdaterReturn } from '../hooks/useUpdater';

function updateMessage(status: UpdaterStatus) {
    switch (status.kind) {
        case 'idle':
            return '';
        case 'checking':
            return 'Checking for updates…';
        case 'up-to-date':
            return 'You’re on the latest version.';
        case 'available':
            return `Jump Station ${status.version} is available.`;
        case 'downloading':
            return status.progress
                ? `Downloading update… ${Math.round(status.progress * 100)}%`
                : 'Downloading update…';
        case 'installing':
            return 'Installing update… Jump Station will restart.';
        case 'error':
            return status.message;
    }
}

export function UpdateBanner({ status, installAndRestart }: UseUpdaterReturn) {
    if (
        status.kind !== 'available' &&
        status.kind !== 'downloading' &&
        status.kind !== 'installing'
    )
        return null;
    return (
        <div className="update-banner">
            <Download aria-hidden="true" size={16} />
            <output>{updateMessage(status)}</output>
            {status.kind === 'available' && (
                <button type="button" onClick={() => void installAndRestart()}>
                    Install &amp; restart
                </button>
            )}
        </div>
    );
}

export function UpdateSettings({
    updater,
    automatic,
    setAutomatic,
}: {
    updater: UseUpdaterReturn;
    automatic: boolean;
    setAutomatic: (enabled: boolean) => void;
}) {
    const [version, setVersion] = useState('');
    useEffect(() => {
        void getVersion()
            .then(setVersion)
            .catch(() => setVersion('unavailable'));
    }, []);
    const { status, checkForUpdates, installAndRestart } = updater;
    const busy = ['checking', 'downloading', 'installing'].includes(status.kind);
    async function install() {
        if (status.kind !== 'available') return;
        if (
            await ask(`Jump Station will restart to install version ${status.version}.`, {
                title: 'Install update?',
                okLabel: 'Install & restart',
                cancelLabel: 'Cancel',
            })
        ) {
            await installAndRestart();
        }
    }
    return (
        <section className="update-settings" aria-labelledby="version-heading">
            <h2 id="version-heading">Version</h2>
            <span>Installed version: {version || '…'}</span>
            <label>
                <input
                    type="checkbox"
                    checked={automatic}
                    onChange={(e) => setAutomatic(e.target.checked)}
                />{' '}
                Check automatically at startup
            </label>
            <div className="update-actions">
                {status.kind === 'available' && (
                    <button type="button" onClick={() => void install()}>
                        Install &amp; restart
                    </button>
                )}
                <button type="button" disabled={busy} onClick={() => void checkForUpdates()}>
                    Check for updates
                </button>
                <output>{updateMessage(status)}</output>
            </div>
        </section>
    );
}
