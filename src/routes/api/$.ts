import { createFileRoute } from "@tanstack/react-router";
import { handleApiRequest } from "@/lib/stockmind/api.server";

// All StockMind /api/* endpoints. Each request verifies the caller's sign-in inside handleApiRequest.
const handle = ({ request, params }: { request: Request; params: { _splat?: string } }) =>
  handleApiRequest(request, params._splat ?? "");

export const Route = createFileRoute("/api/$")({
  server: {
    handlers: { GET: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle },
  },
});
