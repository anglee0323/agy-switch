import { cn } from '../../utils/cn';

export interface SegmentedOption<T extends string> {
    value: T;
    label: string;
    count?: number;
    title?: string;
}

interface SegmentedProps<T extends string> {
    label: string;
    options: SegmentedOption<T>[];
    value: T;
    onChange: (value: T) => void;
    disabled?: boolean;
}

export const SEGMENT_TRACK = 'inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-sunk p-0.5';
export const segmentClass = (selected: boolean) => cn(
    'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50',
    selected ? 'bg-surface font-semibold text-fg shadow-sm dark:bg-track' : 'text-muted hover:text-fg',
);

export default function Segmented<T extends string>({ label, options, value, onChange, disabled }: SegmentedProps<T>) {
    return (
        <div role="group" aria-label={label} className={SEGMENT_TRACK}>
            {options.map(option => (
                <button
                    key={option.value}
                    type="button"
                    aria-pressed={option.value === value}
                    title={option.title}
                    disabled={disabled}
                    className={segmentClass(option.value === value)}
                    onClick={() => onChange(option.value)}
                >
                    {option.label}
                    {option.count !== undefined && <span className="font-normal text-muted">{option.count}</span>}
                </button>
            ))}
        </div>
    );
}
