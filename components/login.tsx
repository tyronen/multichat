import {
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { request } from "@/lib/client-request";
import { Brand } from "./brand";

type HandoffStatus =
  | { status: "idle" | "expired" | "ready" }
  | { status: "pending"; method?: "email" | "google"; email?: string };

export function Login({
  onReady,
  dashboard,
  configured,
}: {
  onReady: () => void;
  dashboard: string;
  configured: boolean;
}) {
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [handoff, setHandoff] = useState(false);
  const [manual, setManual] = useState(false);
  const [checking, setChecking] = useState(false);
  const [method, setMethod] = useState<"email" | "google">("email");
  const busyRef = useRef(false);
  const checkRef = useRef<() => Promise<void>>(async () => {});
  // Claiming consumes a handoff once. Effect restarts must share the request,
  // including React's development setup/cleanup cycle on a fresh page load.
  const claimRef = useRef<Promise<HandoffStatus> | null>(null);
  useEffect(() => {
    if (new URL(window.location.href).searchParams.has("auth_error"))
      setError("Sign-in could not be verified. Please start again.");
  }, []);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let failures = 0;
    const queue = (delay = 1500) => {
      clearTimeout(timer);
      timer = setTimeout(() => void check(), delay);
    };
    async function check() {
      if (disposed || inFlight || document.visibilityState === "hidden") return;
      if (busyRef.current) {
        queue();
        return;
      }
      clearTimeout(timer);
      inFlight = true;
      setChecking(true);
      try {
        const result = await (claimRef.current ??= request<HandoffStatus>("/api/auth/handoff", {}));
        if (disposed) return;
        failures = 0;
        if (result.status === "ready") {
          onReady();
          return;
        }
        if (result.status === "pending") {
          setSent(true);
          setHandoff(true);
          setMethod(result.method === "google" ? "google" : "email");
          if (result.email) setEmail(result.email);
          queue();
        } else if (sent) {
          setHandoff(false);
          setError("This sign-in request expired. Start again to sign in.");
        }
      } catch {
        if (!disposed && sent) {
          failures++;
          if (failures <= 3) queue(2500);
          else
            setError(
              "Could not check sign-in. Return here when connected and choose Check sign-in.",
            );
        }
      } finally {
        claimRef.current = null;
        inFlight = false;
        if (!disposed) setChecking(false);
      }
    }
    const foreground = () => {
      if (document.visibilityState === "visible") void check();
    };
    checkRef.current = check;
    void check();
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("focus", foreground);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("focus", foreground);
    };
  }, [sent, onReady]);
  async function submit() {
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ handoff?: boolean }>("/api/auth", {
        action: sent ? "verify" : "send",
        email,
        ...(sent ? { token } : {}),
      });
      if (sent) onReady();
      else {
        setMethod("email");
        setHandoff(!!result.handoff);
        setManual(false);
        setSent(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sign in.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function google() {
    if (busyRef.current) return;
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ url: string }>("/api/auth", { action: "google" });
      setMethod("google");
      setManual(false);
      setHandoff(true);
      setSent(true);
      if (popup) popup.location.replace(result.url);
      else window.location.assign(result.url);
    } catch (e) {
      popup?.close();
      setError(e instanceof Error ? e.message : "Google sign-in could not start.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function reset() {
    busyRef.current = true;
    setBusy(true);
    try {
      await request("/api/auth", { action: "cancel_signin" });
      setSent(false);
      setHandoff(false);
      setMethod("email");
      setToken("");
      setManual(false);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reset sign-in.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <div className="login-brand">
        <Brand />
      </div>
      <section className="login-story">
        <span className="eyebrow">YOUR PRIVATE AI NOTEBOOK</span>
        <h1>
          A place for
          <br />
          <em>your thinking.</em>
        </h1>
        <p>
          Good questions. Different perspectives.
          <br />
          Conversations worth coming back to.
        </p>
        <div className="login-note">
          <BookOpen size={25} />
          <span>
            One quiet space.
            <br />
            Every conversation, your own.
          </span>
        </div>
      </section>
      <section className="login-form">
        <div className="gate-card">
          <LockKeyhole size={23} />
          <h2>
            {sent
              ? method === "google"
                ? "Finish with Google."
                : "Check your email."
              : "Welcome to MultiChat."}
          </h2>
          {!sent ? (
            <p>Sign in to open your personal notebook.</p>
          ) : handoff ? (
            <>
              <ol className="signin-steps">
                <li>
                  {method === "google"
                    ? "Choose your Google account in the window that opened, then tap Approve sign-in."
                    : "Open your email and tap the sign-in link. It can open in Gmail’s browser. Tap Approve sign-in on the page that opens."}
                </li>
                <li>
                  Return to MultiChat using its Home Screen icon or original window. You’ll be
                  signed in here automatically.
                </li>
              </ol>
              <div className="signin-waiting" role="status">
                <LoaderCircle size={15} className="spin" /> Waiting for you to approve sign-in…
              </div>
            </>
          ) : (
            <p>
              {method === "google"
                ? "Start Google sign-in again to continue."
                : "Copy the sign-in link from your email and paste it below. If your email includes a code, you can use that instead."}
            </p>
          )}
          {!configured && (
            <p className="inline-error">
              Server configuration is incomplete. See the setup instructions in the repository.
            </p>
          )}
          {!sent && (
            <>
              <button
                className="secondary google-signin"
                disabled={busy || !configured}
                onClick={() => void google()}
              >
                Continue with Google <ArrowUpRight size={16} />
              </button>
              <div className="signin-divider">or use email</div>
            </>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (method === "email") void submit();
            }}
          >
            {method === "email" && (
              <label>
                Email address
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  disabled={sent}
                  required
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            )}
            {sent && method === "email" && (!handoff || manual) && (
              <label>
                Sign-in link or code
                <input
                  autoComplete="one-time-code"
                  placeholder="Paste the email’s sign-in link or code"
                  required
                  maxLength={4096}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
            )}
            {error && (
              <p className="inline-error" role="alert">
                {error}
              </p>
            )}
            {sent && handoff && !manual ? (
              <button
                className="primary"
                type="button"
                disabled={busy || checking}
                onClick={() => void checkRef.current()}
              >
                {checking ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />}
                Check sign-in
              </button>
            ) : method === "google" ? (
              <button
                className="primary"
                type="button"
                disabled={busy}
                onClick={() => void google()}
              >
                Continue with Google
              </button>
            ) : (
              <button className="primary" disabled={busy || !configured}>
                {busy ? <LoaderCircle size={16} className="spin" /> : null}
                {sent ? "Sign in" : "Send sign-in email"}
                <ArrowUpRight size={16} />
              </button>
            )}
          </form>
          {sent && handoff && method === "email" && (
            <button className="text-button" onClick={() => setManual(!manual)}>
              {manual
                ? "Back to automatic sign-in"
                : "Having trouble? Paste the email link instead"}
            </button>
          )}
          {sent && (
            <button
              className="text-button signin-resend"
              disabled={busy}
              onClick={() => void reset()}
            >
              {method === "google"
                ? "Start again or use email"
                : "Use a different email or request a fresh link"}
            </button>
          )}
          <div className="login-footer">
            <span>
              <LockKeyhole size={12} /> Access is limited to the owner.
            </span>
            <a href={dashboard} target="_blank" rel="noopener noreferrer">
              Database unavailable? Open dashboard ↗
            </a>
          </div>
        </div>
      </section>
      <div className="login-bottom">A little room to think.</div>
    </main>
  );
}
