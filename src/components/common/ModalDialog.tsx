import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import Dialog from '../ui/Dialog';

interface ModalDialogProps {
    isOpen: boolean;
    title: string;
    message?: string;
    children?: React.ReactNode;
    /** `info` has a single button; `confirm` also offers cancel. */
    type?: 'confirm' | 'info';
    onConfirm: () => void;
    onCancel?: () => void;
    confirmText?: string;
    cancelText?: string;
    isDestructive?: boolean;
    /** Clicking outside or pressing Escape cancels by default; set false when cancel is a real choice. */
    dismissOnBackdrop?: boolean;
}

export default function ModalDialog({
    isOpen, title, message, children, type = 'confirm', onConfirm, onCancel,
    confirmText, cancelText, isDestructive = false, dismissOnBackdrop = true,
}: ModalDialogProps) {
    const { t } = useTranslation();
    const titleId = useId();
    if (!isOpen) return null;

    const cancel = type === 'confirm' ? onCancel : undefined;
    return (
        <Dialog
            title={title}
            titleId={titleId}
            onClose={dismissOnBackdrop ? cancel : undefined}
            footer={<>
                {cancel && <button type="button" className="btn" onClick={cancel}>{cancelText || t('common.cancel')}</button>}
                <button type="button" data-autofocus={isDestructive ? undefined : ''} className={`btn ${isDestructive ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>
                    {confirmText || t('common.confirm')}
                </button>
            </>}
        >
            {children ?? <p className="whitespace-pre-line break-words text-sm leading-relaxed text-muted">{message}</p>}
        </Dialog>
    );
}
