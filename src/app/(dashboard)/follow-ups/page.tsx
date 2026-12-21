"use client";

import { useAuth } from "@/hooks/use-auth";
import { SalesWorkspace } from "@/components/dashboard/sales-workspace";

export default function FollowUpsPage() {
  const { accountId, profile, isAgent, loading, profileLoading } = useAuth();
  if (loading || profileLoading)
    return <p role="status">Loading follow-ups…</p>;
  if (!accountId || !profile || !isAgent)
    return <p>Use the owner sales dashboard to manage team follow-ups.</p>;
  return (
    <SalesWorkspace
      key={profile.id}
      accountId={accountId}
      name={profile.full_name}
      manager={false}
      days={1}
      initialFilter="due"
      heading="Follow-ups"
    />
  );
}
