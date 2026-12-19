import { createFileRoute } from "@tanstack/react-router";
import { DashboardPage } from "@/stockmind/pages/DashboardPage";
import { useSectionNavigate } from "@/stockmind/components/Layout";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/dashboard")({
  component: DashboardPageRoute,
  head: () => headFor("dashboard"),
});

function DashboardPageRoute() {
  const onNavigate = useSectionNavigate();
  return <DashboardPage onNavigate={onNavigate} />;
}
