import { useState, useEffect } from 'react';
import { CheckCircle, XCircle, Info, AlertTriangle, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/cn';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface ToastProps {
    id: string;
    message: string;
    type: ToastType;
    duration?: number;
    onClose: (id: string) => void;
}

const STYLES = {
    success: { Icon: CheckCircle, tone: 'text-ok-text' },
    error: { Icon: XCircle, tone: 'text-bad-text' },
    warning: { Icon: AlertTriangle, tone: 'text-warn-text' },
    info: { Icon: Info, tone: 'text-accent' },
} as const;

const Toast = ({ id, message, type, duration = 3000, onClose }: ToastProps) => {
    const { t } = useTranslation();
    const [isVisible, setIsVisible] = useState(false);

    useEffect(() => {
        requestAnimationFrame(() => setIsVisible(true));

        if (duration > 0) {
            const timer = setTimeout(() => {
                setIsVisible(false);
                setTimeout(() => onClose(id), 200);
            }, duration);
            return () => clearTimeout(timer);
        }
    }, [duration, id, onClose]);

    const close = () => { setIsVisible(false); setTimeout(() => onClose(id), 200); };
    const { Icon, tone } = STYLES[type];

    return (
        <div
            role={type === 'error' ? 'alert' : 'status'}
            className={cn('flex w-[320px] max-w-[calc(100vw-32px)] items-start gap-2.5 rounded-lg bg-surface py-2.5 pl-3.5 pr-2 text-fg shadow-[0_8px_24px_rgb(0_0_0/0.22)] transition duration-200 ease-out dark:bg-track', isVisible ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0')}
        >
            <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', tone)} aria-hidden />
            <p className="min-w-0 flex-1 break-words text-sm">{message}</p>
            <button type="button" onClick={close} aria-label={t('common.close')} className="shrink-0 rounded p-0.5 text-muted hover:text-fg">
                <X className="h-4 w-4" aria-hidden />
            </button>
        </div>
    );
};

export default Toast;
