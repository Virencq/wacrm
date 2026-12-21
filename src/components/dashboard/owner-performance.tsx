"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

type Activity = {
  id: string;
  full_name: string | null;
  assigned: number;
  new_leads: number;
  overdue: number;
  hot: number;
  replies: number;
  waiting: number;
  calls: number;
  quotes: number;
  won: number;
  flags: number;
};
const columns = [
  ["assigned", "Open leads"],
  ["new_leads", "New today"],
  ["waiting", "Waiting chats"],
  ["replies", "Replies today"],
  ["calls", "Calls today"],
  ["overdue", "Overdue"],
  ["hot", "Hot"],
  ["quotes", "Quotes issued"],
  ["won", "Wins today"],
  ["flags", "Flags"],
] as const;

export function SalesActivity({ personal = false, refreshVersion = 0 }: { personal?: boolean; refreshVersion?: number }) {
  const [rows, setRows] = useState<Activity[] | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const { data, error } = await createClient().rpc("sales_daily_activity");
      if (error) { console.warn("[sales activity] RPC failed:", error.code); throw error; }
      if (!Array.isArray(data)) throw new Error("Invalid sales activity response");
      setRows(data as Activity[]);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    return () => clearInterval(timer);
  }, [refresh, refreshVersion]);
  const visible = personal
    ? columns.filter(([key]) => key !== "flags")
    : columns;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">
          {personal ? "My sales activity" : "Team performance"}
        </h2>
        {!personal && <Button size="sm" variant="outline" onClick={() => void refresh()}>
          Refresh
        </Button>}
      </div>
      {failed ? (
        <p role="alert">
          {personal ? "Sales activity is temporarily unavailable. Refresh or contact your administrator." : "Activity unavailable. Check the connection and migration 073."}
        </p>
      ) : rows === null ? (
        <p role="status">Loading activity…</p>
      ) : rows.length === 0 ? (
        <p>No sales agents found.</p>
      ) : personal ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {visible.map(([key, label]) => (
            <div className="rounded-lg border p-3" key={key}>
              <div className="text-xs text-muted-foreground">{label}</div>
              <strong className="text-xl">{rows[0][key]}</strong>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th className="p-2">Agent</th>
                {visible.map(([key, label]) => (
                  <th key={key} className="whitespace-nowrap p-2">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr className="border-t" key={row.id}>
                  <th className="whitespace-nowrap p-2">
                    {row.full_name || "Sales agent"}
                  </th>
                  {visible.map(([key]) => (
                    <td key={key} className="p-2">
                      {row[key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!personal && <p className="text-xs text-muted-foreground">
        Today uses IST. Calls count completed records linked to the agent’s user
        account. Quotes count issued requests by author. Wins count recorded
        status changes by the agent. Manual calls without attribution are
        excluded.
      </p>}
    </section>
  );
}
