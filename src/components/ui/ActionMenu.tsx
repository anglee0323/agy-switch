import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Ellipsis, type LucideIcon } from 'lucide-react';
import { cn } from '../../utils/cn';

export interface ActionMenuItem {
    label: string;
    icon: LucideIcon;
    onSelect: () => void;
    disabled?: boolean;
    danger?: boolean;
}

/** A "more actions" button. The menu is a portal, so a scrolling table never clips it. */
export default function ActionMenu({ label, items }: { label: string; items: ActionMenuItem[] }) {
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState({ top: 0, left: 0 });
    const trigger = useRef<HTMLButtonElement>(null);
    const menu = useRef<HTMLDivElement>(null);

    const close = useCallback((restoreFocus: boolean) => {
        setOpen(false);
        if (restoreFocus) trigger.current?.focus();
    }, []);

    useLayoutEffect(() => {
        if (!open || !trigger.current || !menu.current) return;
        const anchor = trigger.current.getBoundingClientRect();
        const { offsetWidth, offsetHeight } = menu.current;
        const below = anchor.bottom + 4;
        setPosition({
            left: Math.max(8, anchor.right - offsetWidth),
            top: below + offsetHeight > window.innerHeight - 8 ? Math.max(8, anchor.top - offsetHeight - 4) : below,
        });
        menu.current.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const outside = (event: PointerEvent) => {
            const target = event.target as Node;
            if (!menu.current?.contains(target) && !trigger.current?.contains(target)) close(false);
        };
        const dismiss = () => close(false);
        document.addEventListener('pointerdown', outside);
        document.addEventListener('scroll', dismiss, true);
        window.addEventListener('resize', dismiss);
        return () => {
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('scroll', dismiss, true);
            window.removeEventListener('resize', dismiss);
        };
    }, [open, close]);

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
        if (event.key === 'Tab') { close(false); return; }
        const buttons = [...menu.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        buttons[(next + buttons.length) % buttons.length]?.focus();
    };

    return (
        <>
            <button
                ref={trigger}
                type="button"
                className="btn btn-ghost btn-icon"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={label}
                title={label}
                onClick={() => setOpen(value => !value)}
            >
                <Ellipsis className="h-4 w-4" aria-hidden />
            </button>
            {open && createPortal(
                <div
                    ref={menu}
                    role="menu"
                    aria-label={label}
                    style={position}
                    onKeyDown={onKeyDown}
                    className="fixed z-[170] min-w-[168px] rounded-lg bg-surface p-1 shadow-[0_8px_24px_rgb(0_0_0/0.22)] dark:bg-track"
                >
                    {items.map(({ label: text, icon: Icon, onSelect, disabled, danger }) => (
                        <button
                            key={text}
                            type="button"
                            role="menuitem"
                            tabIndex={-1}
                            disabled={disabled}
                            onClick={() => { close(true); onSelect(); }}
                            className={cn(
                                'flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                                danger ? 'text-bad-text hover:bg-bad-soft focus:bg-bad-soft' : 'text-fg hover:bg-sunk focus:bg-sunk',
                            )}
                        >
                            <Icon className="h-4 w-4 shrink-0" aria-hidden />
                            {text}
                        </button>
                    ))}
                </div>,
                document.body,
            )}
        </>
    );
}
