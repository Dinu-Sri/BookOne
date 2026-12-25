import { describe, expect, it } from 'vitest';
import { defaultPolicy, type CompanyPolicy, type ProposalFacts } from '../src/contracts';
import { departmentOf, issuesFromProposal } from '../src/issues';
import { money } from '../src/money';
import { calculatePreview, proposalHash } from '../src/preview';

/** A department on a supplier bill an AI tool sends (roadmap item 14 DP3). */
const policy: CompanyPolicy = { ...defaultPolicy(), departments: [{ id: 'w', code: 'WS', name: 'Workshop' }, { id: 's', code: null, name: 'Sales' }, { id: 'x', code: 'Sales', name: 'Other' }] };
const facts = (department?: string): ProposalFacts => ({
  supplierName: policy.approvedSuppliers[0]!.name,
  supplierInvoiceNumber: 'B-1',
  issueDate: '2026-12-01',
  currency: 'LKR',
  paidStatus: 'unpaid',
  documentKind: 'service_expense',
  expenseAccountCode: policy.approvedCategories[0]!.accountCode,
  categoryLabel: policy.approvedCategories[0]!.label,
  invoiceKind: 'commercial',
  net: money(1000),
  tax: money(0),
  gross: money(1000),
  lineDescription: 'Repair',
  ...(department === undefined ? {} : { department }),
});
const codes = (f: ProposalFacts, p = policy) => issuesFromProposal(f, p).filter((i) => i.blocking && i.fieldPath === 'department').map((i) => i.code);

describe('department on a bill', () => {
  it('is found by its code first, then by its name', () => {
    expect(departmentOf(policy, 'ws')?.id).toBe('w');
    expect(departmentOf(policy, ' Workshop ')?.id).toBe('w');
    expect(departmentOf(policy, 'sales')?.id).toBe('x');
    expect(departmentOf(policy, 'Work')).toBeUndefined();
  });
  it('stops the bill when it is unknown, or the company does not track departments', () => {
    expect(codes(facts())).toEqual([]);
    expect(codes(facts('WS'))).toEqual([]);
    expect(codes(facts('Kitchen'))).toEqual(['UNKNOWN_DEPARTMENT']);
    expect(codes(facts('WS'), defaultPolicy())).toEqual(['UNKNOWN_DEPARTMENT']);
    const [asked] = issuesFromProposal(facts('Kitchen'), policy).filter((i) => i.code === 'UNKNOWN_DEPARTMENT');
    expect(asked!.allowedResolutions).toEqual(['WS', 'Sales', 'Sales', 'no_department']);
  });
  it('is part of what a person approves, and changes nothing for a bill without one', () => {
    expect(calculatePreview(facts('WS'), policy).plainLanguage).toContain('department WS');
    expect(calculatePreview(facts(), policy).plainLanguage).not.toContain('department');
    const hash = (f: ProposalFacts) => proposalHash(f, calculatePreview(f, policy).previewVersion, policy.policyVersion);
    expect(hash(facts('WS'))).not.toBe(hash(facts()));
  });
});
