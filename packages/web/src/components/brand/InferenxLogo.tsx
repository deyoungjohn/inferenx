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
        <path
          d="M7.5 23.5L15.2 8.5C15.55 7.82 16.45 7.82 16.8 8.5L24.5 23.5"
          stroke="#111113"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M11.6 18.2H20.4"
          stroke="#0090ff"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export const InferenxLogo = InferenxLogoMark;
