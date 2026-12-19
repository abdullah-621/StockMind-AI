import { createFileRoute } from "@tanstack/react-router";
import { RiskPage } from "@/stockmind/pages/RiskPage";
import { useSectionNavigate } from "@/stockmind/components/Layout";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/risk")({
  component: RiskPageRoute,
  head: () => headFor("risk"),
});

function RiskPageRoute() {
  const onNavigate = useSectionNavigate();
  return <RiskPage onNavigate={onNavigate} />;
}
