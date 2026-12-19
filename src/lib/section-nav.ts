import type { NavSection } from "@/stockmind/components/Layout";

export const SECTION_PATHS = {
  dashboard: "/dashboard",
  inventory: "/inventory",
  movements: "/movements",
  forecasting: "/forecasting",
  risk: "/risk",
  matching: "/matching",
  recovery: "/recovery",
  financial: "/financial",
  copilot: "/copilot",
  reports: "/reports",
  settings: "/settings",
} as const;

export const SECTION_META: Record<NavSection, { title: string; description: string }> = {
  dashboard: { title: "Executive Dashboard — StockMind AI", description: "Inventory value, dead stock exposure, stockout risk and recovery pipeline for your factories." },
  inventory: { title: "Smart Inventory — StockMind AI", description: "Manage SKUs, stock levels, batches and material specifications across warehouses." },
  movements: { title: "Stock Movements — StockMind AI", description: "Stock in, stock out, transfers and the full inventory audit trail." },
  forecasting: { title: "Demand & Reorder — StockMind AI", description: "Demand forecasts, stockout risk and human-reviewable reorder recommendations." },
  risk: { title: "Dead Stock Risk — StockMind AI", description: "Explainable dead stock and slow-moving risk scores for every SKU." },
  matching: { title: "Material Matching — StockMind AI", description: "Find compatible substitute materials with QC sign-off." },
  recovery: { title: "Recovery Engine — StockMind AI", description: "Evaluate and approve dead stock recovery strategies and realized value." },
  financial: { title: "Financial Simulator — StockMind AI", description: "Working capital, holding cost and what-if reuse simulations." },
  copilot: { title: "AI Inventory Copilot — StockMind AI", description: "Ask grounded questions about your inventory with cited records." },
  reports: { title: "Reports & Methodology — StockMind AI", description: "Export reports and read the StockMind calculation methodology." },
  settings: { title: "Settings & Access Control — StockMind AI", description: "Manage team members, roles and workspace permissions." },
};

export function headFor(section: NavSection) {
  const { title, description } = SECTION_META[section];
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  };
}
