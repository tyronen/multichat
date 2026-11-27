import { BookOpen } from "lucide-react";

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <BookOpen size={20} strokeWidth={1.6} />
      </span>
      <span>
        MultiChat<span className="brand-dot">.</span>
      </span>
    </div>
  );
}
