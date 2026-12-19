import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage } from "@/stockmind/pages/ReportsSettingsPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/settings")({
  component: SettingsPage,
  head: () => headFor("settings"),
});
