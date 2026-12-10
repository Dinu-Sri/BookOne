'use client';

/** Isolated from DocumentPrintSheet so server print/receipt pages can render the sheet. */
export function PrintSheetButton({ label = 'Print', primary = false, className }: { label?: string; primary?: boolean; className?: string }) {
  return (
    <button type="button" className={className ?? (primary ? 'is-primary' : undefined)} onClick={() => window.print()}>
      {label}
    </button>
  );
}
