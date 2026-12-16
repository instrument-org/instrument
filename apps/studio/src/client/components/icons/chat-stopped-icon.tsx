/**
 * A chat's bubble with an exclamation mark in it: the chat's last turn
 * stopped short, on a failure or at a limit. Phosphor's bold chat bubble with
 * a bold stroke and dot at the weight of its Question's, so it stands in for
 * the plain bubble as the asking one does.
 */
export function ChatStoppedIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      data-chat-stopped=""
      fill="currentColor"
      viewBox="0 0 256 256"
    >
      <path d="M128,20A108,108,0,0,0,31.85,177.23L21,209.66A20,20,0,0,0,46.34,235l32.43-10.81A108,108,0,1,0,128,20Zm0,192a84,84,0,0,1-42.06-11.27,12,12,0,0,0-6-1.62,12.1,12.1,0,0,0-3.8.62l-29.79,9.93,9.93-29.79a12,12,0,0,0-1-9.81A84,84,0,1,1,128,212Z" />
      <path d="M144,180a16,16,0,1,1-16-16A16,16,0,0,1,144,180ZM116,76a12,12,0,0,1,24,0v56a12,12,0,0,1-24,0Z" />
    </svg>
  );
}
