import { createFileRoute } from "@tanstack/react-router";
import { CopilotPage } from "@/stockmind/pages/CopilotPage";
import { headFor } from "@/lib/section-nav";

export const Route = createFileRoute("/_authenticated/_workspace/copilot")({
  component: CopilotPage,
  head: () => headFor("copilot"),
});
