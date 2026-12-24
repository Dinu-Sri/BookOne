'use client';

import { createContext, useContext, useState } from 'react';
import { SelectField } from '@/components/ui/select-field';
import { NO_DEPARTMENT, type DepartmentChoices } from '@/lib/department-words';

const Choices = createContext<DepartmentChoices | null>(null);
/** Set by the shell from the company's data, so no page has to hand it down. */
export const DepartmentsProvider = Choices.Provider;
export const useDepartments = () => useContext(Choices);

/** The department of an entry, shown only while the company tracks departments. Empty takes the default of the location, then the person's. */
export function DepartmentField({
  id = 'department',
  name,
  label = 'Department',
  value,
  defaultValue = '',
  locationId,
  onChange,
}: {
  id?: string;
  /** For a form that posts its fields. */
  name?: string;
  label?: string;
  value?: string;
  defaultValue?: string;
  locationId?: string;
  onChange?: (value: string) => void;
}) {
  const choices = useDepartments();
  const [own, setOwn] = useState(defaultValue);
  if (!choices) return null;
  const wanted = value ?? own;
  // One archived since the document was written is not offered, so it is not kept without anyone seeing it.
  const current = wanted === NO_DEPARTMENT || choices.options.some((o) => o.id === wanted) ? wanted : '';
  const fallback = choices.options.find((o) => o.id === ((locationId && choices.places[locationId]) || choices.personDefaultId));
  const empty = fallback ? [{ value: '', label: `${fallback.label} (usual)` }] : choices.mode === 'optional' ? [{ value: '', label: 'No department' }] : [];
  return (
    <SelectField
      id={id}
      name={name}
      label={label}
      value={current}
      onChange={(next) => {
        setOwn(next);
        onChange?.(next);
      }}
      placeholder="Choose a department…"
      options={[
        ...empty,
        ...choices.options.map((o) => ({ value: o.id, label: o.label })),
        ...(choices.mode === 'warn' && !fallback ? [{ value: NO_DEPARTMENT, label: 'No department' }] : []),
      ]}
    />
  );
}
