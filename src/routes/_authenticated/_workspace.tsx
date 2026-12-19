import { createFileRoute, Outlet, useLocation } from "@tanstack/react-router";
import { Layout, type NavSection } from "@/stockmind/components/Layout";
import { useAuth } from "@/stockmind/context/AuthContext";

export const Route = createFileRoute("/_authenticated/_workspace")({
  component: WorkspaceShell,
});

const SECTIONS: NavSection[] = [
  "dashboard", "inventory", "movements", "forecasting", "risk", "matching", "recovery", "financial", "copilot", "reports", "settings",
];

function WorkspaceShell() {
  const { user, loading, notOnTeam, signedInEmail, logout } = useAuth();
  const pathname = useLocation({ select: (s) => s.pathname });
  const segment = pathname.split("/")[1] as NavSection;
  const activeSection = SECTIONS.includes(segment) ? segment : "dashboard";

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Loading StockMind AI workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md text-center space-y-4">
          <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">No team access yet</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {notOnTeam
              ? `${signedInEmail ?? "Your account"} is not on the StockMind team list. Ask an Admin to add your email, then sign in again.`
              : "Your session could not be loaded. Please sign in again."}
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm dark:bg-blue-600"
          >
            Back to Sign In
          </button>
        </div>
      </div>
    );
  }

  return (
    <Layout activeSection={activeSection}>
      <Outlet />
    </Layout>
  );
}
