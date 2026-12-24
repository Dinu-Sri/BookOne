import { redirect } from 'next/navigation';
import { acceptInvite } from '@/app/actions/invite-accept';

export const dynamic = 'force-dynamic';

/** After sign-in: joins the company of the remembered invitation. A route, because joining also clears the invitation cookie. */
export async function GET() {
  const result = await acceptInvite();
  if (result.ok && result.homePath) redirect(result.homePath);
  redirect(`/login?invite=1&error=${encodeURIComponent(result.error ?? 'This invite is not valid.')}`);
}
