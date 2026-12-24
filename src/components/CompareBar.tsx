import { compareHash, repoHash } from '../lib/routes';

interface CompareBarProps {
  compare: string[];
  onRemove: (fullName: string) => void;
  onClear: () => void;
}

export function CompareBar({ compare, onRemove, onClear }: CompareBarProps) {
  if (compare.length === 0) return null;
  const ready = compare.length >= 2;
  return (
    <div className="compare-bar" role="region" aria-label="待对比项目">
      <div className="compare-bar-inner">
        <div className="compare-bar-items">
          <span className="compare-bar-title">对比篮 {compare.length}/3</span>
          {compare.map((name) => (
            <span className="compare-chip" key={name}>
              <a href={repoHash(name)}>{name}</a>
              <button
                type="button"
                className="compare-chip-remove"
                aria-label={`移除 ${name}`}
                onClick={() => onRemove(name)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="compare-bar-actions">
          <button type="button" className="btn-link" onClick={onClear}>
            清空
          </button>
          {ready ? (
            <a className="btn btn-primary compare-go" href={compareHash(compare)}>
              对比 →
            </a>
          ) : (
            <span className="btn compare-go is-disabled" aria-disabled="true" title="至少选择 2 个项目">
              再选 1 个即可对比
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
