import { createFileRoute } from "@tanstack/react-router";
import { FinancialPage } from "@/stockmind/pages/FinancialPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/financial")({
  component: FinancialPage,
  head: () => headFor("financial"),
});
