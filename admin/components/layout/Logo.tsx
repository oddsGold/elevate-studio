import Link from "next/link";

interface LogoProps {
  isExpanded: boolean;
  isHovered: boolean;
  isMobileOpen: boolean;
}

export function LogoMark({ full }: { full: boolean }) {
  return (
    <span
      role="img"
      aria-label="Elevate Studio"
      className={`block h-6 bg-gray-900 dark:bg-white ${full ? "w-[175px]" : "w-6"}`}
      style={{
        maskImage: "url(/logo.svg)",
        maskSize: "auto 100%",
        maskRepeat: "no-repeat",
        maskPosition: "left center",
      }}
    />
  );
}

export default function Logo({ isExpanded, isHovered, isMobileOpen }: LogoProps) {
  const full = isExpanded || isHovered || isMobileOpen;

  return (
    <div className={`flex py-8 ${full ? "justify-start" : "lg:justify-center"}`}>
      <Link href="/">
        <LogoMark full={full} />
      </Link>
    </div>
  );
}
