// Work with the live controls so disabled, removed and newly loaded items are
// reflected in the very next keystroke. Enter stays native to the focused item.
function controls(root: Element) {
    return Array.from(
        root.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select'),
    ).filter(
        (el) =>
            !el.matches(':disabled, [type="hidden"]') &&
            !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
            el.checkVisibility?.() !== false,
    );
}

function step<T>(items: T[], current: T | null, backwards: boolean) {
    const index = current === null ? -1 : items.indexOf(current);
    if (index < 0) return backwards ? items.at(-1) : items[0];
    return items[(index + (backwards ? -1 : 1) + items.length) % items.length];
}

function widgetItems(widget: HTMLElement) {
    const items = controls(widget);
    const header = widget.querySelector('header');
    const content = items.filter((el) => !header?.contains(el));
    if (!content.length) return items; // Open the full page from an empty widget.
    // The compact music player is visually above its library.
    return [
        ...content.filter((el) => el.closest('.music-bar')),
        ...content.filter((el) => !el.closest('.music-bar')),
        ...items.filter((el) => el.closest('.home-widget-tools')),
    ];
}

export function navigateOverlayItems(event: KeyboardEvent, home: boolean) {
    const main = document.querySelector('.center-main');
    if (!main) return;
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const widget = focused?.closest<HTMLElement>('.home-widget') ?? null;
    const backwards = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    let next: HTMLElement | undefined;
    if (home && event.key.toLowerCase() === 'w') {
        const widgets = Array.from(main.querySelectorAll<HTMLElement>('.home-widget'));
        const target = step(widgets, widget, event.shiftKey);
        if (target) {
            const items = widgetItems(target);
            next = items.find((el) => el.matches('.music-bar-play')) ?? items[0];
        }
    } else if (event.key.startsWith('Arrow')) {
        if (
            focused?.matches('input[type="range"]') &&
            ['ArrowLeft', 'ArrowRight'].includes(event.key)
        )
            return;
        if (home) {
            const target = widget ?? main.querySelector<HTMLElement>('.home-widget');
            if (target) {
                const items = widgetItems(target);
                const prRow = focused?.closest('.home-prs li');
                if (prRow && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                    next = step(
                        items.filter((el) => el.matches('.home-pr-open')),
                        prRow.querySelector<HTMLElement>('.home-pr-open'),
                        backwards,
                    );
                } else {
                    next = step(items, focused, backwards);
                }
            }
        } else {
            const items = controls(main);
            // Move vertically between rows, and horizontally through their actions.
            const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
            const row = '.pr-item, .auth-card';
            const primary = '.pr-row, .auth-code';
            const stops = vertical
                ? items.filter(
                      (el) =>
                          !el.matches('[draggable="true"]') &&
                          (!el.closest(row) || el.matches(primary)),
                  )
                : items;
            const current = vertical
                ? (focused?.closest(row)?.querySelector<HTMLElement>(primary) ?? focused)
                : focused;
            const card = focused?.closest<HTMLElement>('.auth-card');
            if (vertical && card?.parentElement) {
                const cards = Array.from(card.parentElement.children);
                const columns =
                    Number(getComputedStyle(card).getPropertyValue('--auth-columns')) || 1;
                const target = cards[cards.indexOf(card) + (backwards ? -columns : columns)];
                next = target?.querySelector<HTMLElement>('.auth-code:not(:disabled)') ?? undefined;
            }
            if (!backwards && focused?.closest('.center-nav')) {
                next = items.find((el) =>
                    el.matches(
                        '.pr-row, .auth-code, .music-bar-play, .calendar-event-action, .bluetooth-device-action',
                    ),
                );
            }
            next ??= step(stops, current, backwards);
        }
    } else if (event.key === 'Enter' && focused?.matches('input[type="checkbox"]')) {
        event.preventDefault();
        focused.click();
    }
    if (next) {
        event.preventDefault();
        next.focus();
    }
}
