import { createFileRoute } from "@tanstack/react-router";
import { ReportsPage } from "@/stockmind/pages/ReportsSettingsPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/reports")({
  component: ReportsPage,
  head: () => headFor("reports"),
});
