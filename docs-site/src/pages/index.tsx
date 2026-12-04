import {useState, type ReactNode} from 'react';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';

import styles from './index.module.css';

type FeatureItem = {
  title: string;
  description: string;
  link: string;
  linkLabel: string;
  icon: ReactNode;
};

const DOCKER_QUICK_START = [
  'docker pull ghcr.io/balbyyo/vlp-manual-generator:0.4.0-beta',
  'docker run -d --name vlp-manual-generator -p 8080:8080 -v vlp_data:/data ghcr.io/balbyyo/vlp-manual-generator:0.4.0-beta',
].join('\n');

const FEATURES: FeatureItem[] = [
  {
    title: 'Deterministic VLP HTML & XML',
    description:
      'Generate light- and dark-mode safe VLP HTML5 snippets and complete content.xml + images/ ZIP packages with zero AI dependencies or external CDNs.',
    link: '/docs/creating-content/procedural-steps',
    linkLabel: 'Learn Step Authoring →',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="16 18 22 12 16 6" />
        <polyline points="8 6 2 12 8 18" />
      </svg>
    ),
  },
  {
    title: 'Smart Raw Text Converter',
    description:
      'Convert plain or numbered lab drafts into structured procedural steps without breaking multi-line paragraphs, backed by live syntax & error diagnostics.',
    link: '/docs/creating-content/raw-text-converter',
    linkLabel: 'Explore Raw Text Converter →',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15 4V2M15 10V8M11 6h-2M21 6h-2M18 3l-1 1M18 9l-1-1M13 9L3 19l2 2 10-10z" />
      </svg>
    ),
  },
  {
    title: 'Redesigned Workspace & Student Exports',
    description:
      'Work in the collapsible 2-pane studio with optional Glass surfaces, test 1/3 taskbar width (360px), or export standalone PDF, HTML, MDX, and RTF guides with post-overview TOC.',
    link: '/docs/exporting/vlp-and-student-exports',
    linkLabel: 'View Export Workflows →',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M9 4v16M15 4v16" />
      </svg>
    ),
  },
  {
    title: 'Multi-User Accounts & Offline MFA',
    description:
      'Built for up to 30 concurrent instructors with AES-256-GCM encrypted PII, isolated autosave workspaces, shared team manuals, and offline TOTP QR MFA.',
    link: '/docs/admin/accounts-mfa-sessions',
    linkLabel: 'Admin & Security Guide →',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      </svg>
    ),
  },
];

function HomepageHeader() {
  const {siteConfig} = useDocusaurusContext();
  const previewSrc = useBaseUrl('/img/screenshots/03-workspace-dark-overview.png');

  return (
    <header className={styles.heroBanner}>
      <div className={`container ${styles.heroInner}`}>
        <div className={styles.eyebrow}>
          <span className={styles.eyebrowDot} aria-hidden="true" />
          <span>v0.4.0-beta &middot; Air-Gapped VLP Authoring Studio</span>
        </div>
        <Heading as="h1" className={styles.heroTitle}>
          {siteConfig.title}
        </Heading>
        <p className={styles.heroSubtitle}>{siteConfig.tagline}</p>
        <div className={styles.buttons}>
          <Link className={styles.ctaPrimary} to="/docs/intro">
            Start Authoring Guide
          </Link>
          <Link className={styles.ctaSecondary} to="/docs/installation">
            Docker Quick Start
          </Link>
        </div>
        <div className="vlp-badge-row">
          <span className="vlp-badge">100% Air-Gapped</span>
          <span className="vlp-badge">Light &amp; VLP Dark Mode</span>
          <span className="vlp-badge">Non-Root Alpine Container</span>
          <span className="vlp-badge">Zero External CDNs</span>
        </div>

        <div className={styles.previewFrame}>
          <div className={styles.previewChrome}>
            <span className={styles.chromeDots} aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className={styles.chromeTitle}>localhost:8080 &middot; VLP Manual HTML Formatter (v0.4.0-beta)</span>
          </div>
          <img
            className={styles.previewImg}
            src={previewSrc}
            alt="VLP Manual HTML Formatter v0.4.0-beta redesigned workspace with collapsible Structure sidebar, accordion editor, and live VLP Dark Mode preview"
          />
        </div>
      </div>
    </header>
  );
}

function QuickStartStrip() {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(DOCKER_QUICK_START).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      });
    }
  }

  return (
    <section className={styles.quickStartSection}>
      <div className="container">
        <div className={styles.quickStartCard}>
          <div className={styles.quickStartHeader}>
            <span className={styles.quickStartHeading}>Quick Start &middot; Air-Gapped Container</span>
            <div className={styles.quickStartActions}>
              <Link className={styles.quickStartLink} to="/docs/installation">
                Hardened Compose &amp; Offline .tar &rarr;
              </Link>
              <button type="button" className={styles.copyBtn} onClick={handleCopy}>
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </div>
          <pre className={styles.quickStartCode}>
            <code>{DOCKER_QUICK_START}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}

export default function Home(): ReactNode {
  const {siteConfig} = useDocusaurusContext();
  return (
    <Layout
      title={siteConfig.title}
      description="Step-by-step documentation for authoring VMware Lab Platform (VLP) lab manuals using VLP Manual HTML Formatter & XML Builder.">
      <HomepageHeader />
      <main>
        <section className={styles.features}>
          <div className="container">
            <div className={styles.featureGrid}>
              {FEATURES.map((item) => (
                <div key={item.title} className={styles.featureCard}>
                  <div className={styles.featureIconWrap}>{item.icon}</div>
                  <Heading as="h3" className={styles.featureTitle}>
                    {item.title}
                  </Heading>
                  <p className={styles.featureDesc}>{item.description}</p>
                  <Link className={styles.featureLink} to={item.link}>
                    {item.linkLabel}
                  </Link>
                </div>
              ))}
            </div>
          </div>
        </section>
        <QuickStartStrip />
      </main>
    </Layout>
  );
}
