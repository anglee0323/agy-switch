import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/cn';
import type { ChartPoint } from '../../utils/dashboardUsage';

interface UsageChartProps {
    points: ChartPoint[];
    label: string;
    /** One line describing a bar, shown while it is hovered or reached with the arrow keys. */
    describe: (point: ChartPoint) => string;
}

export default function UsageChart({ points, label, describe }: UsageChartProps) {
    const { t } = useTranslation();
    const [active, setActive] = useState<number | null>(null);
    const max = Math.max(...points.map(point => point.total_tokens), 1);
    // At most seven labels, so they never touch in a narrow window.
    const step = Math.ceil(points.length / 7);
    const onKeyDown = (event: KeyboardEvent) => {
        const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (!move) return;
        event.preventDefault();
        setActive(index => index === null ? (move > 0 ? 0 : points.length - 1) : Math.max(0, Math.min(points.length - 1, index + move)));
    };

    return (
        <div className="px-5 pb-3">
            <p className="h-5 truncate text-xs text-muted" aria-live="polite" data-chart-detail>
                {active === null || !points[active] ? t('local_dashboard.chart_hint') : describe(points[active])}
            </p>
            <div role="group" aria-label={label} tabIndex={0} onKeyDown={onKeyDown} onBlur={() => setActive(null)} onMouseLeave={() => setActive(null)} className="mt-1 flex h-24 rounded border-b border-line">
                {points.map((point, index) => (
                    <div key={point.key} data-chart-point={point.key} className="group flex h-full min-w-0 flex-1 items-end justify-center px-px sm:px-0.5" onMouseEnter={() => setActive(index)}>
                        <div
                            className={cn('w-full max-w-9 rounded-t-[3px]', point.total_tokens ? 'bg-accent' : 'bg-track', active !== null && active !== index && 'opacity-50')}
                            style={{ height: point.total_tokens ? `${Math.max(point.total_tokens / max * 100, 3)}%` : 2 }}
                        />
                    </div>
                ))}
            </div>
            <div className="mt-1 flex text-xs text-muted" aria-hidden>
                {points.map((point, index) => (
                    <span key={point.key} className="flex min-w-0 flex-1 justify-center">{index % step === 0 && <span className="whitespace-nowrap">{point.label}</span>}</span>
                ))}
            </div>
        </div>
    );
}
