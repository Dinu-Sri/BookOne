'use client';

import { Button } from '@/components/ui/bookone-ui';
import { SelectField, type SelectOption } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

export type CitationDraft = { sourceId: string; pages: string; section: string; note: string };
export const blankCitation = (): CitationDraft => ({ sourceId: '', pages: '', section: '', note: '' });

/** Source (from the standards library), pages and section for each citation. */
export function CitationsEditor({
  idPrefix,
  sources,
  value,
  onChange,
  required,
}: {
  idPrefix: string;
  sources: SelectOption[];
  value: CitationDraft[];
  onChange: (next: CitationDraft[]) => void;
  required?: boolean;
}) {
  const set = (i: number, patch: Partial<CitationDraft>) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="review-quals">
      <strong style={{ fontSize: 13 }}>Citations{required ? '' : ' (optional)'}</strong>
      {value.map((c, i) => (
        <div className="review-cite" key={i}>
          <SelectField
            id={`${idPrefix}-${i}-src`}
            label="Standard or law"
            required={required}
            value={c.sourceId}
            onChange={(v) => set(i, { sourceId: v })}
            options={sources}
            emptyReason="The library is empty. Ask the BookOne owner to add the standard."
          />
          <TextField id={`${idPrefix}-${i}-pages`} label="Pages" required={required} placeholder="12-13" value={c.pages} onChange={(e) => set(i, { pages: e.target.value })} />
          <TextField
            id={`${idPrefix}-${i}-section`}
            label="Section or paragraph"
            required={required}
            placeholder="para 11, s.22(3)"
            value={c.section}
            onChange={(e) => set(i, { section: e.target.value })}
          />
          <Button variant="ghost" onClick={() => onChange(value.filter((_, j) => j !== i))} disabled={required && value.length === 1} aria-label={`Remove citation ${i + 1}`}>
            Remove
          </Button>
          <TextField
            id={`${idPrefix}-${i}-note`}
            className="review-cite-note"
            label="Note (optional)"
            maxLength={300}
            value={c.note}
            onChange={(e) => set(i, { note: e.target.value })}
          />
        </div>
      ))}
      <div>
        <Button onClick={() => onChange([...value, blankCitation()])}>Add another citation</Button>
      </div>
    </div>
  );
}
