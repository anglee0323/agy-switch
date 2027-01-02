import { useEffect, useRef, type ReactNode, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/cn';

interface DialogProps {
    title: string;
    titleId: string;
    children: ReactNode;
    footer?: ReactNode;
    /** Called by Escape, the backdrop and the close button. Omit it when the choice is mandatory. */
    onClose?: () => void;
    closeOnBackdrop?: boolean;
    className?: string;
    headerExtra?: ReactNode;
    showClose?: boolean;
}

const FOCUSABLE = 'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';

/** The one modal shell: backdrop, focus trap, Escape and returning focus to the opener. */
export default function Dialog({ title, titleId, children, footer, onClose, closeOnBackdrop = true, className, headerExtra, showClose = false }: DialogProps) {
    const { t } = useTranslation();
    const panel = useRef<HTMLElement>(null);

    useEffect(() => {
        const opener = document.activeElement as HTMLElement | null;
        if (!panel.current?.contains(document.activeElement)) {
            (panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current)?.focus();
        }
        return () => { if (opener?.isConnected) opener.focus(); };
    }, []);

    // A focused button that becomes disabled drops focus to the page; take it back.
    useEffect(() => { if (document.activeElement === document.body) panel.current?.focus(); });

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && onClose) { event.stopPropagation(); onClose(); return; }
        if (event.key !== 'Tab' || !panel.current) return;
        const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(item => item.offsetParent !== null);
        if (!items.length) { event.preventDefault(); return; }
        const first = items[0], last = items[items.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === panel.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    };

    return createPortal(
        <div data-dialog className="fixed inset-0 z-[180] flex items-center justify-center p-4">
            <div data-dialog-backdrop className="absolute inset-0 bg-black/45" onClick={closeOnBackdrop ? onClose : undefined} />
            <div data-tauri-drag-region className="absolute inset-x-0 top-0 h-4" />
            <section
                ref={panel}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                onKeyDown={onKeyDown}
                className={cn('relative flex max-h-full w-full max-w-sm flex-col rounded-xl bg-surface text-fg shadow-[0_16px_48px_rgb(0_0_0/0.3)] outline-none', className)}
            >
                <header className="flex items-center gap-3 px-5 pb-1 pt-4">
                    <h2 id={titleId} className="min-w-0 flex-1">{title}</h2>
                    {headerExtra}
                    {showClose && onClose && (
                        <button type="button" className="btn btn-ghost btn-icon" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
                            <X className="h-4 w-4" aria-hidden />
                        </button>
                    )}
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2">{children}</div>
                {footer && <footer className="flex justify-end gap-2 px-5 pb-4 pt-2">{footer}</footer>}
            </section>
        </div>,
        document.body,
    );
}
