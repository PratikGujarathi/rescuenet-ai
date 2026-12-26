interface BrandLogoProps {
  className?: string;
}

export function BrandLogo({ className = 'w-8 h-8' }: BrandLogoProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M32 7L12 16V31.5C12 44.5 20.6 55.6 32 59C43.4 55.6 52 44.5 52 31.5V16L32 7Z"
        fill="#13294B"
        stroke="#F8FAFC"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="31.5" r="11.5" stroke="#F8FAFC" strokeWidth="3" />
      <circle cx="32" cy="31.5" r="5" fill="#DC2626" stroke="#F8FAFC" strokeWidth="2.2" />
      <path d="M23.8 23.3L28.4 27.9" stroke="#DC2626" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M40.2 23.3L35.6 27.9" stroke="#DC2626" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M23.8 39.7L28.4 35.1" stroke="#DC2626" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M40.2 39.7L35.6 35.1" stroke="#DC2626" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}
