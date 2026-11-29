import { invoke } from '@tauri-apps/api/core';
import {
    ArrowUpRight,
    Bluetooth,
    BluetoothConnected,
    BluetoothOff,
    Headphones,
    Laptop,
    LoaderCircle,
    MousePointer2,
    RefreshCw,
    Smartphone,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import './BluetoothPanel.css';

const deviceKinds = {
    audio: { icon: Headphones, label: 'Audio device' },
    computer: { icon: Laptop, label: 'Computer' },
    peripheral: { icon: MousePointer2, label: 'Input device' },
    phone: { icon: Smartphone, label: 'Phone' },
    other: { icon: Bluetooth, label: 'Bluetooth device' },
};

interface Device {
    address: string;
    name: string;
    connected: boolean;
    kind?: keyof typeof deviceKinds;
}

interface DeviceList {
    powered: boolean;
    devices: Device[];
}

function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

function DeviceRow({
    device,
    duplicateName,
    target,
    onChange,
}: {
    device: Device;
    duplicateName: boolean;
    target: boolean | undefined;
    onChange: (device: Device) => Promise<void>;
}) {
    const busy = target !== undefined;
    let action = device.connected ? 'Disconnect' : 'Connect';
    if (busy) action = target ? 'Connecting…' : 'Disconnecting…';
    const kind = deviceKinds[device.kind ?? 'other'] ?? deviceKinds.other;
    const Icon = kind.icon === Bluetooth && device.connected ? BluetoothConnected : kind.icon;
    const name = duplicateName ? `${device.name} (${device.address})` : device.name;
    return (
        <li>
            <span className="bluetooth-device-icon">
                <Icon size={18} aria-hidden="true" />
            </span>
            <div className="bluetooth-device-name">
                <strong>{device.name}</strong>
                <small>{duplicateName ? device.address : kind.label}</small>
            </div>
            <button
                type="button"
                className="bluetooth-device-action"
                aria-label={`${action} ${name}`}
                data-device-address={device.address}
                aria-disabled={busy}
                aria-busy={busy}
                onClick={() => void onChange(device)}
            >
                {busy && <LoaderCircle size={12} className="bluetooth-spin" aria-hidden="true" />}
                {action}
            </button>
        </li>
    );
}

export function BluetoothPanel() {
    const [list, setList] = useState<DeviceList | null>(null);
    const [readError, setReadError] = useState('');
    const [actionError, setActionError] = useState('');
    const [refreshing, setRefreshing] = useState(false);
    const [pending, setPending] = useState(new Map<string, boolean>());
    const panel = useRef<HTMLElement>(null);
    const mounted = useRef(false);
    const readVersion = useRef(0);
    const reading = useRef(false);
    const focusedAddress = useRef<string>();
    const changing = useRef(new Map<string, boolean>());

    const refresh = useCallback(async (afterAction = false) => {
        if (reading.current && !afterAction) return;
        const version = ++readVersion.current;
        reading.current = true;
        setRefreshing(true);
        try {
            const result = await invoke<DeviceList>('list_bluetooth_devices');
            if (version !== readVersion.current) return;
            const focused = document.activeElement;
            focusedAddress.current =
                focused instanceof HTMLButtonElement && panel.current?.contains(focused)
                    ? focused.dataset.deviceAddress
                    : undefined;
            setList(result);
            setReadError('');
        } catch (error) {
            if (version === readVersion.current) setReadError(errorMessage(error));
        } finally {
            if (version === readVersion.current) {
                reading.current = false;
                setRefreshing(false);
            }
        }
    }, []);

    useEffect(() => {
        mounted.current = true;
        void refresh();
        const refreshIfVisible = () => {
            if (!document.hidden) void refresh();
        };
        window.addEventListener('focus', refreshIfVisible);
        document.addEventListener('visibilitychange', refreshIfVisible);
        const timer = window.setInterval(refreshIfVisible, 15_000);
        return () => {
            mounted.current = false;
            readVersion.current++;
            reading.current = false;
            window.clearInterval(timer);
            window.removeEventListener('focus', refreshIfVisible);
            document.removeEventListener('visibilitychange', refreshIfVisible);
        };
    }, [refresh]);

    // Moving a row between the two lists remounts its button. Keep keyboard focus on the device.
    useLayoutEffect(() => {
        const address = focusedAddress.current;
        focusedAddress.current = undefined;
        if (list?.powered && address && document.activeElement === document.body) {
            Array.from(
                panel.current?.querySelectorAll<HTMLButtonElement>('[data-device-address]') ?? [],
            )
                .find((button) => button.dataset.deviceAddress === address)
                ?.focus();
        }
    }, [list]);

    async function changeConnection(device: Device) {
        if (changing.current.has(device.address)) return;
        changing.current.set(device.address, !device.connected);
        setPending(new Map(changing.current));
        setActionError('');
        try {
            await invoke('set_bluetooth_device_connected', {
                address: device.address,
                connected: !device.connected,
            });
        } catch (error) {
            if (mounted.current) setActionError(`${device.name} — ${errorMessage(error)}`);
        } finally {
            if (mounted.current) await refresh(true);
            changing.current.delete(device.address);
            if (mounted.current) setPending(new Map(changing.current));
        }
    }

    async function openSettings() {
        setActionError('');
        try {
            await invoke('open_bluetooth_settings');
        } catch (error) {
            if (mounted.current) setActionError(errorMessage(error));
        }
    }

    const devices = list?.devices ?? [];
    const nameCounts = new Map<string, number>();
    for (const device of devices)
        nameCounts.set(device.name, (nameCounts.get(device.name) ?? 0) + 1);
    const groups = [
        { title: 'Connected', connected: true },
        { title: 'Disconnected', connected: false },
    ];
    const error = actionError || readError;

    return (
        <section
            className="panel-content bluetooth-panel"
            aria-label="Bluetooth devices"
            ref={panel}
        >
            <header className="bluetooth-toolbar">
                <h2>Paired devices</h2>
                <div className="bluetooth-tools">
                    <button
                        type="button"
                        title="Refresh devices"
                        aria-label="Refresh devices"
                        disabled={refreshing}
                        className="bluetooth-refresh"
                        onClick={() => {
                            setActionError('');
                            void refresh();
                        }}
                    >
                        <RefreshCw
                            size={15}
                            className={refreshing ? 'bluetooth-spin' : undefined}
                            aria-hidden="true"
                        />
                    </button>
                    <button
                        type="button"
                        title="Open Bluetooth settings"
                        aria-label="Open Bluetooth settings"
                        onClick={() => void openSettings()}
                    >
                        Settings <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                </div>
            </header>
            <div className="bluetooth-scroll">
                {error && (
                    <p className="bluetooth-error" role="alert">
                        {error}
                    </p>
                )}
                {!readError && !list && (
                    <output className="bluetooth-status">Loading devices…</output>
                )}
                {!readError && list && (!list.powered || !devices.length) && (
                    <div className="bluetooth-empty">
                        {list.powered ? (
                            <Bluetooth size={26} aria-hidden="true" />
                        ) : (
                            <BluetoothOff size={26} aria-hidden="true" />
                        )}
                        <strong>{list.powered ? 'No paired devices' : 'Bluetooth is off'}</strong>
                        <p>
                            {list.powered
                                ? 'Pair an accessory in Bluetooth settings.'
                                : 'Turn on Bluetooth in Settings to connect a device.'}
                        </p>
                    </div>
                )}
                {!readError && list?.powered && devices.length > 0 && (
                    <div className="bluetooth-groups">
                        {groups.map(({ title, connected }) => {
                            const members = devices
                                .filter((device) => device.connected === connected)
                                .sort(
                                    (a, b) =>
                                        a.name.localeCompare(b.name) ||
                                        a.address.localeCompare(b.address),
                                );
                            if (!members.length) return null;
                            return (
                                <section
                                    className="bluetooth-group"
                                    key={title}
                                    data-connected={connected}
                                >
                                    <h3>
                                        <span className="bluetooth-dot" aria-hidden="true" />
                                        {title}
                                        <small>{members.length}</small>
                                    </h3>
                                    <ul aria-label={title}>
                                        {members.map((device) => (
                                            <DeviceRow
                                                key={device.address}
                                                device={device}
                                                duplicateName={
                                                    (nameCounts.get(device.name) ?? 0) > 1
                                                }
                                                target={pending.get(device.address)}
                                                onChange={changeConnection}
                                            />
                                        ))}
                                    </ul>
                                </section>
                            );
                        })}
                    </div>
                )}
            </div>
        </section>
    );
}
