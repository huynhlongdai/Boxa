// Logo Boxmes: hộp hổ phách nắp hé (dùng chung app, landing, trang đăng nhập). Không "use client" — dùng được ở server.
export function BoxmesMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 26 26" className={className} aria-hidden focusable="false">
      <rect x="2" y="8" width="22" height="16" className="fill-live-fill" />
      <path d="M1 4.5h24v3.5H1z" className="fill-live-fill" transform="rotate(-8 1 8)" />
      <rect x="10" y="12" width="6" height="2" className="fill-background" />
    </svg>
  );
}
