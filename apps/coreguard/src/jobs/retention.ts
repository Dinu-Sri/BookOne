import type { Ctx } from '../db';

export async function retention(ctx: Ctx): Promise<void> {
  const [row] = await ctx.writer`SELECT coreguard.apply_retention()::text AS deleted`;
  ctx.log(`retention: ${row!.deleted}`);
}
