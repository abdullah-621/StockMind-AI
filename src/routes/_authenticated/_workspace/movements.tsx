import { createFileRoute } from "@tanstack/react-router";
import { MovementsPage } from "@/stockmind/pages/MovementsPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/movements")({
  component: MovementsPage,
  head: () => headFor("movements"),
});
