import { createFileRoute } from "@tanstack/react-router";
import { RecoveryPage } from "@/stockmind/pages/RecoveryPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/recovery")({
  component: RecoveryPage,
  head: () => headFor("recovery"),
});
