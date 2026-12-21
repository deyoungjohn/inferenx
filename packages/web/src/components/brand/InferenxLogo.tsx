export function InferenxLogoMark({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-[8px] bg-white ${className ?? ""}`}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 32 32"
        width={Math.round(size * 0.72)}
        height={Math.round(size * 0.72)}
        fill="none"
        aria-hidden="true"
      >
        {/* Crisp geometric IX monogram */}
        <path
          d="M8.5 8.5V23.5"
          stroke="#0090ff"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <path
          d="M14.5 8.5L23.5 23.5M23.5 8.5L14.5 23.5"
          stroke="#111113"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export const InferenxLogo = InferenxLogoMark;
