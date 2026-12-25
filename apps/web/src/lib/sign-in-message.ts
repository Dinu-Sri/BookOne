/**
 * What the sign-in form says when a sign-in is refused.
 * The server checks the password before the confirmation, so EMAIL_NOT_VERIFIED means the password was right:
 * saying "Invalid email or password" then sends people to look for a mistake they did not make.
 */
export const CONFIRM_EMAIL_FIRST =
  'Confirm your email first. Open the link in the email from BookOne, then sign in. Check the spam folder if you cannot find it.';

export function signInMessage(refusal: { code?: string; message?: string }, otherReason?: string): string {
  if (refusal.code === 'EMAIL_NOT_VERIFIED') return CONFIRM_EMAIL_FIRST;
  return otherReason ?? refusal.message ?? 'Could not sign in.';
}
