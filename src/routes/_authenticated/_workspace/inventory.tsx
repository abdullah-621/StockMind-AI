import { createFileRoute } from "@tanstack/react-router";
import { InventoryPage } from "@/stockmind/pages/InventoryPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/inventory")({
  component: InventoryPage,
  head: () => headFor("inventory"),
});
