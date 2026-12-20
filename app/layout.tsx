import React from "react";
import { getSiteMetadata } from "@/lib/genus-data";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import Script from "next/script";
import GoogleAnalytics from "@/components/GoogleAnalytics";
import "@/app/styles/globals.scss";
import SkipLink from "@/components/SkipLink";
import PreviewBanner from "@/components/PreviewBanner";
import { Suspense } from "react";
import { SITE_NAME, SITE_TAGLINE, SITE_URL } from "@/lib/site";
import JsonLd from "@/components/JsonLd";

const site = getSiteMetadata();

// metadataBase makes every relative canonical/OG URL absolute against the
// production origin. No global canonical/title template here: pages set
// their own full titles and self-referencing canonicals.
export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: site.name,
  description: SITE_TAGLINE,
  applicationName: SITE_NAME,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    url: SITE_URL,
    title: site.name,
    description: SITE_TAGLINE,
  },
};

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: SITE_NAME,
  url: SITE_URL,
  description: SITE_TAGLINE,
  publisher: {
    "@type": "Organization",
    name: SITE_NAME,
    url: SITE_URL,
  },
  potentialAction: {
    "@type": "SearchAction",
    target: {
      "@type": "EntryPoint",
      urlTemplate: `${SITE_URL}/search?q={search_term_string}`,
    },
    "query-input": "required name=search_term_string",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="no-js" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Script
          id="js-detection"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `document.documentElement.className = document.documentElement.className.replace('no-js', 'js');`,
          }}
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Vollkorn:ital,wght@0,400..900;1,400..900&display=swap"
        />
        <link rel="stylesheet" href="/css/main.css" />
      </head>
      <body className="home blog">
        {/* Static theme root: SCSS modules scope styles under .theme-light. No client state needed. */}
        <div className="theme-light" style={{ minHeight: "100vh" }}>
        <Suspense fallback={null}>
          <PreviewBanner />
        </Suspense>
        <SkipLink />
        <header className="banner" role="banner">
          <div className="container">
            <div id="top" className="brand">
              <a className="site-title" href="/">
                {site.name}
              </a>
              <div className="site-description">{site.description}</div>
            </div>
            <Navigation />
          </div>
        </header>

        <div className="wrap container" role="document" id="main-content">
          <div className="content row">{children}</div>
        </div>

        <footer className="site-footer" role="contentinfo">
          <Footer />
        </footer>
        </div>

        {/* Only masonry pages need these; MasonryGrid polls for window.Masonry, tolerating late arrival. */}
        <Script
          src="/js/imagesloaded.pkgd.min.js"
          strategy="lazyOnload"
        />
        <Script
          src="/js/masonry.pkgd.min.js"
          strategy="lazyOnload"
        />

        <GoogleAnalytics />
        <JsonLd data={websiteJsonLd} />
      </body>
    </html>
  );
}
