import { adminServer } from './admin.mjs';
if (
  !process.env.NEXT_PUBLIC_SUPABASE_URL ||
  !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
)
  throw Error('Configure Supabase in .env.local');
adminServer().listen(3001, '127.0.0.1', () =>
  console.log('Sales monitoring at http://localhost:3001')
);
