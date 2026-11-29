"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { AlertCircle, X } from "lucide-react";

const DEFAULT_MESSAGE =
  "Your role does not have access to that page. You were redirected to your workspace.";

export function ForbiddenNotice() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const error = searchParams.get("error");
  const message = searchParams.get("message");
  const noticeKey = `${error ?? ""}:${message ?? ""}`;

  if (dismissedKey === noticeKey || error !== "FORBIDDEN") return null;

  const displayMessage = message && message.length <= 200 ? message : DEFAULT_MESSAGE;

  function dismiss() {
    setDismissedKey(noticeKey);
    router.replace(pathname);
  }

  return (
    <div className="settings-feedback form-alert-error" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <span>{displayMessage}</span>
      <button type="button" aria-label="Dismiss message" onClick={dismiss}>
        <X size={15} />
      </button>
    </div>
  );
}
