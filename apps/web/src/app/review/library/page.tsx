import { LibraryList } from '@/components/review/library-list';
import { ReviewShell } from '@/components/review/review-shell';
import { librarySources } from '@/lib/golden-review';
import { requireReviewExpert } from '@/lib/review-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Standards library · Expert review · BookOne' };

export default async function ReviewLibraryPage() {
  const expert = await requireReviewExpert();
  const sources = await librarySources();
  return (
    <ReviewShell expert={expert} active="library">
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">Standards library</h1>
            <p>The Sri Lankan standards and laws you can cite. Download a PDF or open the link.</p>
          </div>
        </div>
      </header>
      <LibraryList sources={sources} />
    </ReviewShell>
  );
}
