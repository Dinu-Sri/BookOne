import { notFound } from 'next/navigation';
import { CaAnswerForm } from '@/components/review/ca-answer-form';
import { ReviewShell } from '@/components/review/review-shell';
import { Badge } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { caAnswersFor, goldenRules, librarySources, qualificationLabel } from '@/lib/golden-review';
import { requireReviewExpert } from '@/lib/review-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Expert review · BookOne' };

export default async function ReviewQuestionsPage({ params }: { params: Promise<{ code: string }> }) {
  const expert = await requireReviewExpert();
  const { code } = await params;
  const data = await caAnswersFor(code);
  if (!data) notFound();
  const { company, questions } = data;
  const rules = goldenRules();
  const sources = (await librarySources()).map((s) => ({ value: s.id, label: s.title }));
  return (
    <ReviewShell expert={expert} active="companies">
      <FormBackLink href={`/review/companies/${company.code}`} parent={`${company.code} ${company.name}`} />
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">Questions for the chartered accountant</h1>
            <p>The answer key took a position on each of these. Say whether it is right; every answer is kept with your name.</p>
          </div>
        </div>
      </header>
      <div className="ux-main">
        {questions.map((q) => {
          const rule = q.rule ? rules.get(q.rule) : undefined;
          return (
            <section className="ux-card" key={q.id} aria-label={q.id}>
              <div className="ux-card-head">
                <h2>
                  {q.id}
                  {rule ? ` · ${q.rule} ${rule.title}` : q.rule ? ` · ${q.rule}` : ''}
                </h2>
                <span>{q.answers.length ? <Badge tone="success">Answered</Badge> : <Badge tone="neutral">Not answered</Badge>}</span>
              </div>
              <div className="ux-card-body">
                <p style={{ color: 'var(--ink)', fontSize: 14 }}>{q.question}</p>
                {q.events ? <p>Events: {q.events}</p> : null}
                {q.answers.map((a) => (
                  <div className="review-decision" key={a.id} style={{ padding: '10px 0 0' }}>
                    <header>
                      <strong>{a.expert.fullName}</strong>
                      <span className="ux-muted">
                        {a.expert.qualifications.map((x) => `${x.title} (${qualificationLabel(x.kind)})`).join(' · ')}
                      </span>
                    </header>
                    <p>{a.answer}</p>
                  </div>
                ))}
                <CaAnswerForm code={company.code} questionId={q.id} sources={sources} />
              </div>
            </section>
          );
        })}
        {!questions.length ? <div className="ux-empty"><h2>No questions</h2><p>This answer key has no open questions for the CA.</p></div> : null}
      </div>
    </ReviewShell>
  );
}
