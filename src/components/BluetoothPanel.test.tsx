import { invoke } from '@tauri-apps/api/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BluetoothPanel } from './BluetoothPanel';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const headphones = {
    name: 'Studio headphones',
    address: '11:22:33:44:55:66',
    kind: 'audio',
    connected: false,
};
const keyboard = {
    name: 'Desk keyboard',
    address: '77:88:99:AA:BB:CC',
    kind: 'peripheral',
    connected: true,
};
const snapshot = { powered: true, devices: [headphones, keyboard] };
const native = vi.mocked(invoke);

beforeEach(() => {
    native.mockReset();
});

describe('BluetoothPanel', () => {
    it('shows actual device state and can connect and disconnect by address', async () => {
        let connected = false;
        const user = userEvent.setup();
        native.mockImplementation(async (command, args) => {
            if (command === 'set_bluetooth_device_connected') {
                connected = (args as { connected: boolean }).connected;
                return;
            }
            return { powered: true, devices: [{ ...headphones, connected }, keyboard] };
        });
        render(<BluetoothPanel />);
        const available = await screen.findByRole('list', { name: 'Disconnected' });
        const button = within(available).getByRole('button', { name: 'Connect Studio headphones' });
        const active = screen.getByRole('list', { name: 'Connected' });
        expect(
            within(active).getByRole('button', { name: 'Disconnect Desk keyboard' }),
        ).toBeVisible();
        await user.click(button);
        const disconnect = await within(active).findByRole('button', {
            name: 'Disconnect Studio headphones',
        });
        expect(native).toHaveBeenCalledWith('set_bluetooth_device_connected', {
            address: headphones.address,
            connected: true,
        });
        expect(disconnect).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(
            await screen.findByRole('button', { name: 'Connect Studio headphones' }),
        ).toHaveFocus();
        expect(native).toHaveBeenCalledWith('set_bluetooth_device_connected', {
            address: headphones.address,
            connected: false,
        });
    });

    it('distinguishes identically named devices visually and for keyboard users', async () => {
        const second = { ...headphones, address: '22:33:44:55:66:77' };
        native.mockResolvedValue({ powered: true, devices: [headphones, second] });
        render(<BluetoothPanel />);
        for (const device of [headphones, second]) {
            expect(await screen.findByText(device.address)).toBeVisible();
            expect(
                screen.getByRole('button', {
                    name: `Connect ${device.name} (${device.address})`,
                }),
            ).toBeVisible();
        }
    });

    it('keeps a connection pending through confirmation and allows retry on failure', async () => {
        let fail!: (reason: string) => void;
        native.mockImplementation(async (command) => {
            if (command === 'set_bluetooth_device_connected')
                return new Promise((_, reject) => {
                    fail = reject;
                });
            return snapshot;
        });
        render(<BluetoothPanel />);
        await userEvent.click(
            await screen.findByRole('button', { name: 'Connect Studio headphones' }),
        );
        const pending = screen.getByRole('button', { name: /Connecting.*Studio headphones/ });
        await userEvent.click(pending);
        expect(
            native.mock.calls.filter(([command]) => command === 'set_bluetooth_device_connected'),
        ).toHaveLength(1);
        await act(async () => fail('Device is out of range.'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Device is out of range.');
        expect(screen.getByRole('button', { name: 'Connect Studio headphones' })).toBeEnabled();
    });

    it('refreshes on focus, and an older read cannot replace a confirmed update', async () => {
        let finishOldRead!: (result: typeof snapshot) => void;
        let readCount = 0;
        native.mockImplementation(async (command) => {
            if (command !== 'list_bluetooth_devices') return;
            readCount += 1;
            if (readCount === 2)
                return new Promise((resolve) => {
                    finishOldRead = resolve;
                });
            if (readCount === 1) return snapshot;
            return { ...snapshot, devices: [{ ...headphones, connected: true }] };
        });
        render(<BluetoothPanel />);
        const button = await screen.findByRole('button', { name: 'Connect Studio headphones' });
        fireEvent.focus(window);
        await waitFor(() => expect(readCount).toBe(2));
        await userEvent.click(button);
        expect(
            await screen.findByRole('button', { name: 'Disconnect Studio headphones' }),
        ).toBeVisible();
        await act(async () => finishOldRead(snapshot));
        expect(screen.getByRole('button', { name: 'Disconnect Studio headphones' })).toBeVisible();
    });

    it('offers system settings when access fails and can refresh after granting permission', async () => {
        native
            .mockRejectedValueOnce('Allow Bluetooth in Privacy & Security.')
            .mockResolvedValueOnce(undefined)
            .mockResolvedValue(snapshot);
        render(<BluetoothPanel />);
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Allow Bluetooth in Privacy & Security.',
        );
        await userEvent.click(screen.getByRole('button', { name: 'Open Bluetooth settings' }));
        expect(native).toHaveBeenCalledWith('open_bluetooth_settings');
        await userEvent.click(screen.getByRole('button', { name: 'Refresh devices' }));
        expect(
            await screen.findByRole('button', { name: 'Connect Studio headphones' }),
        ).toBeVisible();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('distinguishes a powered-off radio from an empty paired list', async () => {
        native
            .mockResolvedValueOnce({ powered: false, devices: [keyboard] })
            .mockResolvedValue({ powered: true, devices: [] });
        render(<BluetoothPanel />);
        expect(await screen.findByText('Bluetooth is off')).toBeVisible();
        expect(
            screen.queryByRole('button', { name: 'Disconnect Desk keyboard' }),
        ).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Refresh devices' }));
        expect(await screen.findByText('No paired devices')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Open Bluetooth settings' })).toBeEnabled();
    });
});
