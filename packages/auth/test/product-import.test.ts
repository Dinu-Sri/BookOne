import { describe, expect, it } from 'vitest';
import * as XLSX from '../../statement-import/node_modules/xlsx';
import { loadWorkbookMatrix } from '../../statement-import/src/workbook';
import { findHeaderRow, matchColumns, readNumber, readRows } from '../../../apps/web/src/lib/product-import';

const read = (csv: string) => {
  const s = loadWorkbookMatrix(Buffer.from(csv), 'items.csv', undefined, { keepBlankRows: true });
  const h = findHeaderRow(s.matrix);
  return { rows: readRows(s.matrix, h, matchColumns(s.matrix[h]!), s.firstRow), columns: matchColumns(s.matrix[h]!) };
};

describe('product import', () => {
  it('finds the heading row under a title and keeps the row numbers of the sheet', () => {
    const { rows } = read('Stock list 2026,,,\n\nItem Code,Item Name,Cost (Rs.),Qty\n00123,Round brush,"1,250.50",10\n\nB-2,Flat brush,300,\n');
    expect(rows.map((r) => [r.row, r.sku, r.name, r.unitCost, r.openingQty, r.problems])).toEqual([
      [4, '00123', 'Round brush', 1250.5, 10, []],
      [6, 'B-2', 'Flat brush', 300, 0, []],
    ]);
  });

  it('reads an Excel file: long barcodes stay whole', () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['SKU', 'Name', 'Barcode', 'Qty'], ['A1', 'Paper', 4791234567890, 2.5]]), 'Items');
    const s = loadWorkbookMatrix(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), 'items.xlsx', undefined, { keepBlankRows: true });
    expect(readRows(s.matrix, 0, matchColumns(s.matrix[0]!), s.firstRow)[0]).toMatchObject({ row: 2, sku: 'A1', barcode: '4791234567890', openingQty: 2.5, problems: [] });
  });

  it('numbers: thousands are read, unclear or negative ones are refused', () => {
    expect(['1,250.00', 'Rs. 99', 'LKR 5', '', '-', 12.345].map((v) => readNumber(v, 2))).toEqual([1250, 99, 5, null, null, 12.35]);
    expect(['12,5', '1.250,00', '-4', '(4)', 'ten', -1, 1e12].map((v) => readNumber(v, 2))).toEqual(Array(7).fill('invalid'));
  });

  it('says what is wrong with a row', () => {
    const { rows } = read('sku,name,type,qty\nA,One,,1\na,Two,,1\n,Three,,\nD,,,\nE,Hire,rental,\nF,Class,service,3\nG,Odd,thing,x\n');
    expect(rows.map((r) => r.problems)).toEqual([
      [], ['Same item code as row 2.'], ['No item code.'], ['No name.'], ['Add rental items one by one, with their hire terms.'],
      ['Only physical items have an opening quantity.'],
      ['Type "thing" is not physical, digital or service.', 'Opening quantity "x" is not a number BookOne can use.'],
    ]);
  });

  it('matches only headings it knows', () => {
    expect(matchColumns(['Something', 'Name', 'Price'])).toEqual({ name: 1, sellPrice: 2 });
  });
});
