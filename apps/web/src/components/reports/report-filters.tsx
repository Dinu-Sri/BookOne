'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/bookone-ui';
import { SelectField } from '@/components/ui/select-field';
import { NONE, PARTS, PART_WORDS, type Part, type PartFilter, type PartOptions } from '@/lib/report-parts';

const LABEL: Record<Part, string> = { location: 'Location', brand: 'Brand', department: 'Department' };

/** Location, brand and department in the address, so Back, print and Excel keep them. A part the company does not use is not shown. */
export function ReportFilters({
  filter,
  options,
  split,
}: {
  filter: PartFilter;
  options: PartOptions;
  /** The side-by-side report: what its columns are. That part is not a filter then. */
  split?: { by: Part; rolledUp: boolean; hasSubs: boolean };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const shown = PARTS.filter((p) => p !== split?.by && (options[p].length > 0 || filter[p] !== null));
  if (shown.length === 0 && !split) return null;

  function go(changes: Partial<Record<Part | 'by' | 'subs', string | null>>) {
    const next = new URLSearchParams(params.toString());
    for (const [part, value] of Object.entries(changes)) {
      if (value) next.set(part, value);
      else next.delete(part);
    }
    router.push(`${pathname}?${next.toString()}`);
  }

  return (
    <div className="rp-filters" role="group" aria-label="Show only">
      {split ? (
        <SelectField
          id="rp-by"
          label="Columns"
          value={split.by}
          onChange={(by) => go({ by, [by]: null })}
          options={PARTS.filter((p) => p === split.by || options[p].length > 0).map((p) => ({ value: p, label: `One for each ${PART_WORDS[p].one}` }))}
        />
      ) : null}
      {split?.by === 'department' && split.hasSubs ? (
        <SelectField
          id="rp-subs"
          label="Sub-departments"
          value={split.rolledUp ? 'in' : 'own'}
          onChange={(v) => go({ subs: v === 'own' ? 'own' : null })}
          options={[
            { value: 'in', label: 'Inside their department' },
            { value: 'own', label: 'In their own column' },
          ]}
        />
      ) : null}
      {shown.map((p) => (
        <SelectField
          key={p}
          id={`rp-${p}`}
          label={LABEL[p]}
          value={filter[p] ?? ''}
          onChange={(v) => go({ [p]: v || null })}
          options={[{ value: '', label: PART_WORDS[p].all }, ...options[p].map((o) => ({ value: o.id, label: o.label })), { value: NONE, label: PART_WORDS[p].none }]}
        />
      ))}
      {shown.some((p) => filter[p] !== null) ? (
        <Button type="button" variant="ghost" onClick={() => go({ location: null, brand: null, department: null })}>
          Clear
        </Button>
      ) : null}
    </div>
  );
}
