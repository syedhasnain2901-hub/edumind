interface ProgressStepsProps {
  currentStep: number;
  totalSteps: number;
  labelPrefix?: string;
  steps?: readonly string[];
  variant?: 'light' | 'dark';
}

export function ProgressSteps({
  currentStep,
  totalSteps,
  labelPrefix = 'Step',
  steps,
  variant = 'light',
}: ProgressStepsProps) {
  const pct = Math.min(100, Math.max(0, Math.round((currentStep / Math.max(1, totalSteps)) * 100)));
  const isDark = variant === 'dark';

  return (
    <div className="flex flex-col gap-sm w-full">
      <div
        className={`flex items-center justify-between text-label-sm ${
          isDark ? 'text-on-dark-muted' : 'text-on-surface-variant'
        }`}
      >
        <span>
          {labelPrefix} {currentStep} of {totalSteps}
        </span>
        <span className="tabular-nums">{pct}%</span>
      </div>
      <div
        className={`w-full h-2.5 rounded-full overflow-hidden ${
          isDark ? 'bg-on-primary/15' : 'bg-surface-variant'
        }`}
      >
        <div
          className="h-full rounded-full bg-accent transition-all duration-standard ease-standard"
          style={{ width: `${pct}%` }}
        />
      </div>

      {steps && steps.length > 0 && (
        <ol className="grid grid-cols-2 sm:grid-cols-5 gap-xs pt-xs" aria-label="Processing stages">
          {steps.map((stepLabel, idx) => {
            const stepNum = idx + 1;
            const isDone = stepNum < currentStep || (currentStep >= totalSteps && stepNum === totalSteps);
            const isActive = stepNum === currentStep && currentStep < totalSteps;

            return (
              <li
                key={stepLabel}
                className={`flex items-center justify-center gap-xs rounded-full px-sm py-xs font-label text-label-sm ${
                  isDone
                    ? 'bg-accent text-on-accent'
                    : isActive
                      ? 'bg-secondary text-on-secondary'
                      : isDark
                        ? 'border border-secondary/35 text-on-dark-muted'
                        : 'border border-surface-variant text-on-surface-variant'
                }`}
              >
                <span className="material-symbols-outlined text-body-sm" aria-hidden="true">
                  {isDone ? 'check_circle' : isActive ? 'autorenew' : 'radio_button_unchecked'}
                </span>
                <span>{stepLabel}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
