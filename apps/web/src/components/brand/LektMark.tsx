import React from "react";

/** Lekt brand mark: margin-rule stem, amber takeaway line, and the 30-second "hook" dot. */
export function LektMark({ size = 30, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <rect width="1024" height="1024" rx="232" fill="#1A1816" />
      <path d="M332 268h112v372H332z" fill="#F4F1EA" />
      <path d="M332 640h360a52 52 0 0 1 0 104H332z" fill="#E5A93C" />
      <circle cx="640" cy="320" r="52" fill="#F4F1EA" />
    </svg>
  );
}
