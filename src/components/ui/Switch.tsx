import { cn } from '../../utils/cn';

interface SwitchProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    label: string;
    disabled?: boolean;
    id?: string;
    describedBy?: string;
}

export default function Switch({ checked, onChange, label, disabled, id, describedBy }: SwitchProps) {
    return (
        <button
            id={id}
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            aria-describedby={describedBy}
            disabled={disabled}
            onClick={() => onChange(!checked)}
            className={cn(
                'relative h-[22px] w-9 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                checked ? 'bg-accent' : 'bg-muted/70',
            )}
        >
            <span className={cn(
                'absolute left-0.5 top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform duration-150 ease-out',
                checked && 'translate-x-3.5',
            )} />
        </button>
    );
}
