import { useI18n } from '../lib/i18n';
import { compareHash, repoHash } from '../lib/routes';

interface CompareBarProps {
  compare: string[];
  onRemove: (fullName: string) => void;
  onClear: () => void;
}

export function CompareBar({ compare, onRemove, onClear }: CompareBarProps) {
  const { t } = useI18n();
  if (compare.length === 0) return null;
  const ready = compare.length >= 2;
  return (
    <div className="compare-bar" role="region" aria-label={t('compareBar.region')}>
      <div className="compare-bar-inner">
        <div className="compare-bar-items">
          <span className="compare-bar-title">
            {t('compareBar.title', { count: compare.length })}
          </span>
          {compare.map((name) => (
            <span className="compare-chip" key={name}>
              <a href={repoHash(name)}>{name}</a>
              <button
                type="button"
                className="compare-chip-remove"
                aria-label={t('compareBar.removeAria', { name })}
                onClick={() => onRemove(name)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="compare-bar-actions">
          <button type="button" className="btn-link" onClick={onClear}>
            {t('compareBar.clear')}
          </button>
          {ready ? (
            <a className="btn btn-primary compare-go" href={compareHash(compare)}>
              {t('compareBar.go')}
            </a>
          ) : (
            <span
              className="btn compare-go is-disabled"
              aria-disabled="true"
              title={t('compareBar.atLeastTwo')}
            >
              {t('compareBar.selectMore')}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
