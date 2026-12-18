'use client';

import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/bookone-ui';

/** Prints the page (the browser's print window also saves a PDF). */
export function PrintButton() {
  return (
    <Button variant="secondary" type="button" onClick={() => window.print()}>
      <Printer size={16} aria-hidden /> Print or save PDF
    </Button>
  );
}
