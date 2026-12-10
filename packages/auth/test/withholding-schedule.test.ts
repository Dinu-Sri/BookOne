import { describe, expect, it } from 'vitest';
import { withholdingSchedule, withholdingScheduleCsv, type ScheduleDeduction } from '../../../apps/web/src/lib/withholding';

/** The monthly schedule sent to the IRD with the payment (docs/WITHHOLDING_TAX_DESIGN.md section 6). */
const d = (over: Partial<ScheduleDeduction>): ScheduleDeduction => ({
  partyId: 'p1',
  supplier: 'Nimal Perera',
  tin: '123456789',
  nic: '851234567V',
  address: '12 Galle Road, Colombo 3',
  kind: 'Service fees to a resident individual',
  ratePercent: '5',
  certificateNumber: 'WHT-202612-0001',
  deductedOn: '2026-12-10',
  monthGross: 150_000,
  amount: 7_500,
  status: 'to_pay',
  ...over,
});

describe('IRD monthly withholding schedule', () => {
  it('has one line per supplier with the month payments, the tax and the certificates', () => {
    const s = withholdingSchedule('2026-12', [
      d({}),
      d({ certificateNumber: 'WHT-202612-0003', deductedOn: '2026-12-20', monthGross: 200_000, amount: 2_500 }),
      d({ partyId: 'p2', supplier: 'A. Silva', tin: null, nic: '790000000V', certificateNumber: 'WHT-202612-0002', monthGross: 120_000, amount: 6_000 }),
    ]);
    expect(s.lines).toEqual([
      expect.objectContaining({ supplier: 'A. Silva', paymentsInMonth: 120_000, taxKept: 6_000, certificates: ['WHT-202612-0002'] }),
      expect.objectContaining({ supplier: 'Nimal Perera', paymentsInMonth: 200_000, taxKept: 10_000, certificates: ['WHT-202612-0001', 'WHT-202612-0003'] }),
    ]);
    expect(s.total).toEqual({ paymentsInMonth: 320_000, taxKept: 16_000, suppliers: 2, certificates: 3 });
    expect(s.dueOn).toBe('2027-01-15');
  });

  it('leaves out undone payments', () => {
    const s = withholdingSchedule('2026-12', [d({}), d({ certificateNumber: 'WHT-202612-0002', amount: 900, status: 'reversed' })]);
    expect(s.total.taxKept).toBe(7_500);
    expect(s.total.certificates).toBe(1);
  });

  it('says which suppliers have no TIN or NIC', () => {
    const s = withholdingSchedule('2026-12', [d({ tin: null, nic: null })]);
    expect(s.missingId).toEqual(['Nimal Perera']);
  });

  it('writes a CSV with a header, quoted text and 2-decimal amounts', () => {
    const csv = withholdingScheduleCsv(withholdingSchedule('2026-12', [d({ supplier: 'Perera, "NP" Services' })]));
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Month,Supplier,TIN,NIC,Address,Nature of payment,Rate %,Payments in month,Tax kept,Certificates');
    expect(lines[1]).toBe('2026-12,"Perera, ""NP"" Services",123456789,851234567V,"12 Galle Road, Colombo 3",Service fees to a resident individual,5,150000.00,7500.00,WHT-202612-0001');
    expect(lines[2]).toBe('2026-12,Total,,,,,,150000.00,7500.00,1');
  });
});
