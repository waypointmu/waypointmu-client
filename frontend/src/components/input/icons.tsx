// Small line icons of the input bar (they follow the text colour).

/** A microphone. */
export function MicIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect
        x="5.5"
        y="1.5"
        width="5"
        height="8"
        rx="2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5M5.5 14.5h5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
}

/** A smiling face (the emoji picker). */
export function SmileyIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="5.8" cy="6.4" r="0.9" fill="currentColor" />
      <circle cx="10.2" cy="6.4" r="0.9" fill="currentColor" />
      <path d="M5 9.4a3.4 3.4 0 0 0 6 0" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

/** Four tiles (a game's widgets). */
export function WidgetsIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

/** The mark on the tab of the session holding the microphone. */
export function MicMark() {
  return (
    <span className="micmark" role="img" aria-label="listening" title="This tab has the microphone">
      <MicIcon size={12} />
    </span>
  );
}
