import { useTranslation } from 'react-i18next';
import type { ModelTrial } from '@notchshare/../sdk/candidate';

export function TrialStatus({trial}:{trial?:ModelTrial}) {
  const { t } = useTranslation();
  const key = trial?.remaining === 0 ? 'trialEnded'
    : trial?.available === false ? 'trialUnavailable'
    : trial?.remaining == null ? 'trialPending'
    : trial.mode === 'daily' ? 'trialDaily' : 'trialLeft';
  return <span className="notch-trial-quota" data-trial-remaining={trial?.remaining ?? ''} role="status">
    {t('notchModels.' + key, {left:trial?.remaining, limit:trial?.limit})}
  </span>;
}
