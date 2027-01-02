import { useConfigStore } from '../../stores/useConfigStore';
import { DEFAULT_MENU_BAR_PREFERENCES } from '../../types/config';
import { quotaTone } from '../../utils/menuBarOverview';
import { cn } from '../../utils/cn';

const FILL = { healthy: 'bg-ok', warning: 'bg-warn', critical: 'bg-bad', unknown: 'bg-track' } as const;
const TEXT = { healthy: 'text-fg', warning: 'text-warn-text', critical: 'text-bad-text', unknown: 'text-muted' } as const;

/** One colour rule for every remaining-quota value, including the user's own thresholds. */
export function useQuotaTone() {
    const preferences = useConfigStore(state => state.config?.menu_bar) ?? DEFAULT_MENU_BAR_PREFERENCES;
    return (value: number | null) => quotaTone(value, preferences);
}

export const quotaTextClass = (tone: keyof typeof TEXT) => TEXT[tone];

export function Meter({ value, label, className }: { value: number | null; label: string; className?: string }) {
    const tone = useQuotaTone()(value);
    const base = 'h-[5px] min-w-0 overflow-hidden rounded-full';
    // A meter must have a value, so a missing observation is an empty space with a name.
    if (value === null) return <div role="img" aria-label={`${label}: —`} className={cn(base, className)} />;
    return (
        <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} className={cn(base, 'bg-track', className)}>
            <div className={cn('h-full rounded-full transition-[width] duration-300', FILL[tone])} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
        </div>
    );
}
