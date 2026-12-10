'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { LABEL_SIZES, type LabelSize } from '@/lib/asset-tracking';

const FIELDS = [
  { value: 'name', label: 'Name' },
  { value: 'location', label: 'Location' },
  { value: 'company', label: 'Company name' },
] as const;

/** Label size, what else each label shows, and how many places of a partly used A4 sheet to leave empty. */
export function LabelOptions({ size, skip, show, count }: { size: LabelSize; skip: number; show: string[]; count: number }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    router.replace(`${path}?${next}`);
  };
  const toggle = (field: string) => {
    const now = new Set(show);
    if (now.has(field)) now.delete(field);
    else now.add(field);
    set({ show: [...now].join(',') || ',' });
  };
  return (
    <div className="asset-label-options">
      <SelectField
        id="label-size"
        label="Labels"
        value={size}
        onChange={(v) => set({ size: v, skip: '' })}
        options={(Object.keys(LABEL_SIZES) as LabelSize[]).map((k) => ({ value: k, label: LABEL_SIZES[k].label }))}
      />
      {size === 'a4-3x8' ? (
        <TextField
          id="label-skip"
          label="Skip used labels"
          type="number"
          min={0}
          max={23}
          value={String(skip)}
          onChange={(e) => set({ skip: e.target.value === '0' ? '' : e.target.value })}
        />
      ) : null}
      <fieldset className="asset-label-fields">
        <legend>Also show</legend>
        {FIELDS.map((f) => (
          <label key={f.value} className="asset-check">
            <input type="checkbox" checked={show.includes(f.value)} onChange={() => toggle(f.value)} /> {f.label}
          </label>
        ))}
      </fieldset>
      <span className="asset-muted">{count === 1 ? '1 label' : `${count} labels`}</span>
    </div>
  );
}
