/** Every Sentinel check, one file each under checks/<area>/CG-*.ts. */
import { CG_L01 } from './ledger/CG-L01';
import { CG_L02 } from './ledger/CG-L02';
import { CG_L03 } from './ledger/CG-L03';
import { CG_L04 } from './ledger/CG-L04';
import { CG_L05 } from './ledger/CG-L05';
import { CG_L07 } from './ledger/CG-L07';
import { CG_L08 } from './ledger/CG-L08';
import { CG_L10 } from './ledger/CG-L10';
import { CG_L14 } from './ledger/CG-L14';
import { CG_S01 } from './statements/CG-S01';
import { CG_S03 } from './statements/CG-S03';
import { CG_A01 } from './subledgers/CG-A01';
import { CG_A02 } from './subledgers/CG-A02';
import { CG_A03 } from './subledgers/CG-A03';
import { CG_A04 } from './subledgers/CG-A04';
import { CG_A08 } from './subledgers/CG-A08';
import { CG_A09 } from './subledgers/CG-A09';
import { CG_A10 } from './subledgers/CG-A10';
import { CG_A11 } from './subledgers/CG-A11';
import { CG_A12 } from './subledgers/CG-A12';
import { CG_I01 } from './inventory/CG-I01';
import { CG_I02 } from './inventory/CG-I02';
import { CG_I06 } from './inventory/CG-I06';
import { CG_P01 } from './platform/CG-P01';
import { CG_P02 } from './platform/CG-P02';
import type { CheckDefinition } from '../types';

export { CG_L01, CG_L02, CG_L03, CG_L04, CG_L05, CG_L07, CG_L08, CG_L10, CG_L14, CG_S01, CG_S03, CG_A01, CG_A02, CG_A03, CG_A04, CG_A08, CG_A09, CG_A10, CG_A11, CG_A12, CG_I01, CG_I02, CG_I06, CG_P01, CG_P02 };

export const ALL_CHECKS: readonly CheckDefinition[] = [
  CG_L01,
  CG_L02,
  CG_L03,
  CG_L04,
  CG_L05,
  CG_L07,
  CG_L08,
  CG_L10,
  CG_L14,
  CG_S01,
  CG_S03,
  CG_A01,
  CG_A02,
  CG_A03,
  CG_A04,
  CG_A08,
  CG_A09,
  CG_A10,
  CG_A11,
  CG_A12,
  CG_I01,
  CG_I02,
  CG_I06,
  CG_P01,
  CG_P02,
];
