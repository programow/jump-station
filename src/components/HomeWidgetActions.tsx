import { type ReactNode, createContext, useContext } from 'react';
import { createPortal } from 'react-dom';

export const HomeWidgetActionTarget = createContext<HTMLElement | null | undefined>(undefined);

/** Place compact panel actions in the widget header, alongside its open-page button. */
export function HomeWidgetActions({ children }: { children: ReactNode }) {
    const target = useContext(HomeWidgetActionTarget);
    if (target === undefined) return children;
    return target && createPortal(children, target);
}
