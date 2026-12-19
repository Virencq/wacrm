import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { serveBrief } from '../../../../../scripts/owner-report.mjs';

export const dynamic = 'force-dynamic';

async function handle(request: Request) {
  try {
    return await serveBrief(request, await requireRole('admin'));
  } catch (error) {
    return toErrorResponse(error);
  }
}

export { handle as GET, handle as POST };
