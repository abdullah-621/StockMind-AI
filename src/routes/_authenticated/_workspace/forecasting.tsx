import { createFileRoute } from "@tanstack/react-router";
import { ForecastingPage } from "@/stockmind/pages/ForecastingPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/forecasting")({
  component: ForecastingPage,
  head: () => headFor("forecasting"),
});
