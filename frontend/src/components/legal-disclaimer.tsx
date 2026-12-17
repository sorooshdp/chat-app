type LegalDisclaimerProps = Readonly<{
  className?: string;
}>;

export function LegalDisclaimer({ className = "" }: LegalDisclaimerProps) {
  return (
    <p className={`text-xs text-slate-500 ${className}`}>
      Use Nexus only for lawful purposes. Do not use it for illegal activity.
    </p>
  );
}
