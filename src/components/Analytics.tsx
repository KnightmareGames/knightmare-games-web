import Script from "next/script";

const GA_ID = "G-MBNP9BNQSZ";
const LIVE_HOST = "knightmare.games";

export function Analytics() {
  return (
    // Gated on the host so dev, `serve out` and review screenshots don't count as visits.
    <Script id="ga" strategy="afterInteractive">
      {`if (location.hostname === "${LIVE_HOST}") {
  var s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=${GA_ID}";
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  gtag("js", new Date());
  gtag("config", "${GA_ID}");
}`}
    </Script>
  );
}
