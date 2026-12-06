import { DEFAULT_FREE_MODELS, isFreeTierModel, isPaidOnlyModel, sortModels } from '../lib/gemini';

interface ModelSelectProps {
  id?: string;
  value: string;
  /** Models available to the key; falls back to well-known free-tier models when empty. */
  models: string[];
  onChange: (model: string) => void;
  /** Only offer free-tier models (plus the current one). */
  freeOnly?: boolean;
}

export default function ModelSelect({ id, value, models, onChange, freeOnly }: ModelSelectProps) {
  const all = sortModels([value, ...(models.length ? models : DEFAULT_FREE_MODELS)].filter(Boolean));
  const free = all.filter(isFreeTierModel);
  const other = all.filter((m) => !isFreeTierModel(m) && (!freeOnly || m === value));
  return (
    <select id={id} className="model-select" value={value} onChange={(e) => onChange(e.target.value)}>
      {free.length > 0 && (
        <optgroup label="Free tier">
          {free.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </optgroup>
      )}
      {other.length > 0 && (
        <optgroup label="Other models">
          {other.map((m) => (
            <option key={m} value={m}>
              {m}
              {isPaidOnlyModel(m) ? ' (paid only)' : ''}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
