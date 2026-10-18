import {BookOpen,Check,RotateCcw} from 'lucide-react';
export const dynamic='force-dynamic';
export default async function SignInComplete({searchParams}:{searchParams:Promise<{failed?:string}>}){
 const reason=(await searchParams).failed;const failed=!!reason;
 const heading=reason==='origin'?'Approval could not be verified.':reason==='unavailable'?'Sign-in is temporarily unavailable.':failed?'A fresh link is needed.':'Sign-in approved.';
 const message=reason==='origin'?'Your browser’s approval request was rejected. Go back to the approval page, reload it and try again.':reason==='unavailable'?'The sign-in service could not finish this request. Return to MultiChat and try again later.':failed?'This link expired or was already used. Return to MultiChat and request another email.':'Return to MultiChat using its Home Screen icon, or the browser where you requested the email. It will finish signing you in automatically.';
 return <main className="gate"><div className="brand"><span className="brand-mark"><BookOpen size={20}/></span><span>MultiChat.</span></div><div className="gate-card auth-complete">
  {failed?<RotateCcw size={28}/>:<Check size={30}/>}
  <h1>{heading}</h1>
  <p>{message}</p>
  {reason!=='origin'&&<p className="muted">You can close this email browser now.</p>}
 </div></main>;
}
