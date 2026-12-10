'use client';

/** Isolated from DocumentPrintSheet so server print/receipt pages can render the sheet. */
export function PrintSheetButton({ label = 'Print', primary = false }: { label?: string; primary?: boolean }) {
  return (
    <button type="button" className={primary ? 'is-primary' : undefined} onClick={() => window.print()}>
      {label}
    </button>
  );
}
