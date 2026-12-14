import { UserCircle2 } from "lucide-react";

// Recurso provisional existente hasta disponer del logo original de Re Bueno.
export function BrandIdentity({ compact = false }) {
  return (
    <div className={compact ? "brand-identity brand-identity-compact" : "brand-identity"} aria-label="Re Bueno">
      <UserCircle2 aria-hidden="true" className="brand-symbol" strokeWidth={1.3} />
      {!compact && <span className="brand-wordmark">Re Bueno<span className="brand-period">.</span></span>}
    </div>
  );
}
