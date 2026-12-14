export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <linearGradient id="qd-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6366f1" />
          <stop offset="1" stopColor="#06b6d4" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#qd-g)" />
      <path d="M32 14c-7 9-12 15.5-12 22a12 12 0 0 0 24 0c0-6.5-5-13-12-22z" fill="#fff" opacity=".95" />
      <path d="M26 37l5 5 8-9" stroke="#4f46e5" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
