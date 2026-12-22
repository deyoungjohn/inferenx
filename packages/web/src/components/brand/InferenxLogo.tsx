import inferenxLogoSvg from "../../assets/inferenx.svg";

export function InferenxLogoMark({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={inferenxLogoSvg}
      alt="Inferenx"
      width={size}
      height={size}
      className={`inline-block shrink-0 rounded-[8px] object-contain ${className ?? ""}`}
      style={{ width: size, height: size }}
    />
  );
}

export const InferenxLogo = InferenxLogoMark;
