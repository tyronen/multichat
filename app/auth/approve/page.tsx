import { BookOpen, LockKeyhole } from "lucide-react";
import { hasHandoffApproval } from "@/lib/auth-handoff";
export const dynamic = "force-dynamic";
export default async function ApproveSignIn() {
  const valid = await hasHandoffApproval();
  return (
    <main className="gate">
      <div className="brand">
        <span className="brand-mark">
          <BookOpen size={20} />
        </span>
        <span>MultiChat.</span>
      </div>
      <div className="gate-card auth-complete">
        <LockKeyhole size={28} />
        <h1>{valid ? "Finish signing in?" : "A fresh link is needed."}</h1>
        <p>
          {valid
            ? "Approve this sign-in, then return to MultiChat using its Home Screen icon or original window."
            : "This sign-in request expired or was already used. Return to MultiChat and start again."}
        </p>
        {valid && (
          <>
            <p>Only approve if you started this sign-in from MultiChat.</p>
            <form action="/auth/callback" method="post">
              <button className="primary">Approve sign-in</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
