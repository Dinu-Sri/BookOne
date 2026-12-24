import { describe, expect, it } from 'vitest';
import { departmentProblem, resolveTags } from '../src/tags';

/** Rules 3, 4 and 10 of docs/DEPARTMENTS_DESIGN.md. */
const places = new Map([
  ['kandy', { brandId: 'paints', departmentId: 'retail' }],
  ['store', { brandId: null, departmentId: null }],
]);
const on = { places, tracked: true, personDepartmentId: 'admin' };
const off = { ...on, tracked: false };

describe('the tags of a ledger line', () => {
  it('takes the most specific department: line, entry, location, person, none', () => {
    const entry = { locationId: 'kandy', departmentId: 'transport' };
    expect(resolveTags({ departmentId: 'workshop' }, entry, 'expense', on).departmentId).toBe('workshop');
    expect(resolveTags({}, entry, 'expense', on).departmentId).toBe('transport');
    expect(resolveTags({}, { locationId: 'kandy' }, 'revenue', on).departmentId).toBe('retail');
    expect(resolveTags({}, { locationId: 'store' }, 'revenue', on).departmentId).toBe('admin');
    expect(resolveTags({}, {}, 'revenue', { ...on, personDepartmentId: null }).departmentId).toBeUndefined();
  });

  it("uses the line's own location for its default", () => {
    expect(resolveTags({ locationId: 'kandy' }, { locationId: 'store' }, 'expense', on)).toEqual({ locationId: 'kandy', brandId: 'paints', departmentId: 'retail' });
  });

  it('fills brand and location from the entry, then the brand of the location, with departments off too', () => {
    expect(resolveTags({}, { brandId: 'cars', locationId: 'kandy' }, 'revenue', off)).toEqual({ brandId: 'cars', locationId: 'kandy', departmentId: undefined });
    expect(resolveTags({}, { locationId: 'kandy' }, 'expense', off).brandId).toBe('paints');
    expect(resolveTags({ brandId: 'own' }, { brandId: 'cars' }, 'expense', off).brandId).toBe('own');
  });

  it('ignores departments while the company does not track them', () => {
    expect(resolveTags({ departmentId: 'workshop' }, { departmentId: 'transport' }, 'expense', off).departmentId).toBeUndefined();
  });

  it('leaves balance sheet lines as they were given, without a department', () => {
    for (const type of ['asset', 'liability', 'equity', undefined]) {
      expect(resolveTags({ brandId: 'cars', departmentId: 'workshop' }, { locationId: 'kandy', departmentId: 'transport' }, type, on)).toEqual({ brandId: 'cars', locationId: undefined });
    }
  });
});

describe('an entry without a department', () => {
  const rent = { code: '6100', name: 'Rent', type: 'expense', needsDepartment: false };
  const salaries = { code: '6000', name: 'Salaries', type: 'expense', needsDepartment: true };

  it('is never stopped when BookOne makes it, when every line has one, or when departments are off', () => {
    expect(departmentProblem('required', undefined, [rent, salaries])).toBeNull();
    expect(departmentProblem('required', 'ask', [])).toBeNull();
    expect(departmentProblem('off', 'ask', [salaries])).toBeNull();
  });

  it('is stopped by "required", whatever the person chose', () => {
    expect(departmentProblem('required', 'ask', [rent])).toMatch(/every income and expense/);
    expect(departmentProblem('required', 'left_out', [rent])).toMatch(/every income and expense/);
  });

  it('is asked about once with "warn", and passes when the person chose none', () => {
    expect(departmentProblem('warn', 'ask', [rent])).toMatch(/No department/);
    expect(departmentProblem('warn', 'left_out', [rent])).toBeNull();
    expect(departmentProblem('optional', 'ask', [rent])).toBeNull();
  });

  it('is stopped by an account that always needs one, also when it is optional elsewhere', () => {
    expect(departmentProblem('optional', 'left_out', [rent, salaries])).toBe('Choose a department. 6000 Salaries always needs one.');
  });
});
