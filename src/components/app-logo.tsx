/* eslint-disable @next/next/no-img-element */
export function AppLogo({
  className = "size-10 rounded-xl",
  alt = "Advocate Diary",
}: {
  className?: string;
  alt?: string;
}) {
  return (
    <img
      src="/icons/advdiary-logo.png"
      alt={alt}
      className={`object-contain shrink-0 bg-white ${className}`}
    />
  );
}
