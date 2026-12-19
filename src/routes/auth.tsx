import { useState, type FormEvent } from "react";
import { Activity, Eye, EyeOff, Lock, Mail, ShieldCheck } from "lucide-react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth")({
  component: AuthPage,
  head: () => ({
    meta: [
      { title: "Sign in — StockMind AI" },
      {
        name: "description",
        content: "Sign in to the StockMind AI inventory intelligence workspace.",
      },
      { property: "og:title", content: "Sign in — StockMind AI" },
      {
        property: "og:description",
        content: "Sign in to the StockMind AI inventory intelligence workspace.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

type Mode = "signin" | "activate" | "forgot";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!EMAIL.test(email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }
    if (mode === "signin" && password.length === 0) {
      setError("Please enter your password.");
      return;
    }
    if (mode === "activate" && password.length < 12) {
      setError("Choose a password of at least 12 characters.");
      return;
    }
    if (mode === "activate" && password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "signin") {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (err) {
          setError(
            err.message.toLowerCase().includes("confirm")
              ? "Please confirm your email address first, then sign in."
              : "Invalid email or password.",
          );
        } else {
          navigate({ to: "/dashboard" });
        }
      } else if (mode === "activate") {
        const { error: err } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (err) {
          setError(
            "We could not activate that email. If you already have an account, sign in or use 'Forgot password'. Access is granted only to emails on the StockMind team list.",
          );
        } else {
          setNotice(
            "Check your email and click the confirmation link to verify your address. You can then sign in. Access is granted only to emails on the StockMind team list.",
          );
        }
      } else {
        const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (err) setError(err.message);
        else setNotice("If this email has an account, a password reset link is on its way.");
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0b1120] flex items-center justify-center p-4">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            "radial-gradient(ellipse 60% 50% at 50% 50%, rgba(37,99,235,0.08) 0%, transparent 70%)",
        }}
      />
      <div className="relative w-full max-w-sm">
        <div
          className="rounded-2xl border border-slate-800 p-8 sm:p-10 shadow-2xl"
          style={{ background: "#0f1a2e" }}
        >
          <div className="flex flex-col items-center gap-3 mb-8">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center shadow-lg"
              style={{
                background: "linear-gradient(135deg, #1d4ed8 0%, #0ea5e9 100%)",
                boxShadow: "0 0 24px rgba(14,165,233,0.25)",
              }}
            >
              <Activity className="w-6 h-6 text-white" strokeWidth={2.2} />
            </div>
            <div className="text-center">
              <h1 className="font-display font-bold text-white text-xl tracking-tight">
                StockMind AI
              </h1>
              <p className="text-slate-400 text-xs mt-0.5 tracking-wide uppercase font-medium">
                Admin Workspace
              </p>
            </div>
          </div>

          <div className="flex justify-center gap-4 mb-5 text-xs font-medium">
            {(["signin", "activate"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => switchMode(m)}
                className={mode === m ? "text-sky-400" : "text-slate-500 hover:text-slate-300"}
              >
                {m === "signin" ? "Sign In" : "Activate Account"}
              </button>
            ))}
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 p-3 rounded-lg border text-xs leading-relaxed"
              style={{
                background: "rgba(220,38,38,0.08)",
                borderColor: "rgba(220,38,38,0.3)",
                color: "#fca5a5",
              }}
            >
              <span className="mt-px shrink-0">⚠</span>
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="mb-5 p-3 rounded-lg border border-emerald-800 bg-emerald-950/40 text-emerald-300 text-xs leading-relaxed">
              {notice}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-slate-400 mb-1.5"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail
                  className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: "#475569" }}
                />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full pl-10 pr-4 py-2.5 text-sm rounded-lg border text-slate-100 placeholder-slate-600 focus:outline-none transition-all"
                  style={{ background: "rgba(255,255,255,0.04)", borderColor: "#1e3a5f" }}
                />
              </div>
            </div>

            {mode !== "forgot" && (
              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-medium text-slate-400 mb-1.5"
                >
                  {mode === "activate" ? "Choose a Password" : "Password"}
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    style={{ color: "#475569" }}
                  />
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={mode === "activate" ? "new-password" : "current-password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-11 py-2.5 text-sm rounded-lg border text-slate-100 placeholder-slate-600 focus:outline-none transition-all"
                    style={{ background: "rgba(255,255,255,0.04)", borderColor: "#1e3a5f" }}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors focus:outline-none"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === "activate" && (
              <div>
                <label
                  htmlFor="auth-confirm"
                  className="block text-xs font-medium text-slate-400 mb-1.5"
                >
                  Confirm Password
                </label>
                <input
                  id="auth-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-4 py-2.5 text-sm rounded-lg border text-slate-100 placeholder-slate-600 focus:outline-none transition-all"
                  style={{ background: "rgba(255,255,255,0.04)", borderColor: "#1e3a5f" }}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-white text-sm font-semibold transition-all duration-150 mt-2 disabled:opacity-50 disabled:cursor-not-allowed"
              style={{
                background: "linear-gradient(135deg, #1d4ed8 0%, #0ea5e9 100%)",
                boxShadow: "0 4px 20px rgba(14,165,233,0.2)",
              }}
            >
              {submitting
                ? "Please wait…"
                : mode === "signin"
                  ? "Sign In"
                  : mode === "activate"
                    ? "Verify Email & Set Password"
                    : "Send Reset Link"}
            </button>
          </form>

          <div className="mt-4 text-center">
            {mode === "signin" ? (
              <button
                type="button"
                onClick={() => switchMode("forgot")}
                className="text-xs text-slate-500 hover:text-slate-300"
              >
                Forgot password?
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMode("signin")}
                className="text-xs text-slate-500 hover:text-slate-300"
              >
                Back to Sign In
              </button>
            )}
          </div>

          <div className="mt-8 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" style={{ color: "#334155" }} />
            <span className="text-[11px] text-slate-600 tracking-wide">Secure Admin Access</span>
          </div>
        </div>
      </div>
    </div>
  );
}
