import { redirect } from "next/navigation";
import { getAuthenticatedUser } from "@/lib/auth";
import { getConfigStatus } from "@/lib/env";
import { AppShell } from "@/components/AppShell";
import { SetupScreen } from "@/components/SetupScreen";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const config = getConfigStatus();
  if (!config.configured) {
    return <SetupScreen missingVars={config.missing} />;
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    redirect("/login");
  }

  return <AppShell userEmail={user.email ?? ""} />;
}
