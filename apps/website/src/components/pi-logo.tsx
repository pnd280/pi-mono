/** The Pi logo from https://pi.dev/logo-auto.svg, cropped to its artwork like the README hero. Shares the favicon's file. */
export function PiLogo({ className }: { className?: string }) {
  return <img className={className} src="/favicon.svg" alt="" />;
}
