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
import { CG_L15 } from './ledger/CG-L15';
import { CG_S01 } from './statements/CG-S01';
import { CG_S03 } from './statements/CG-S03';
import { CG_F01 } from './assets/CG-F01';
import { CG_F02 } from './assets/CG-F02';
import { CG_F03 } from './assets/CG-F03';
import { CG_F04 } from './assets/CG-F04';
import { CG_F05 } from './assets/CG-F05';
import { CG_F06 } from './assets/CG-F06';
import { CG_F07 } from './assets/CG-F07';
import { CG_F08 } from './assets/CG-F08';
import { CG_F09 } from './assets/CG-F09';
import { CG_A01 } from './subledgers/CG-A01';
import { CG_A02 } from './subledgers/CG-A02';
import { CG_A03 } from './subledgers/CG-A03';
import { CG_A04 } from './subledgers/CG-A04';
import { CG_A08 } from './subledgers/CG-A08';
import { CG_A09 } from './subledgers/CG-A09';
import { CG_A10 } from './subledgers/CG-A10';
import { CG_A11 } from './subledgers/CG-A11';
import { CG_A12 } from './subledgers/CG-A12';
import { CG_A13 } from './subledgers/CG-A13';
import { CG_A16 } from './subledgers/CG-A16';
import { CG_A17 } from './subledgers/CG-A17';
import { CG_A18 } from './subledgers/CG-A18';
import { CG_A19 } from './subledgers/CG-A19';
import { CG_A14 } from './subledgers/CG-A14';
import { CG_A15 } from './subledgers/CG-A15';
import { CG_A20 } from './subledgers/CG-A20';
import { CG_A21 } from './subledgers/CG-A21';
import { CG_A22 } from './subledgers/CG-A22';
import { CG_I01 } from './inventory/CG-I01';
import { CG_I02 } from './inventory/CG-I02';
import { CG_I06 } from './inventory/CG-I06';
import { CG_I07 } from './inventory/CG-I07';
import { CG_I08 } from './inventory/CG-I08';
import { CG_I09 } from './inventory/CG-I09';
import { CG_P01 } from './platform/CG-P01';
import { CG_P02 } from './platform/CG-P02';
import { CG_L06 } from './ledger/CG-L06';
import { CG_L09 } from './ledger/CG-L09';
import { CG_L11 } from './ledger/CG-L11';
import { CG_L12 } from './ledger/CG-L12';
import { CG_L13 } from './ledger/CG-L13';
import { CG_S02 } from './statements/CG-S02';
import { CG_S04 } from './statements/CG-S04';
import { CG_S05 } from './statements/CG-S05';
import { CG_S06 } from './statements/CG-S06';
import { CG_A05 } from './subledgers/CG-A05';
import { CG_A06 } from './subledgers/CG-A06';
import { CG_A07 } from './subledgers/CG-A07';
import { CG_I03 } from './inventory/CG-I03';
import { CG_I04 } from './inventory/CG-I04';
import { CG_I05 } from './inventory/CG-I05';
import { CG_T01 } from './tax/CG-T01';
import { CG_T02 } from './tax/CG-T02';
import { CG_T03 } from './tax/CG-T03';
import { CG_T04 } from './tax/CG-T04';
import { CG_T05 } from './tax/CG-T05';
import { CG_T06 } from './tax/CG-T06';
import { CG_P03 } from './platform/CG-P03';
import { CG_P04 } from './platform/CG-P04';
import { CG_P05 } from './platform/CG-P05';
import { CG_P06 } from './platform/CG-P06';
import { CG_X01 } from './agents/CG-X01';
import { CG_X02 } from './agents/CG-X02';
import { CG_X03 } from './agents/CG-X03';
import { CG_C01 } from './commerce/CG-C01';
import { CG_C02 } from './commerce/CG-C02';
import { CG_C03 } from './commerce/CG-C03';
import { CG_C04 } from './commerce/CG-C04';
import { CG_R01 } from './partners/CG-R01';
import { CG_R02 } from './partners/CG-R02';
import { CG_R03 } from './partners/CG-R03';
import { CG_R04 } from './partners/CG-R04';
import { CG_R06 } from './partners/CG-R06';
import { CG_R07 } from './partners/CG-R07';
import { CG_R10 } from './partners/CG-R10';
import { CG_R11 } from './partners/CG-R11';
import { CG_R12 } from './partners/CG-R12';
import { CG_R05 } from './partners/CG-R05';
import { CG_R08 } from './partners/CG-R08';
import { CG_R13 } from './partners/CG-R13';
import { CG_R14 } from './partners/CG-R14';
import { CG_D01 } from './ledger/CG-D01';
import { CG_D02 } from './ledger/CG-D02';
import { CG_D03 } from './ledger/CG-D03';
import { CG_D05 } from './ledger/CG-D05';
import type { CheckDefinition } from '../types';

export { CG_L01, CG_L02, CG_L03, CG_L04, CG_L05, CG_L07, CG_L08, CG_L10, CG_L14, CG_S01, CG_S03, CG_A01, CG_A02, CG_A03, CG_A04, CG_A08, CG_A09, CG_A10, CG_A11, CG_A12, CG_A13, CG_A16, CG_A17, CG_I01, CG_I02, CG_I06, CG_I07, CG_I08, CG_I09, CG_P01, CG_P02, CG_L06, CG_L09, CG_L11, CG_L12, CG_L13, CG_S02, CG_S04, CG_A05, CG_A06, CG_A07, CG_I03, CG_I04, CG_I05, CG_T01, CG_T02, CG_T03, CG_T04, CG_T05, CG_T06, CG_P03, CG_P04, CG_P05, CG_P06, CG_F01, CG_F02, CG_F03, CG_F04, CG_F05, CG_F06, CG_F07, CG_F08, CG_F09, CG_X01, CG_X02, CG_X03, CG_L15, CG_C01, CG_C02, CG_C03, CG_C04, CG_R01, CG_R02, CG_R03, CG_R04, CG_R06, CG_R07, CG_R10, CG_R11, CG_R12, CG_R05, CG_R08, CG_R13, CG_R14, CG_D01, CG_D02, CG_D03, CG_D05, CG_S05, CG_S06 };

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
  CG_A13,
  CG_A16,
  CG_A17,
  CG_A18,
  CG_A19,
  CG_A14,
  CG_A15,
  CG_A20,
  CG_A21,
  CG_A22,
  CG_I01,
  CG_I02,
  CG_I06,
  CG_I07,
  CG_I08,
  CG_I09,
  CG_P01,
  CG_P02,
  CG_L06,
  CG_L09,
  CG_L11,
  CG_L12,
  CG_L13,
  CG_S02,
  CG_S04,
  CG_A05,
  CG_A06,
  CG_A07,
  CG_I03,
  CG_I04,
  CG_I05,
  CG_T01,
  CG_T02,
  CG_T03,
  CG_T04,
  CG_T05,
  CG_T06,
  CG_F01,
  CG_F02,
  CG_F03,
  CG_F04,
  CG_F05,
  CG_F06,
  CG_F07,
  CG_F08,
  CG_F09,
  CG_P03,
  CG_P04,
  CG_P05,
  CG_P06,
  CG_X01,
  CG_X02,
  CG_X03,
  CG_L15,
  CG_C01,
  CG_C02,
  CG_C03,
  CG_C04,
  CG_R01,
  CG_R02,
  CG_R03,
  CG_R04,
  CG_R06,
  CG_R07,
  CG_R10,
  CG_R11,
  CG_R12,
  CG_R05,
  CG_R08,
  CG_R13,
  CG_R14,
  CG_D01,
  CG_D02,
  CG_D03,
  CG_D05,
  CG_S05,
  CG_S06,
];
