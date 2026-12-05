import { connection } from "next/server";
import { createSupabaseServer } from "@/lib/supabase/server";
import { logPageView } from "@/lib/audit";
import { loadPrincipalAudit } from "@/lib/principal-audit-data";
import { PrincipalAuditView } from "@/components/principal-audit/principal-audit-view";

export default async function PrincipalAuditPage() {
  await connection();
  const supabase = await createSupabaseServer();
  const [audit] = await Promise.all([
    loadPrincipalAudit(supabase),
    logPageView("/principal-audit"),
  ]);
  return (
    <PrincipalAuditView
      groups={audit.groups}
      hidden={audit.hidden}
    />
  );
}
