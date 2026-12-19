import { createFileRoute } from "@tanstack/react-router";
import { MatchingPage } from "@/stockmind/pages/MatchingPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/matching")({
  component: MatchingPage,
  head: () => headFor("matching"),
});
